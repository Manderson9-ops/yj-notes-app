// GET /api/ask/:id 의 `find` 와 목록의 알림 글(동시에 찾기, T-K4 · docs/05).
import { crisisClosed, crisisClosedAmong } from "../ask/closed";
import { FIND_COPY, foundTag, REVISE_COPY } from "./labels";
import { hostOf } from "./sanitize";
import { researchEnabled, showUnconfirmed } from "./settings";
import type { FindStatus } from "../../shared/research-schema";
import type { FindBlock } from "../../shared/research-view";

/** 이 시간 넘게 「찾는 중」이면 멈춘 것으로 보인다. */
export const FIND_STALE_MS = 15 * 60_000;
/** 미뤘다가 찾은 자료를 목록에서 알리는 기간. */
export const FIND_NOTE_MS = 7 * 24 * 60 * 60_000;
/** 이 시간 넘게 고치는 중이면 「자료를 찾았어요」로 돌아간다(T-K5). */
export const REVISE_STALE_MS = 30 * 60_000;

async function findOn(db: D1Database): Promise<boolean> {
  return (await researchEnabled(db)) && (await showUnconfirmed(db));
}

function strings(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 지금 답이 10단계인가. */
export async function isLevelTen(db: D1Database, questionId: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS x FROM ask_answer WHERE question_id = ?1 AND level >= 10")
    .bind(questionId)
    .first<{ x: number }>();
  return row !== null;
}

/** 미뤘다가 찾은 지 7일 안인 질문의 목록 알림 글. 고쳤으면 그 말, 고칠 것이 없었으면 없다. */
export async function laterFound(db: D1Database, now: number): Promise<Map<number, string>> {
  if (!(await findOn(db))) return new Map();
  const { results } = await db
    .prepare(
      `SELECT f.question_id, r.status AS revise, r.code AS revise_code FROM ask_find f
       JOIN ask_question q ON q.id = f.question_id
       LEFT JOIN ask_revise r ON r.find_id = f.id
       WHERE f.status = 'found' AND f.code = 'later' AND f.updated_at > ?1
         AND q.deleted_at IS NULL AND q.red_lock = 0 AND q.red_flag = 0
         AND NOT EXISTS (SELECT 1 FROM ask_answer a WHERE a.question_id = q.id AND a.level >= 10)`,
    )
    .bind(new Date(now - FIND_NOTE_MS).toISOString())
    .all<{ question_id: number; revise: string | null; revise_code: string | null }>();
  const closed = await crisisClosedAmong(
    db,
    results.map((r) => r.question_id),
  );
  const shown = results.filter((r) => !closed.has(r.question_id));
  return new Map(
    shown
      .filter((r) => r.revise !== "kept" || r.revise_code === "closed")
      .map((r) => [r.question_id, r.revise === "done" ? REVISE_COPY.note : FIND_COPY.found]),
  );
}

/**
 * 가장 새 찾기 한 건. 꺼짐·행 없음·잠금·위기·닫힘이면 null.
 * `hidden` = 가족 요청 구역(research.found)에 이미 보이는 주소.
 */
export async function findBlock(
  db: D1Database,
  q: { id: number; red_lock: number; red_flag: number },
  hidden: ReadonlySet<string>,
  now: number,
): Promise<FindBlock | null> {
  if (q.red_lock === 1 || q.red_flag === 1 || !(await findOn(db))) return null;
  // 모델이 10단계로 올린 답과 부모 위기(지금 답·턴)는 위급 잠금처럼 자료를 보이지 않는다
  if ((await isLevelTen(db, q.id)) || (await crisisClosed(db, q.id))) return null;
  const row = await db
    .prepare(
      `SELECT id, status, missing, places, updated_at FROM ask_find
       WHERE question_id = ?1 ORDER BY id DESC LIMIT 1`,
    )
    .bind(q.id)
    .first<{
      id: number;
      status: FindStatus | "closed";
      missing: string;
      places: string;
      updated_at: string;
    }>();
  if (!row || row.status === "closed") return null;
  const { results } = await db
    .prepare(
      `SELECT l.kind, l.url, l.title, l.org, e.status AS state FROM ask_find_link l
       LEFT JOIN evidence_found e ON e.id = l.evidence_id
       WHERE l.find_id = ?1 ORDER BY l.seq`,
    )
    .bind(row.id)
    .all<{ kind: string; url: string; title: string; org: string; state: string | null }>();
  const kept = results.filter((l) => l.state !== "discarded");
  let status: FindBlock["status"] = row.status;
  if (status === "searching" && now - Date.parse(row.updated_at) > FIND_STALE_MS) status = "failed";
  if (status === "found" && kept.length === 0) status = "none";
  const revise = await db
    .prepare(
      `SELECT r.status, r.code, r.version, r.updated_at,
         (SELECT a.created_at FROM ask_answer a WHERE a.question_id = r.question_id) AS answered_at,
         (SELECT COALESCE(MAX(h.version), 0) + 1 FROM ask_answer_history h WHERE h.question_id = r.question_id) AS current
       FROM ask_revise r WHERE r.find_id = ?1`,
    )
    .bind(row.id)
    .first<{
      status: string;
      code: string | null;
      version: number | null;
      updated_at: string;
      answered_at: string | null;
      current: number;
    }>();
  if (revise && status === "found") {
    const pending = revise.status === "waiting" || revise.status === "working";
    // 첫 답이 나오기 전에 만들어진 행은 첫 답이 게시된 때부터 센다
    // 정식 DB 를 못 읽어 쉬는 건은 다시 집을 때마다 시각이 새로 적힌다: 쉬는 동안은 「고치는 중」으로 묶어 두지 않는다
    const resting = revise.status === "waiting" && revise.code === "knowledge";
    if (pending && !resting && revise.answered_at !== null) {
      const since = Math.max(Date.parse(revise.updated_at), Date.parse(revise.answered_at));
      if (now - since <= REVISE_STALE_MS) status = "revising";
    }
    if (revise.status === "kept" && revise.code !== "closed") status = "none";
  }
  const revised =
    revise?.status === "done" && revise.version !== null && revise.current >= revise.version;
  const links = kept
    .filter((l) => !hidden.has(l.url))
    .map((l) => ({
      url: l.url,
      title: l.title,
      org: l.org,
      host: hostOf(l.url),
      tag:
        l.kind === "seen"
          ? FIND_COPY.seen
          : foundTag(l.state === "confirmed" ? "confirmed" : "unconfirmed"),
    }));
  // 이 찾기 뒤에 카드가 새로 만들어졌으면 빈칸 줄은 지난 말이다
  const renewed = await db
    .prepare(
      `SELECT 1 AS x FROM ask_answer a WHERE a.question_id = ?1 AND a.created_at > ?2
         AND EXISTS (SELECT 1 FROM ask_answer_history h WHERE h.question_id = ?1)`,
    )
    .bind(q.id, row.updated_at)
    .first<{ x: number }>();
  const missing = strings(row.missing);
  const places = strings(row.places);
  return {
    status,
    line: FIND_COPY[status],
    missing:
      missing.length > 0 && !renewed && !revised ? FIND_COPY.missing + missing.join(", ") : null,
    links,
    places:
      status === "none" && links.length === 0 && places.length > 0
        ? FIND_COPY.places + places.slice(0, 5).join(", ")
        : null,
    ask: status === "none" ? FIND_COPY.ask : null,
    updatedAt: row.updated_at,
  };
}
