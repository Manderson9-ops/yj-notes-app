// 앱 안 자료 찾기 세션 API (docs/05 「앱 안 자료 찾기」, docs/04 §3-4, ADR-0015). 세션 가드는 앞단이 이미 했다.
// 관리자 판단은 가드가 아니라 각 라우트 안에서 server/research/admin.ts 가 한다(서명된 쿠키에서 서버가 만든 값만).
// 질문·자료 글·기기 표시값·주소는 로그·오류 응답에 쓰지 않는다.
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import { deviceInfo, deviceTagOf } from "../research/admin";
import { isLevelTen } from "../research/find-block";
import {
  domainChoices,
  foundTag,
  needLabel,
  REQUEST_COPY,
  requestLine,
  REVISE_COPY,
} from "../research/labels";
import { checkUrl, hostOf } from "../research/sanitize";
import { researchEnabled, showUnconfirmed } from "../research/settings";
import { ASK_REASK_MAX } from "../../shared/ask-schema";
import { hostAllowed, linkOnly } from "../../shared/research-hosts";
import {
  ByUrlSchema,
  CreateResearchSchema,
  DecisionSchema,
  DOMAIN_LABELS,
  EVIDENCE_STATES,
  RESEARCH_ADMIN_LIMIT_24H,
  RESEARCH_DEVICE_LIMIT_24H,
  RESEARCH_FOUND_LIST_LIMIT,
  RESEARCH_TOTAL_LIMIT_24H,
  type EvidenceState,
  type NeedStatus,
  type ResearchBlock,
  type ResearchCode,
  type ResearchStatus,
  type TopicDomain,
  type GapKind,
} from "../../shared/research-schema";

export const researchRoutes = new Hono<AppEnv>();

const DAY_MS = 24 * 60 * 60_000;
const RESEARCH_BLOCK_FOUND_LIMIT = 10;
const ID = /^[0-9]{1,9}$/;
const iso = (ms: number): string => new Date(ms).toISOString();
const notFound = () => errorResponse(404, "not_found", "찾을 수 없어요.");
const invalid = () => errorResponse(422, "validation_error", "입력을 확인해 주세요.");
const notAdmin = () => errorResponse(403, "not_admin", "관리자 기기에서만 할 수 있어요.");
const limitReached = () => errorResponse(429, "research_limit", REQUEST_COPY.limit);

/** 본문이 아예 없으면 `{}`, JSON 이 아니면 undefined. */
async function readOptionalJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

/** 꺼짐 404 → 관리자 아님 403. 통과하면 이 기기의 표시값. */
async function adminGate(c: Context<AppEnv>): Promise<string | Response> {
  if (!(await researchEnabled(c.env.DB))) return notFound();
  const dev = await deviceInfo(c.req.raw, c.env, c.get("deps").now());
  if (!dev.admin || dev.tag === null) return notAdmin();
  return dev.tag;
}

researchRoutes.get("/api/research/me", async (c) => {
  const dev = await deviceInfo(c.req.raw, c.env, c.get("deps").now());
  const enabled = await researchEnabled(c.env.DB).catch(() => false);
  return jsonResponse(200, {
    deviceTag: dev.tag,
    admin: dev.admin,
    enabled,
    domains: dev.admin && enabled ? domainChoices() : [],
  });
});

// ── 가 : 가족의 「자료 찾아보기」 ─────────────────────────────

interface RequestState {
  status: string;
  red_lock: number;
  red_flag: number;
  busy: number;
  dev_n: number;
  all_n: number;
}

