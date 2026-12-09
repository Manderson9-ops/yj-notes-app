// 집 PC 워커 API — 앱 안 자료 찾기(T-G2). 인증(Bearer)은 worker.ts 의 미들웨어가 앞에서 한다(이 라우트들은 그 뒤에 등록된다).
// 질문 본문·한계 줄·자료 글·주소는 로그·오류에 쓰지 않는다. claim 응답은 본문이 들어 있어 no-store.
import type { Hono } from "hono";
import type { AppEnv } from "../app";
import { parseCard } from "../ask/turns";
import { errorResponse, jsonResponse } from "../http/errors";
import { cleanSource } from "../research/sanitize";
import { researchEnabled } from "../research/settings";
import {
  NeedsUploadSchema,
  RESEARCH_APPROVED_LIMIT,
  RESEARCH_APPROVED_MAX_BYTES,
  RESEARCH_DONE_CODES,
  RESEARCH_LEASE_MS,
  RESEARCH_MAX_ATTEMPTS,
  ResearchFinishSchema,
  type ApprovedItem,
  type GapKind,
  type TopicDomain,
} from "../../shared/research-schema";

const ID = /^[0-9]{1,9}$/;
const iso = (ms: number): string => new Date(ms).toISOString();
const notFound = () => errorResponse(404, "not_found", "찾을 수 없어요.");
const conflict = () => errorResponse(409, "conflict", "지금 상태에서는 할 수 없어요.");
const invalid = () => errorResponse(422, "validation_error", "입력을 확인해 주세요.");
const NO_STORE = { "Cache-Control": "no-store" };
const encoder = new TextEncoder();

async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

/** 가족 요청의 질문이 지워졌거나 위급 잠금이면 찾지 않는다(관리자 주소 넣기는 질문이 없어 해당 없음). */
const QUESTION_OK = `(question_id IS NULL OR EXISTS (SELECT 1 FROM ask_question q
  WHERE q.id = ask_research.question_id AND q.deleted_at IS NULL AND q.red_lock = 0 AND q.red_flag = 0))`;
const PICKABLE = "(status = 'waiting' OR (status = 'working' AND lease_until < ?1))";
/** 집을 수 있는 요청의 조건. ?1=지금 ?2=시도 한도 */
const CLAIMABLE = `${PICKABLE} AND attempts < ?2 AND ${QUESTION_OK}`;

interface ClaimedRow {
  id: number;
  source: "family" | "admin";
  question_id: number | null;
  domain: TopicDomain | null;
  source_url: string | null;
}

