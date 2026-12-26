// 집 PC 워커 API — 찾은 자료로 답 고치기(T-K5, docs/05). 인증(Bearer)은 worker.ts 의 미들웨어가 앞에서 한다.
// 질문·답·자료 글·주소는 로그·오류에 쓰지 않는다. 워커를 믿지 않고 고친 답을 다시 검사한다.
import type { Context, Hono } from "hono";
import type { AppEnv } from "../app";
import { crisisClosed } from "../ask/closed";
import { activeTurnSql, collectStrings, LEASE_MS, parseCard, WORKER_ACTIVE } from "../ask/turns";
import { errorResponse, jsonResponse } from "../http/errors";
import { discardedAmong, discardedUrls } from "../research/discarded";
import { earlierSources } from "../research/revisions";
import { checkUrl, hostOf } from "../research/sanitize";
import { reviseChange } from "../../shared/ask-change";
import { hasForbiddenWord } from "../../shared/ask-forbidden";
import {
  AnswerSchema,
  ASK_ANSWER_MAX_BYTES,
  GENERAL_BASIS,
  type Answer,
} from "../../shared/ask-schema";
import { cleanOrg, cleanWeb, QUOTE_MAX_CHARS } from "../../shared/research-clean";
import { hostAllowed, linkOnly } from "../../shared/research-hosts";
import {
  REVISE_MAX_ATTEMPTS,
  ReviseFinishSchema,
  ReviseProgressSchema,
  type ReviseFinish,
} from "../../shared/research-schema";

const invalid = (code?: string) =>
  errorResponse(422, "validation_error", "입력을 확인해 주세요.", code ? { code } : undefined);
const conflict = (code: "closed" | "stale") =>
  errorResponse(409, "conflict", "지금 상태에서는 할 수 없어요.", { code });
const idOf = (s: string): number | null => (/^\d{1,9}$/.test(s) ? Number(s) : null);
const iso = (ms: number): string => new Date(ms).toISOString();

const crisisIn = (column: string) =>
  `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${column}) THEN ${column} ELSE '{}' END, '$.crisis') k WHERE k.value <> 'unclear')`;

/** 지금 답에 부모 위기 표시 칸이 있는가(`unclear` 만 있어도). 고친 답에는 그 칸을 실을 수 없다. */
const answerHasCrisis = (column: string) =>
  `json_type(CASE WHEN json_valid(${column}) THEN ${column} ELSE '{}' END, '$.crisis') IS NOT NULL`;

/**
 * 고쳐 쓸 수 없게 된 건(삭제·위급 잠금·부모 위기·지금 답 10단계). 첫 답이 아직 없는 건은 뒤의 조건에 안 걸린다.
 * 턴 글의 위기 낱말은 SQL 로 볼 수 없어 `crisisClosed` 가 함께 본다(집을 때·진행 보고·올릴 때).
 */
const gone = (r: string) => `(
  NOT EXISTS (SELECT 1 FROM ask_question q WHERE q.id = ${r}.question_id
    AND q.deleted_at IS NULL AND q.red_lock = 0 AND q.red_flag = 0)
  OR EXISTS (SELECT 1 FROM ask_answer a WHERE a.question_id = ${r}.question_id
    AND (a.level >= 10 OR ${answerHasCrisis("a.answer_json")}))
  OR EXISTS (SELECT 1 FROM ask_turn t WHERE t.id = ${r}.turn_id
    AND (t.deleted_at IS NOT NULL OR t.red_flag = 1))
  OR EXISTS (SELECT 1 FROM ask_turn t WHERE t.question_id = ${r}.question_id
    AND t.deleted_at IS NULL AND ${crisisIn("t.reply_json")}))`;

/** 같은 시도의 리스가 살아 있는 작업 중 행(?1 id, ?2 시도, ?3 지금). */
const mine = (r: string) =>
  `${r}.id = ?1 AND ${r}.status = 'working' AND ${r}.attempts = ?2 AND ${r}.lease_until >= ?3 AND NOT ${gone(r)}`;

const currentVersion = (r: string) =>
  `(SELECT COALESCE(MAX(h.version), 0) + 1 FROM ask_answer_history h WHERE h.question_id = ${r}.question_id)`;