/** 검사 순서(처음 걸리는 것): 404 → 409 research_off → 422 redflag_level → 409 question_busy → 409 research_busy → 429 research_limit. */
function requestRefusal(enabled: boolean, s: RequestState | null): Response | null {
  if (s === null) return notFound();
  if (!enabled) return errorResponse(409, "research_off", "지금은 자료를 찾을 수 없어요.");
  if (s.red_lock === 1 || s.red_flag === 1) {
    return errorResponse(422, "validation_error", "입력을 확인해 주세요.", {
      code: "redflag_level",
    });
  }
  if (s.status !== "done") {
    return errorResponse(409, "question_busy", "답이 끝난 뒤에 찾을 수 있어요.");
  }
  if (s.busy === 1) return errorResponse(409, "research_busy", "이미 찾아보는 중이에요.");
  if (s.dev_n >= RESEARCH_DEVICE_LIMIT_24H || s.all_n >= RESEARCH_TOTAL_LIMIT_24H) {
    return limitReached();
  }
  return null;
}

/** 조건부 INSERT 의 조건(?1 질문 ?2 기기 ?3 24시간 전 ?4 기기 상한 ?5 전체 상한). */
const REQUEST_GUARD = `EXISTS (SELECT 1 FROM app_setting WHERE key = 'research_ui' AND value = '1')
  AND EXISTS (SELECT 1 FROM ask_question g WHERE g.id = ?1 AND g.deleted_at IS NULL AND g.status = 'done'
                AND g.red_lock = 0 AND g.red_flag = 0)
  AND NOT EXISTS (SELECT 1 FROM ask_research b WHERE b.question_id = ?1 AND b.status IN ('waiting','working'))
  AND (SELECT COUNT(*) FROM ask_research d WHERE d.source = 'family' AND d.device_tag = ?2 AND d.created_at > ?3) < ?4
  AND (SELECT COUNT(*) FROM ask_research t WHERE t.source = 'family' AND t.created_at > ?3) < ?5`;

researchRoutes.post("/api/ask/:id/research", async (c) => {
  const rawId = c.req.param("id");
  if (!ID.test(rawId)) return notFound();
  const qid = Number(rawId);
  if (!CreateResearchSchema.safeParse(await readOptionalJson(c.req.raw)).success) {
    return invalid();
  }
  const db = c.env.DB;
  const nowMs = c.get("deps").now();
  const nowIso = iso(nowMs);
  const tag = await deviceTagOf(c.req.raw, c.env, nowMs);
  if (tag === null) {
    return errorResponse(
      403,
      "device_unknown",
      "이 기기를 확인하지 못했어요. 새로 고친 뒤 다시 해 주세요.",
    );
  }
  const since = iso(nowMs - DAY_MS);

  // 위기 안내가 붙은 답에는 자료를 찾지 않는다(T-K1)
  const crisis = await db
    .prepare(
      `SELECT 1 AS x FROM ask_answer a JOIN ask_question q ON q.id = a.question_id
       WHERE a.question_id = ?1 AND q.deleted_at IS NULL AND json_valid(a.answer_json)
         AND json_extract(a.answer_json, '$.crisis') IS NOT NULL`,
    )
    .bind(qid)
    .first<{ x: number }>();
  if (crisis) {
    return errorResponse(422, "validation_error", "입력을 확인해 주세요.", { code: "crisis" });
  }
  // 모델이 10단계로 올린 답은 위급 잠금 질문과 같게 거절한다
  if (await isLevelTen(db, qid)) {
    return errorResponse(422, "validation_error", "입력을 확인해 주세요.", {
      code: "redflag_level",
    });
  }

  const [ins] = await db.batch([
    db
      .prepare(
        `INSERT INTO ask_research (question_id, source, device_tag, status, attempts, created_at, updated_at)
         SELECT ?1, 'family', ?2, 'waiting', 0, ?6, ?6
         WHERE ${REQUEST_GUARD}
         RETURNING id`,
      )
      .bind(qid, tag, since, RESEARCH_DEVICE_LIMIT_24H, RESEARCH_TOTAL_LIMIT_24H, nowIso),
    db
      .prepare(
        `INSERT INTO research_audit (at, device_tag, action, target_id, detail)
         SELECT ?1, ?2, 'request', r.id, NULL FROM ask_research r
         WHERE r.question_id = ?3 AND r.source = 'family' AND r.device_tag = ?2 AND r.created_at = ?1
           AND NOT EXISTS (SELECT 1 FROM research_audit a WHERE a.action = 'request' AND a.target_id = r.id)`,
      )
      .bind(nowIso, tag, qid),
  ]);
  const created = ins?.results[0] as { id: number } | undefined;
  if (created) return jsonResponse(201, { id: created.id, status: "waiting" });

  const state = await db
    .prepare(
      `SELECT q.status, q.red_lock, q.red_flag,
              EXISTS (SELECT 1 FROM ask_research b WHERE b.question_id = q.id AND b.status IN ('waiting','working')) AS busy,
              (SELECT COUNT(*) FROM ask_research d WHERE d.source = 'family' AND d.device_tag = ?2 AND d.created_at > ?3) AS dev_n,
              (SELECT COUNT(*) FROM ask_research t WHERE t.source = 'family' AND t.created_at > ?3) AS all_n
       FROM ask_question q WHERE q.id = ?1 AND q.deleted_at IS NULL`,
    )
    .bind(qid, tag, since)
    .first<RequestState>();
  const refused = requestRefusal(await researchEnabled(db), state);
  if (refused) return refused;
  return errorResponse(409, "conflict", "지금 상태에서는 할 수 없어요.");
});

