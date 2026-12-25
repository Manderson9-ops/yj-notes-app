// 집 PC 워커 API — 동시에 찾기 보고(T-K4, docs/05). 인증(Bearer)은 worker.ts 의 미들웨어가 앞에서 한다.
// 자료 글·주소는 로그·오류에 쓰지 않는다. 워커를 믿지 않고 출처를 다시 정리한다.
import type { Hono } from "hono";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import { checkUrl, cleanSource, hostOf } from "../research/sanitize";
import { researchEnabled, showUnconfirmed } from "../research/settings";
import { cleanOrg, cleanTitle } from "../../shared/research-clean";
import { hostAllowed } from "../../shared/research-hosts";
import { FindReportSchema, type FindReport } from "../../shared/research-schema";

const invalid = () => errorResponse(422, "validation_error", "입력을 확인해 주세요.");
const closed = () =>
  errorResponse(409, "conflict", "지금 상태에서는 할 수 없어요.", { code: "closed" });

/** 위기 종류가 애매함(unclear)뿐이면 막지 않는다. */
const crisisIn = (column: string) =>
  `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${column}) THEN ${column} ELSE '{}' END, '$.crisis') k WHERE k.value <> 'unclear')`;

/** 이 질문(·턴)에 지금도 찾아도 되는가. */
async function open(db: D1Database, questionId: number, turnId: number): Promise<boolean> {
  const q = await db
    .prepare(
      `SELECT 1 AS x FROM ask_question q
       WHERE q.id = ?1 AND q.deleted_at IS NULL AND q.red_lock = 0 AND q.red_flag = 0
         AND NOT EXISTS (SELECT 1 FROM ask_answer a WHERE a.question_id = q.id AND ${crisisIn("a.answer_json")})
         AND (?2 = 0 OR EXISTS (SELECT 1 FROM ask_turn t WHERE t.id = ?2 AND t.question_id = q.id
               AND t.kind = 'followup' AND t.deleted_at IS NULL AND t.red_flag = 0
               AND NOT ${crisisIn("t.reply_json")}))`,
    )
    .bind(questionId, turnId)
    .first<{ x: number }>();
  return q !== null;
}

interface Link {
  kind: "usable" | "seen";
  url: string;
  title: string;
  org: string;
  gapKind: string;
  quotes: string[];
  summary: string | null;
  fetchedAt: string;
}

/** 출처를 다시 정리한다. 버릴 것은 버린다. */
function cleanLinks(report: FindReport): Link[] {
  const out: Link[] = [];
  report.sources.forEach((s, i) => {
    if (s.kind === "usable" && s.quotes.length > 0) {
      const c = cleanSource({ ...s, domain: report.domain }, i + 1);
      if (c) out.push({ ...c, kind: s.kind });
      return;
    }
    // 링크만(「다」 등급·열어 본 글): 인용·요약은 저장하지 않는다
    const url = checkUrl(s.url);
    if (url === null) return;
    const host = hostOf(url);
    if (host === "" || !hostAllowed(host)) return;
    out.push({
      kind: s.kind,
      url,
      title: cleanTitle(s.title, i + 1),
      org: cleanOrg(s.org, host),
      gapKind: s.gapKind,
      quotes: [],
      summary: null,
      fetchedAt: s.fetchedAt,
    });
  });
  return out;
}