/** ① 표시 문장에서만 보는 조건: 판이 그대로이고, 다른 일이 처리 중인 턴이 없다. */
const REVISE_COND = `${mine("ask_revise")} AND ask_revise.version IS NULL
  AND ${currentVersion("ask_revise")} = ask_revise.base_version
  AND EXISTS (SELECT 1 FROM ask_question q WHERE q.id = ask_revise.question_id AND q.status = 'done')
  AND EXISTS (SELECT 1 FROM ask_answer a WHERE a.question_id = ask_revise.question_id AND a.level <= 9)
  AND NOT EXISTS (SELECT 1 FROM ask_turn bt WHERE bt.question_id = ask_revise.question_id
    AND bt.deleted_at IS NULL AND (bt.status IN ${WORKER_ACTIVE} OR bt.card_status = 'pending'))
  AND NOT EXISTS (SELECT 1 FROM ask_turn nt WHERE nt.question_id = ask_revise.question_id AND nt.id > ?4)`;

const lastTurnId = async (db: D1Database, questionId: number): Promise<number> => {
  const row = await db
    .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM ask_turn WHERE question_id = ?1")
    .bind(questionId)
    .first<{ id: number }>();
  return row?.id ?? 0;
};

/** 이번 batch 의 ① 이 남긴 표시. */
const MARKED = `EXISTS (SELECT 1 FROM ask_revise m WHERE m.id = ?1 AND m.status = 'working'
  AND m.attempts = ?2 AND m.version = m.base_version + 1)`;

interface Row {
  id: number;
  attempts: number;
  question_id: number;
  turn_id: number;
  base_version: number;
}

async function body(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.raw.json();
  } catch {
    return undefined;
  }
}

/** 실패 보고: 시도가 남으면 다시 기다리고, 세 번째면 끝낸다. */
async function failRow(db: D1Database, id: number, attempts: number, code: string, now: string) {
  await db
    .prepare(
      `UPDATE ask_revise SET status = ?4, code = ?5, lease_until = NULL, version = NULL, updated_at = ?3
       WHERE id = ?1 AND status = 'working' AND attempts = ?2`,
    )
    .bind(id, attempts, now, attempts >= REVISE_MAX_ATTEMPTS ? "failed" : "waiting", code)
    .run();
}

/** 고쳐 쓰기의 잘못이 아닌 돌려놓기(release·stale): 시도를 돌려준다. */
async function releaseRow(db: D1Database, id: number, attempts: number, code: string, now: string) {
  await db
    .prepare(
      `UPDATE ask_revise SET status = 'waiting', code = ?4, attempts = attempts - 1, lease_until = NULL,
         version = NULL, updated_at = ?3
       WHERE id = ?1 AND status = 'working' AND attempts = ?2`,
    )
    .bind(id, attempts, now, code)
    .run();
}

async function closeRow(db: D1Database, id: number, now: string) {
  await db
    .prepare(
      `UPDATE ask_revise SET status = 'kept', code = 'closed', lease_until = NULL, updated_at = ?2
       WHERE id = ?1 AND status IN ('waiting','working')`,
    )
    .bind(id, now)
    .run();
}

/** 보류 넣기(문장마다 ?1·?2 뒤의 조건을 건다). 같은 주소의 아직 정하지 않은 행에만 건다. */
const holdStatements = (
  db: D1Database,
  holds: ReviseFinish["holds"],
  cond: string,
  args: readonly unknown[],
  now: string,
) =>
  holds.map((h) =>
    db
      .prepare(
        `INSERT INTO evidence_hold (evidence_id, code, created_at)
         SELECT e.id, ?5, ?6 FROM evidence_found e WHERE e.url = ?4 AND e.status = 'unconfirmed' AND ${cond}
         ON CONFLICT (evidence_id) DO NOTHING`,
      )
      .bind(...args, h.url, h.code, now),
  );