export function registerWorkerResearchRoutes(routes: Hono<AppEnv>): void {
  routes.post("/api/worker/research/claim", async (c) => {
    const db = c.env.DB;
    if (!(await researchEnabled(db))) return new Response(null, { status: 204 });
    const nowMs = c.get("deps").now();
    const now = iso(nowMs);

    // 리스가 끝났는데 시도가 한도에 이른 요청은 못 찾음(error)으로 닫는다.
    await db
      .prepare(
        `UPDATE ask_research SET status = 'none', code = 'error', lease_until = NULL, updated_at = ?1
         WHERE status = 'working' AND lease_until < ?1 AND attempts >= ?2`,
      )
      .bind(now, RESEARCH_MAX_ATTEMPTS)
      .run();
    // 질문이 지워졌거나 위급 잠금이 된 가족 요청은 찾지 않고 비어 있음(empty)으로 닫는다.
    await db
      .prepare(
        `UPDATE ask_research SET status = 'none', code = 'empty', lease_until = NULL, updated_at = ?1
         WHERE ${PICKABLE} AND NOT ${QUESTION_OK}`,
      )
      .bind(now)
      .run();

    // 가장 오래된 한 건을 골라 같은 조건을 다시 건 UPDATE 로 원자적으로 집는다. 0행이면(그사이 다른 claim 이 집음) 한 번 더 한다.
    for (let attempt = 0; attempt < 2; attempt++) {
      const cand = await db
        .prepare(`SELECT id FROM ask_research WHERE ${CLAIMABLE} ORDER BY created_at, id LIMIT 1`)
        .bind(now, RESEARCH_MAX_ATTEMPTS)
        .first<{ id: number }>();
      if (!cand) return new Response(null, { status: 204 });
      const claimed = await db
        .prepare(
          `UPDATE ask_research
           SET status = 'working', lease_until = ?3, attempts = attempts + 1, updated_at = ?1
           WHERE id = ?4 AND ${CLAIMABLE}
           RETURNING id, source, question_id, domain, source_url`,
        )
        .bind(now, RESEARCH_MAX_ATTEMPTS, iso(nowMs + RESEARCH_LEASE_MS), cand.id)
        .first<ClaimedRow>();
      if (!claimed) continue;

      if (claimed.source === "admin") {
        return jsonResponse(
          200,
          { id: claimed.id, source: "admin", url: claimed.source_url, domain: claimed.domain },
          NO_STORE,
        );
      }
      const q = await db
        .prepare("SELECT id, body FROM ask_question WHERE id = ?1 AND deleted_at IS NULL")
        .bind(claimed.question_id)
        .first<{ id: number; body: string }>();
      if (!q) return new Response(null, { status: 204 });
      const card = await db
        .prepare("SELECT answer_json FROM ask_answer WHERE question_id = ?1")
        .bind(q.id)
        .first<{ answer_json: string }>();
      const limits = parseCard(card?.answer_json ?? null)?.limits;
      return jsonResponse(
        200,
        {
          id: claimed.id,
          source: "family",
          question: { id: q.id, body: q.body },
          ...(limits ? { limits } : {}),
        },
        NO_STORE,
      );
    }
    return new Response(null, { status: 204 });
  });

  routes.post("/api/worker/research/:id/progress", async (c) => {
    const rawId = c.req.param("id");
    if (!ID.test(rawId)) return notFound();
    const nowMs = c.get("deps").now();
    const res = await c.env.DB.prepare(
      "UPDATE ask_research SET lease_until = ?1, updated_at = ?2 WHERE id = ?3 AND status = 'working'",
    )
      .bind(iso(nowMs + RESEARCH_LEASE_MS), iso(nowMs), Number(rawId))
      .run();
    if (res.meta.changes === 0) return conflict();
    return new Response(null, { status: 204 });
  });

  routes.post("/api/worker/research/:id/finish", async (c) => {
    const rawId = c.req.param("id");
    if (!ID.test(rawId)) return notFound();
    const parsed = ResearchFinishSchema.safeParse(await readJson(c.req.raw));
    if (!parsed.success) return invalid();
    const body = parsed.data;
    // found 가 아니면 출처가 비어 있어야 하고, found 는 출처가 하나는 있어야 한다.
    if (body.code !== "found" && body.sources.length > 0) return invalid();
    if (body.code === "found" && body.sources.length === 0) return invalid();

    const id = Number(rawId);
    const db = c.env.DB;
    const nowMs = c.get("deps").now();
    const now = iso(nowMs);
    const clean = body.sources.map((s, i) => cleanSource(s, i + 1));
    const kept = clean.filter((s) => s !== null);
    const dropped = clean.length - kept.length;
    // 찾았다고 했지만 서버가 모두 버렸으면 「찾음」으로 적지 않는다.
    const finalCode = body.code === "found" && kept.length === 0 ? "empty" : body.code;
    const status = RESEARCH_DONE_CODES.includes(finalCode) ? "done" : "none";

    // 한 묶음(트랜잭션): 자료 삽입은 요청이 아직 working 일 때만(UPDATE 보다 앞), 마지막 UPDATE 가 working 인 요청만 끝낸다.
    const results = await db.batch([
      ...kept.map((s) =>
        db
          .prepare(
            `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, created_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'unconfirmed', ?9, ?10
             WHERE EXISTS (SELECT 1 FROM ask_research WHERE id = ?1 AND status = 'working')
             ON CONFLICT (url, gap_kind) DO NOTHING`,
          )
          .bind(
            id,
            s.url,
            s.title,
            s.org,
            s.domain,
            s.gapKind,
            JSON.stringify(s.quotes),
            s.summary,
            s.fetchedAt,
            now,
          ),
      ),
      db
        .prepare(
          `UPDATE ask_research
           SET status = ?2, code = ?3, domain = COALESCE(?4, domain), gap_kind = COALESCE(?5, gap_kind),
               lease_until = NULL, updated_at = ?6
           WHERE id = ?1 AND status = 'working'`,
        )
        .bind(id, status, finalCode, body.domain ?? null, body.gapKind ?? null, now),
    ]);
    const last = results[results.length - 1];
    if (last?.meta.changes !== 1) {
      const exists = await db
        .prepare("SELECT 1 AS x FROM ask_research WHERE id = ?1")
        .bind(id)
        .first<{ x: number }>();
      return exists ? conflict() : notFound();
    }
    return jsonResponse(200, { status, dropped });
  });

  routes.post("/api/worker/research/needs", async (c) => {
    const parsed = NeedsUploadSchema.safeParse(await readJson(c.req.raw));
    if (!parsed.success) return invalid();
    const db = c.env.DB;
    const now = iso(c.get("deps").now());
    // 없는·지워진 질문은 건너뛴다. changed_at 은 상태가 바뀔 때만 갱신한다. 꺼짐이어도 받는다.
    await db.batch(
      parsed.data.items.map((it) =>
        db
          .prepare(
            `INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?5
             WHERE EXISTS (SELECT 1 FROM ask_question WHERE id = ?1 AND deleted_at IS NULL)
             ON CONFLICT (question_id, domain, gap_kind) DO UPDATE SET
               status = excluded.status,
               changed_at = CASE WHEN ask_need.status <> excluded.status THEN excluded.changed_at ELSE ask_need.changed_at END`,
          )
          .bind(it.questionId, it.domain, it.gapKind, it.status, now),
      ),
    );
    return new Response(null, { status: 204 });
  });

  routes.get("/api/worker/research/approved", async (c) => {
    const db = c.env.DB;
    if (!(await researchEnabled(db))) {
      return jsonResponse(200, { enabled: false, items: [] }, NO_STORE);
    }
    const rows = await db
      .prepare(
        `SELECT id, url, title, org, domain, gap_kind, quotes, decided_at FROM evidence_found
         WHERE status = 'confirmed' AND moved_at IS NULL ORDER BY id LIMIT ?1`,
      )
      .bind(RESEARCH_APPROVED_LIMIT)
      .all<{
        id: number;
        url: string;
        title: string;
        org: string;
        domain: TopicDomain;
        gap_kind: GapKind;
        quotes: string;
        decided_at: string | null;
      }>();
    const items: ApprovedItem[] = [];
    for (const r of rows.results) {
      let quotes: unknown;
      try {
        quotes = JSON.parse(r.quotes);
      } catch {
        continue;
      }
      if (!Array.isArray(quotes)) continue;
      items.push({
        id: r.id,
        url: r.url,
        title: r.title,
        org: r.org,
        domain: r.domain,
        gapKind: r.gap_kind,
        quotes: quotes.filter((q): q is string => typeof q === "string").slice(0, 3),
        decidedAt: r.decided_at,
      });
    }
    // 크기 상한: 뒤쪽부터 뺀다(id 오름차순이라 오래 기다린 것이 먼저 남는다).
    while (
      items.length > 0 &&
      encoder.encode(JSON.stringify({ enabled: true, items })).byteLength >
        RESEARCH_APPROVED_MAX_BYTES
    ) {
      items.pop();
    }
    return jsonResponse(200, { enabled: true, items }, NO_STORE);
  });
}