export function registerWorkerFindRoutes(workerRoutes: Hono<AppEnv>): void {
  workerRoutes.post("/api/worker/ask/find", async (c) => {
    let body: unknown;
    try {
      body = await c.req.raw.json();
    } catch {
      return invalid();
    }
    const parsed = FindReportSchema.safeParse(body);
    if (!parsed.success) return invalid();
    const report = parsed.data;
    const { questionId, turnId } = report;
    const db = c.env.DB;
    const enabled = async () => (await researchEnabled(db)) && (await showUnconfirmed(db));
    // 열려 있는지만 묻는다: 설정이 꺼져 있어도 닫힌 질문은 알려 주고, 아무것도 쓰지 않는다
    if (report.status === "check") {
      if (!(await open(db, questionId, turnId))) return closed();
      return jsonResponse(200, { enabled: await enabled() });
    }
    if (!(await enabled())) return jsonResponse(200, { enabled: false });
    const now = new Date(c.get("deps").now()).toISOString();
    if (!(await open(db, questionId, turnId))) {
      await db
        .prepare(
          "UPDATE ask_find SET status = 'closed', code = 'closed', updated_at = ?3 WHERE question_id = ?1 AND turn_id = ?2",
        )
        .bind(questionId, turnId, now)
        .run();
      return closed();
    }

    const links = cleanLinks(report);
    // 쓸 수 있다던 출처가 모두 버려지면 못 찾은 것이다
    const status = report.status === "found" && links.length === 0 ? "none" : report.status;
    const places = report.places.filter((h) => hostAllowed(h));
    // 뒤 문장들은 이번 요청이 행을 바꿨을 때만 실행된다
    const gate = "f.question_id = ?1 AND f.turn_id = ?2 AND f.status = ?3 AND f.updated_at = ?4";
    const gateArgs = [questionId, turnId, status, now] as const;
    const statements = [
      db
        .prepare(
          `INSERT INTO ask_find (question_id, turn_id, status, code, domain, missing, places, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8
           WHERE EXISTS (SELECT 1 FROM ask_question WHERE id = ?1 AND deleted_at IS NULL AND red_lock = 0 AND red_flag = 0)
           ON CONFLICT (question_id, turn_id) DO UPDATE SET
             status = excluded.status, code = excluded.code, domain = excluded.domain,
             missing = excluded.missing, places = excluded.places, updated_at = excluded.updated_at
           WHERE ask_find.status IN ('searching','deferred')
             AND NOT (ask_find.status = 'deferred' AND excluded.status = 'deferred')`,
        )
        .bind(
          questionId,
          turnId,
          status,
          report.code,
          report.domain,
          JSON.stringify(report.missing),
          JSON.stringify(places),
          now,
        ),
      ...links
        .filter((l) => l.quotes.length > 0)
        .map((l) =>
          db
            .prepare(
              `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, created_at)
               SELECT 0, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'unconfirmed', ?12, ?4 FROM ask_find f WHERE ${gate}
               ON CONFLICT (url, gap_kind) DO UPDATE SET
                 title = excluded.title, quotes = excluded.quotes, summary = excluded.summary, fetched_at = excluded.fetched_at
               WHERE evidence_found.quotes = '[]' AND excluded.quotes <> '[]' AND evidence_found.status = 'unconfirmed'`,
            )
            .bind(
              ...gateArgs,
              l.url,
              l.title,
              l.org,
              report.domain,
              l.gapKind,
              JSON.stringify(l.quotes),
              l.summary,
              l.fetchedAt,
            ),
        ),
      db
        .prepare(
          `DELETE FROM ask_find_link WHERE find_id IN (SELECT f.id FROM ask_find f WHERE ${gate})`,
        )
        .bind(...gateArgs),
      ...links.map((l, i) =>
        db
          .prepare(
            `INSERT INTO ask_find_link (find_id, seq, kind, url, title, org, evidence_id)
             SELECT f.id, ?5, ?6, ?7, ?8, ?9, (SELECT e.id FROM evidence_found e WHERE e.url = ?7 AND e.gap_kind = ?10)
             FROM ask_find f WHERE ${gate}`,
          )
          .bind(...gateArgs, i + 1, l.kind, l.url, l.title, l.org, l.gapKind),
      ),
      // 찾은 자료로 답 고치기(T-K5): 찾기 하나에 하나. 쓸 출처가 없다고 하면 바로 「그대로」로 적는다
      ...(report.revise !== undefined && status === "found"
        ? [
            db
              .prepare(
                `INSERT INTO ask_revise (find_id, question_id, turn_id, status, code, created_at, updated_at)
                 SELECT f.id, ?1, ?2, ?5, ?6, ?4, ?4 FROM ask_find f WHERE ${gate}
                 ON CONFLICT (find_id) DO NOTHING`,
              )
              .bind(
                ...gateArgs,
                report.revise === "yes" ? "waiting" : "kept",
                report.revise === "yes" ? null : "not_usable",
              ),
          ]
        : []),
    ];
    await db.batch(statements);
    const row = await db
      .prepare("SELECT status FROM ask_find WHERE question_id = ?1 AND turn_id = ?2")
      .bind(questionId, turnId)
      .first<{ status: string }>();
    if (!row) return closed();
    return jsonResponse(200, { enabled: true, status: row.status });
  });
}