/** 고친 답의 서버 검사. 통과하면 저장할 값, 아니면 null. */
function checkRevised(
  finish: ReviseFinish,
  current: Answer,
  earlier: readonly { ref: string; url: string }[],
): { answer: Answer; json: string } | null {
  const parsed = AnswerSchema.safeParse(finish.answer);
  if (!parsed.success) return null;
  const next = parsed.data;
  const sources = finish.sources ?? [];
  // 같은 ref 에 다른 주소가 붙으면 앞 판 할 일의 링크가 바뀐다(앞 판과도, 보낸 것끼리도)
  const all = [...earlier, ...sources];
  if (sources.some((s) => all.some((e) => e.ref === s.ref && e.url !== s.url))) return null;
  const json = JSON.stringify(next);
  if (new TextEncoder().encode(json).byteLength > ASK_ANSWER_MAX_BYTES) return null;
  const strings: string[] = [];
  collectStrings(next, strings);
  if (strings.some(hasForbiddenWord)) return null;
  if (next.kind !== "behavior" || next.crisis !== undefined) return null;
  if (JSON.stringify(next.fromRecords) !== JSON.stringify(current.fromRecords)) return null;
  if (next.level < current.level || next.level > 9) return null;
  const allowed = new Set([
    GENERAL_BASIS,
    ...current.tryNow.map((t) => t.basis),
    ...current.evidence.map((e) => e.ref),
    ...sources.map((s) => s.ref),
  ]);
  if (
    ![...next.tryNow.map((t) => t.basis), ...next.evidence.map((e) => e.ref)].every((r) =>
      allowed.has(r),
    )
  )
    return null;
  // 워커가 적은 `use` 만 믿지 않는다: 「다」 등급·글을 저장하지 않는 호스트는 근거 줄에만 쓸 수 있다
  const brief = new Set(
    sources
      .filter((s) => s.use === "brief" || s.grade === "다" || linkOnly(s.url))
      .map((s) => s.ref),
  );
  if (next.tryNow.some((t) => brief.has(t.basis))) return null;
  if (!sources.every((s) => checkUrl(s.url) !== null && hostAllowed(hostOf(s.url)))) return null;
  return { answer: next, json };
}

/** 화면에 쓸 출처. 「나」만 발췌를 남긴다. */
function storedSources(finish: ReviseFinish): string {
  return JSON.stringify(
    (finish.sources ?? []).map((s) => ({
      ref: s.ref,
      org: cleanOrg(s.org, hostOf(s.url)),
      url: s.url,
      quote:
        s.grade === "나" && s.quote !== null && !linkOnly(s.url)
          ? cleanWeb(s.quote, QUOTE_MAX_CHARS)
          : null,
    })),
  );
}