// ── 질문 상세에 더하는 research 필드(ask.ts 가 부른다) ──────────

interface BlockQuestion {
  id: number;
  status: string;
  red_lock: number;
  red_flag: number;
  card_updates: number;
}

/** GET /api/ask/:id 의 `research`. 꺼짐이면 null. 인용·요약은 싣지 않는다(B5). */
export async function researchBlock(
  db: D1Database,
  q: BlockQuestion,
  threadActive: boolean,
): Promise<ResearchBlock | null> {
  if (!(await researchEnabled(db))) return null;
  const unconfirmedToo = await showUnconfirmed(db);
  const states = unconfirmedToo ? "('unconfirmed','confirmed')" : "('confirmed')";
  const request = await db
    .prepare(
      "SELECT id, status, code, created_at FROM ask_research WHERE question_id = ?1 ORDER BY id DESC LIMIT 1",
    )
    .bind(q.id)
    .first<{ id: number; status: ResearchStatus; code: ResearchCode | null; created_at: string }>();
  const needs = await db
    .prepare(
      "SELECT domain, gap_kind, status FROM ask_need WHERE question_id = ?1 ORDER BY first_at, domain, gap_kind",
    )
    .bind(q.id)
    .all<{ domain: TopicDomain; gap_kind: GapKind; status: NeedStatus }>();
  const found = await db
    .prepare(
      `SELECT e.id, e.title, e.org, e.url, e.status,
              e.research_id IN (SELECT r.id FROM ask_research r WHERE r.question_id = ?1) AS own
       FROM evidence_found e
       WHERE e.status IN ${states}
         AND (own
              OR EXISTS (SELECT 1 FROM ask_need n WHERE n.question_id = ?1 AND n.domain <> 'other'
                           AND n.domain = e.domain AND n.gap_kind = e.gap_kind)
              OR EXISTS (SELECT 1 FROM ask_research s WHERE s.question_id = ?1
                           AND s.code IN ('found', 'recent') AND s.domain <> 'other'
                           AND s.domain = e.domain AND s.gap_kind = e.gap_kind))
       ORDER BY own DESC, e.fetched_at DESC, e.id DESC LIMIT ?2`,
    )
    .bind(q.id, RESEARCH_BLOCK_FOUND_LIMIT)
    .all<{
      id: number;
      title: string;
      org: string;
      url: string;
      status: "unconfirmed" | "confirmed";
    }>();
  return {
    request: request
      ? {
          id: request.id,
          status: request.status,
          code: request.code,
          createdAt: request.created_at,
          line: requestLine(request.status, request.code),
        }
      : null,
    needs: needs.results.map((n) => ({
      domain: n.domain,
      gapKind: n.gap_kind,
      status: n.status,
      label: needLabel(n.domain, n.gap_kind, n.status),
    })),
    found: found.results.map((f) => ({
      id: f.id,
      title: f.title,
      org: f.org,
      url: f.url,
      host: hostOf(f.url),
      state: f.status,
      tag: foundTag(f.status),
    })),
    canReask:
      q.status === "done" &&
      needs.results.some((n) => n.status === "secured") &&
      !threadActive &&
      q.red_lock === 0 &&
      q.red_flag === 0 &&
      q.card_updates < ASK_REASK_MAX,
  };
}