export function registerWorkerReviseRoutes(app: Hono<AppEnv>): void {
  app.post("/api/worker/ask/revise/claim", async (c) => {
    const db = c.env.DB;
    const nowMs = c.get("deps").now();
    const now = iso(nowMs);
    const idle = (r: string) =>
      `(${r}.status = 'waiting' OR (${r}.status = 'working' AND ${r}.lease_until < ?1))`;
    const results = await db.batch([
      db
        .prepare(
          `UPDATE ask_revise SET status = 'kept', code = 'closed', lease_until = NULL, updated_at = ?1
           WHERE ${idle("ask_revise")} AND ${gone("ask_revise")}`,
        )
        .bind(now),
      db
        .prepare(
          `UPDATE ask_revise SET status = 'failed', code = 'attempts', lease_until = NULL, updated_at = ?1
           WHERE ${idle("ask_revise")} AND attempts >= ${String(REVISE_MAX_ATTEMPTS)}`,
        )
        .bind(now),
      db
        .prepare(
          `UPDATE ask_revise SET status = 'working', attempts = attempts + 1, lease_until = ?2,
             base_version = ${currentVersion("ask_revise")}, version = NULL, updated_at = ?1
           WHERE id = (
             SELECT r.id FROM ask_revise r
             JOIN ask_question q ON q.id = r.question_id
             JOIN ask_answer a ON a.question_id = r.question_id
             WHERE ${idle("r")} AND r.attempts < ${String(REVISE_MAX_ATTEMPTS)}
               AND q.status = 'done' AND NOT ${gone("r")}
               AND json_extract(CASE WHEN json_valid(a.answer_json) THEN a.answer_json ELSE '{}' END, '$.kind') = 'behavior'
               AND a.level <= 9
               AND NOT EXISTS (SELECT 1 FROM ask_turn bt WHERE bt.question_id = r.question_id
                 AND bt.deleted_at IS NULL AND ${activeTurnSql("bt")})
             ORDER BY r.id LIMIT 1)
           RETURNING id, attempts, question_id, turn_id, base_version`,
        )
        .bind(now, iso(nowMs + LEASE_MS)),
    ]);
    const row = results[2]?.results[0] as Row | undefined;
    if (!row) return new Response(null, { status: 204 });
    if (await crisisClosed(db, row.question_id)) {
      await closeRow(db, row.id, now);
      return new Response(null, { status: 204 });
    }
    const q = await db
      .prepare(
        `SELECT q.body, q.asked_by, a.answer_json,
           (SELECT t.body FROM ask_turn t WHERE t.id = ?2) AS turn_body
         FROM ask_question q JOIN ask_answer a ON a.question_id = q.id WHERE q.id = ?1`,
      )
      .bind(row.question_id, row.turn_id)
      .first<{ body: string; asked_by: string; answer_json: string; turn_body: string | null }>();
    const answer = parseCard(q?.answer_json ?? null);
    if (!q || !answer) {
      await failRow(db, row.id, row.attempts, "answer", now);
      return new Response(null, { status: 204 });
    }
    return jsonResponse(200, {
      id: row.id,
      attempts: row.attempts,
      questionId: row.question_id,
      turnId: row.turn_id,
      baseVersion: row.base_version,
      question: { body: q.body, askedBy: q.asked_by },
      turnBody: q.turn_body,
      answer,
      discarded: await discardedUrls(db),
      known: await earlierSources(db, row.question_id),
    });
  });

  app.post("/api/worker/ask/revise/:id/progress", async (c) => {
    const id = idOf(c.req.param("id"));
    const parsed = ReviseProgressSchema.safeParse(await body(c));
    if (id === null || !parsed.success) return invalid();
    const nowMs = c.get("deps").now();
    const target = await c.env.DB.prepare("SELECT question_id FROM ask_revise WHERE id = ?1")
      .bind(id)
      .first<{ question_id: number }>();
    if (target && (await crisisClosed(c.env.DB, target.question_id))) return conflict("closed");
    const res = await c.env.DB.prepare(
      `UPDATE ask_revise SET lease_until = ?4, updated_at = ?3 WHERE ${mine("ask_revise")}`,
    )
      .bind(id, parsed.data.attempts, iso(nowMs), iso(nowMs + LEASE_MS))
      .run();
    return res.meta.changes === 0 ? conflict("closed") : new Response(null, { status: 204 });
  });

  app.post("/api/worker/ask/revise/:id/finish", async (c) => {
    const id = idOf(c.req.param("id"));
    const parsed = ReviseFinishSchema.safeParse(await body(c));
    if (id === null || !parsed.success) return invalid();
    const finish = parsed.data;
    const { attempts } = finish;
    const db = c.env.DB;
    const now = iso(c.get("deps").now());
    const row = await db
      .prepare(
        `SELECT r.question_id, ${gone("r")} AS closed, a.answer_json
         FROM ask_revise r LEFT JOIN ask_answer a ON a.question_id = r.question_id
         WHERE r.id = ?1 AND r.status = 'working' AND r.attempts = ?2 AND r.lease_until >= ?3`,
      )
      .bind(id, attempts, now)
      .first<{ question_id: number; closed: number; answer_json: string | null }>();
    if (!row) return conflict("stale");
    // 닫힘 검사보다 먼저 센다: 검사 뒤에 낀 턴은 ① 이 막는다
    const lastTurn = await lastTurnId(db, row.question_id);
    if (row.closed === 1 || (await crisisClosed(db, row.question_id))) {
      await closeRow(db, id, now);
      return conflict("closed");
    }
    if (finish.result === "release") {
      await releaseRow(db, id, attempts, finish.code, now);
      return jsonResponse(200, { status: "waiting" });
    }
    if (finish.result === "failed") {
      await failRow(db, id, attempts, finish.code, now);
      return jsonResponse(200, { status: attempts >= REVISE_MAX_ATTEMPTS ? "failed" : "waiting" });
    }
    const args = [id, attempts, now] as const;
    if (finish.result === "kept") {
      await db.batch([
        ...holdStatements(
          db,
          finish.holds,
          `EXISTS (SELECT 1 FROM ask_revise r WHERE ${mine("r")})`,
          args,
          now,
        ),
        db
          .prepare(
            `UPDATE ask_revise SET status = 'kept', code = ?4, lease_until = NULL, updated_at = ?3
             WHERE ${mine("ask_revise")}`,
          )
          .bind(...args, finish.code),
      ]);
      return jsonResponse(200, { status: "kept" });
    }

    // 관리자가 버린 자료로는 고치지 않는다. 다시 해도 같으므로 닫는다
    const urls = (finish.sources ?? []).map((s) => s.url);
    if ((await discardedAmong(db, urls)).size > 0) {
      await db
        .prepare(
          `UPDATE ask_revise SET status = 'kept', code = 'discarded', lease_until = NULL, updated_at = ?3
           WHERE ${mine("ask_revise")}`,
        )
        .bind(...args)
        .run();
      return conflict("closed");
    }
    const current = parseCard(row.answer_json);
    const checked = current
      ? checkRevised(finish, current, await earlierSources(db, row.question_id))
      : null;
    if (!current || !checked) {
      await failRow(db, id, attempts, "invalid", now);
      return invalid("revise_check");
    }
    const qid = row.question_id;
    const { change, changed } = reviseChange(current, checked.answer);
    while (JSON.stringify(changed).length > 1500) changed.pop();
    const results = await db.batch([
      // ① 표시. 판 조건은 여기에만 건다(②가 이력을 늘리므로 뒤 문장에 걸면 성공하는 올리기도 막힌다)
      db
        .prepare(
          `UPDATE ask_revise SET version = base_version + 1, updated_at = ?3 WHERE ${REVISE_COND}`,
        )
        .bind(...args, lastTurn),
      // ② 지금 답을 이력으로
      db
        .prepare(
          `INSERT INTO ask_answer_history (question_id, version, level, answer_json, review_score, model, total_ms, created_at)
           SELECT a.question_id,
                  (SELECT COALESCE(MAX(h.version), 0) + 1 FROM ask_answer_history h WHERE h.question_id = a.question_id),
                  a.level, a.answer_json, a.review_score, a.model, a.total_ms, a.created_at
           FROM ask_answer a WHERE a.question_id = ?4 AND ${MARKED} AND ?3 <> ''`,
        )
        .bind(...args, qid),
      // ③ 새 답(검토 점수는 앞 답의 값을 둔다)
      db
        .prepare(
          `UPDATE ask_answer SET level = ?5, answer_json = ?6, model = COALESCE(?7, model), created_at = ?3
           WHERE question_id = ?4 AND ${MARKED}`,
        )
        .bind(...args, qid, checked.answer.level, checked.json, finish.model ?? null),
      // ④ 보류
      ...holdStatements(db, finish.holds, `${MARKED} AND ?3 <> ''`, args, now),
      // ⑤ 끝
      db
        .prepare(
          `UPDATE ask_revise SET status = 'done', code = 'ok', change = ?5, changed = ?6, sources = ?7,
             after_turn_id = (SELECT t.id FROM ask_turn t WHERE t.question_id = ?4 AND t.deleted_at IS NULL
               AND (t.replied_at IS NOT NULL OR t.status = 'done') ORDER BY t.seq DESC LIMIT 1),
             lease_until = NULL, updated_at = ?3
           WHERE id = ?1 AND ${MARKED}`,
        )
        .bind(...args, qid, change, JSON.stringify(changed), storedSources(finish)),
    ]);
    const wrote = [results[0], results[1], results[2], results[results.length - 1]];
    if (wrote.some((r) => r?.meta.changes !== 1)) {
      await releaseRow(db, id, attempts, "stale", now);
      return conflict("stale");
    }
    return jsonResponse(200, { status: "done" });
  });
}