// ── 나 : 관리자 기기의 「찾은 자료」 ───────────────────────────

interface FoundRow {
  id: number;
  research_id: number;
  url: string;
  title: string;
  org: string;
  domain: TopicDomain;
  gap_kind: GapKind;
  quotes: string;
  summary: string | null;
  status: EvidenceState;
  fetched_at: string;
  decided_at: string | null;
  moved_at: string | null;
  hold: "earlier_consult" | "conflict" | null;
}

function parseQuotes(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

researchRoutes.get("/api/research/found", async (c) => {
  const gate = await adminGate(c);
  if (typeof gate !== "string") return gate;
  const status = z.enum(EVIDENCE_STATES).safeParse(c.req.query("status"));
  if (!status.success) return invalid();
  const rows = await c.env.DB.prepare(
    `SELECT id, research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, decided_at, moved_at,
       (SELECT h.code FROM evidence_hold h WHERE h.evidence_id = evidence_found.id) AS hold
     FROM evidence_found WHERE status = ?1 ORDER BY id DESC LIMIT ?2`,
  )
    .bind(status.data, RESEARCH_FOUND_LIST_LIMIT)
    .all<FoundRow>();
  return jsonResponse(200, {
    items: rows.results.map((r) => ({
      id: r.id,
      researchId: r.research_id,
      url: r.url,
      host: hostOf(r.url),
      title: r.title,
      org: r.org,
      domain: r.domain,
      domainLabel: DOMAIN_LABELS[r.domain],
      gapKind: r.gap_kind,
      // 글을 저장하지 않는 호스트의 옛 행은 싣지 않는다
      quotes: linkOnly(r.url) ? [] : parseQuotes(r.quotes),
      summary: linkOnly(r.url) ? null : r.summary,
      status: r.status,
      fetchedAt: r.fetched_at,
      decidedAt: r.decided_at,
      movedAt: r.moved_at,
      ...(r.hold === null ? {} : { hold: REVISE_COPY.held[r.hold] }),
    })),
  });
});

researchRoutes.post("/api/evidence-found/:id/decision", async (c) => {
  const gate = await adminGate(c);
  if (typeof gate !== "string") return gate;
  const parsed = DecisionSchema.safeParse(await readJson(c.req.raw));
  if (!parsed.success) return invalid();
  const rawId = c.req.param("id");
  if (!ID.test(rawId)) return notFound();
  const id = Number(rawId);
  const target: EvidenceState = parsed.data.decision === "confirm" ? "confirmed" : "discarded";
  const db = c.env.DB;
  const cur = await db
    .prepare("SELECT status, moved_at, url, quotes FROM evidence_found WHERE id = ?1")
    .bind(id)
    .first<{ status: EvidenceState; moved_at: string | null; url: string; quotes: string }>();
  if (!cur) return notFound();
  if (cur.moved_at !== null) return errorResponse(409, "moved", "이미 정식 근거로 옮긴 자료예요.");
  if (target === "confirmed" && (linkOnly(cur.url) || parseQuotes(cur.quotes).length === 0))
    return errorResponse(409, "no_quote", "글을 저장하지 않는 자료라 근거로 넣을 수 없어요.");
  // 관리자가 정하면 보류는 끝난다(T-K5)
  const unhold = () => db.prepare("DELETE FROM evidence_hold WHERE evidence_id = ?1").bind(id);
  if (cur.status === target) {
    await unhold().run();
    return jsonResponse(200, { id, status: target });
  }

  const nowIso = iso(c.get("deps").now());
  const [upd] = await db.batch([
    db
      .prepare(
        `UPDATE evidence_found SET status = ?2, decided_at = ?3, decided_tag = ?4
         WHERE id = ?1 AND status = ?5 AND moved_at IS NULL`,
      )
      .bind(id, target, nowIso, gate, cur.status),
    db
      .prepare(
        `INSERT INTO research_audit (at, device_tag, action, target_id, detail)
         SELECT ?1, ?2, ?3, ?4, ?5
         WHERE EXISTS (SELECT 1 FROM evidence_found WHERE id = ?4 AND status = ?6 AND decided_at = ?1 AND decided_tag = ?2)
           AND NOT EXISTS (SELECT 1 FROM research_audit a WHERE a.at = ?1 AND a.target_id = ?4 AND a.action = ?3)`,
      )
      .bind(nowIso, gate, parsed.data.decision, id, `${cur.status}>${target}`, target),
    db
      .prepare(
        `DELETE FROM evidence_hold WHERE evidence_id = ?1
         AND EXISTS (SELECT 1 FROM evidence_found WHERE id = ?1 AND status = ?2 AND decided_at = ?3)`,
      )
      .bind(id, target, nowIso),
  ]);
  if (upd?.meta.changes === 1) return jsonResponse(200, { id, status: target });

  // 그사이 다른 기기가 먼저 바꿨다: 다시 읽어 맞는 응답을 낸다.
  const now = await db
    .prepare("SELECT status, moved_at FROM evidence_found WHERE id = ?1")
    .bind(id)
    .first<{ status: EvidenceState; moved_at: string | null }>();
  if (!now) return notFound();
  if (now.moved_at !== null) return errorResponse(409, "moved", "이미 정식 근거로 옮긴 자료예요.");
  if (now.status === target) return jsonResponse(200, { id, status: target });
  return errorResponse(409, "conflict", "지금 상태에서는 할 수 없어요.");
});

// ── 다 : 관리자의 허용 기관 주소 넣기 ──────────────────────────

researchRoutes.post("/api/research/by-url", async (c) => {
  const gate = await adminGate(c);
  if (typeof gate !== "string") return gate;
  const parsed = ByUrlSchema.safeParse(await readJson(c.req.raw));
  if (!parsed.success) return invalid();
  const url = checkUrl(parsed.data.url);
  if (url === null || !hostAllowed(hostOf(url))) {
    return errorResponse(422, "validation_error", "입력을 확인해 주세요.", { code: "url" });
  }
  const db = c.env.DB;
  const nowMs = c.get("deps").now();
  const nowIso = iso(nowMs);

  const [ins] = await db.batch([
    db
      .prepare(
        `INSERT INTO ask_research (question_id, source, device_tag, domain, source_url, status, attempts, created_at, updated_at)
         SELECT NULL, 'admin', ?1, ?2, ?3, 'waiting', 0, ?4, ?4
         WHERE (SELECT COUNT(*) FROM ask_research WHERE source = 'admin' AND created_at > ?5) < ?6
         RETURNING id`,
      )
      .bind(gate, parsed.data.domain, url, nowIso, iso(nowMs - DAY_MS), RESEARCH_ADMIN_LIMIT_24H),
    db
      .prepare(
        `INSERT INTO research_audit (at, device_tag, action, target_id, detail)
         SELECT ?1, ?2, 'add_url', r.id, NULL FROM ask_research r
         WHERE r.source = 'admin' AND r.device_tag = ?2 AND r.created_at = ?1 AND r.source_url = ?3
           AND NOT EXISTS (SELECT 1 FROM research_audit a WHERE a.action = 'add_url' AND a.target_id = r.id)`,
      )
      .bind(nowIso, gate, url),
  ]);
  const created = ins?.results[0] as { id: number } | undefined;
  if (!created) return limitReached();
  return jsonResponse(201, { id: created.id, status: "waiting" });
});
