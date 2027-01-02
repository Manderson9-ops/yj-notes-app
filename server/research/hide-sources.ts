// 답의 출처(T-K6)의 찾은 자료는 응답을 만들 때 다시 본다(revisions.ts 와 같은 규칙): 확인 여부는 지금 값이고,
// 버린 자료는 링크·발췌를 숨긴다. 「확인 전 자료 숨기기」(research_show_unconfirmed)를 켜면 확인 전 자료는 주소·제목·
// 발췌를 뺀 링크 모양만 남긴다(항목째 빼면 화면이 근거 줄의 요약을 보인다).
// 링크만 저장된 자료는 조사 기록(evidence_found)에 글이 있으면 인용을 되살린다. 글을 저장하지 않는 「다」는 링크 그대로다.
// 되살린 인용은 붙는 꼬리표와 맞아야 한다: 확인한 자료는 관리자가 읽은 행의 것, 아니면 그 답을 고칠 때 쓴 것이다.
// 저장한 답에 확인 표시가 없던 자료는 그 주소의 행을 모두 확인해야 「확인」이고, 버린 행이 있으면 내용도 되살리지 않는다.
// 정식 DB(sealed) 항목은 건드리지 않는다(같은 주소를 버려도 근거는 남는다).
import { discardedAmong } from "./discarded";
import { REVISE_COPY } from "./labels";
import { hostOf } from "./sanitize";
import { showUnconfirmed } from "./settings";
import type { Answer, AnswerSource } from "../../shared/ask-schema";
import { hasJudgmentWordShown } from "../../shared/research-clean";
import { hostClass, linkOnly } from "../../shared/research-hosts";
import { clipQuote, licenseOf, quoteLangOf } from "../../shared/source-quote";

/** 등급 표시(T-K3)가 운영에 올라간 때. 글마다 등급을 정하는 호스트의 이보다 옛 행은 등급을 모르므로 「다」로 본다. */
const GRADED_SINCE = "2026-12-26T00:00:00.000Z";

interface FoundRow {
  url: string;
  status: string;
  quotes: string;
  summary: string | null;
  fetched_at: string;
  held: number;
  /** 이 질문의 조사가 행을 만들며 인용을 저장했는가(그 뒤 인용은 덮지 않는다). */
  mine: number;
}

function quotesOf(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((q): q is string => typeof q === "string") : [];
  } catch {
    return [];
  }
}

const live = <T extends Pick<FoundRow, "status">>(rows: readonly T[]): T[] =>
  rows.filter((r) => r.status !== "discarded");

/**
 * 한 주소의 모든 행(id 순)으로 본 지금 상태. 버린 행이 있으면 「모두 확인」이 아니다.
 * `noExcerpt` 면 저장해 둔 발췌도 보이지 않는다(버리지 않은 행으로 본다).
 */
export function urlState(
  url: string,
  rows: readonly Pick<FoundRow, "status" | "quotes" | "fetched_at">[] = [],
) {
  const confirmed = rows.filter((r) => r.status === "confirmed").length;
  const latest = live(rows).reduce<(typeof rows)[number] | undefined>(
    (a, r) => (a && a.fetched_at > r.fetched_at ? a : r),
    undefined,
  );
  return {
    anyConfirmed: confirmed > 0,
    allConfirmed: confirmed > 0 && confirmed === rows.length,
    noExcerpt: linkOnly(url) || (latest !== undefined && quotesOf(latest.quotes).length === 0),
  };
}

/** 지금 「확인」인가. `stored` 는 답에 저장한 상태: 확인으로 저장한 자료는 확인한 행이 하나라도 있으면 유지한다. */
export const confirmedNow = (
  stored: AnswerSource["status"] | undefined,
  state: ReturnType<typeof urlState>,
) => (stored === "confirmed" ? state.anyConfirmed : state.allConfirmed);

/** 링크만인 출처에 인용을 붙인다. 확실하지 않으면 받은 그대로(링크) 돌려준다. */
function withContent(
  s: AnswerSource,
  rows: readonly FoundRow[] | undefined,
  revised: string | undefined,
): AnswerSource {
  if (s.mode !== "link" || !s.url || !rows || linkOnly(s.url)) return s;
  const kept = live(rows);
  // 확인 표시가 없던 답은 버린 행의 글로 쓴 것일 수 있다: 버린 행이 있으면 되살리지 않는다
  if (s.status !== "confirmed" && kept.length < rows.length) return s;
  const host = hostOf(s.url);
  const cls = hostClass(host);
  const doubtful = (r: FoundRow) =>
    r.held === 1 ||
    quotesOf(r.quotes).length === 0 ||
    (cls === "page" && r.fetched_at < GRADED_SINCE);
  if (kept.some(doubtful)) return s;
  // 「나」는 요약을 저장하지 않는다: 호스트가 「가」이거나 요약이 모두 있을 때만 요약까지 보인다
  const full = cls === "가" || kept.every((r) => r.summary !== null);
  // 답에는 어느 행의 자료인지가 없다: 그 상태의 행이 하나일 때만 인용이 확실하다
  const [row, ...others] = kept.filter((r) => r.status === s.status);
  const own = row && others.length === 0 ? quotesOf(row.quotes) : [];
  // (주소, 빈칸 종류)마다 한 행이라 확인 전 행의 인용은 다른 질문이 먼저 저장한 것일 수 있다
  const ownUsable = s.status === "confirmed" || (full && row?.mine === 1);
  const usable = ownUsable ? own : revised ? [revised] : [];
  const quote = clipQuote(usable.find((q) => !hasJudgmentWordShown(q)) ?? "");
  if (quote === "") return s;
  const license = full ? licenseOf(host) : undefined;
  return {
    ref: s.ref,
    mode: full ? "full" : "excerpt",
    status: s.status,
    org: s.org,
    url: s.url,
    quote,
    quoteLang: quoteLangOf(quote),
    ...(s.checkedAt ? { checkedAt: s.checkedAt } : {}),
    ...(license ? { license } : {}),
  };
}

/** 이 질문의 답을 고칠 때 쓴 발췌(「나」만 있다). 같은 주소면 나중 것. */
async function revisedQuotes(db: D1Database, questionId: number): Promise<Map<string, string>> {
  const { results } = await db
    .prepare(
      `SELECT json_extract(j.value, '$.url') AS url, json_extract(j.value, '$.quote') AS quote
       FROM ask_revise r, json_each(r.sources) j
       WHERE r.question_id = ?1 AND r.status = 'done' AND j.type = 'object' ORDER BY r.id`,
    )
    .bind(questionId)
    .all<{ url: unknown; quote: unknown }>();
  return new Map(
    results.flatMap((r) =>
      typeof r.url === "string" && typeof r.quote === "string" ? [[r.url, r.quote]] : [],
    ),
  );
}

export async function hideDiscardedSources(
  db: D1Database,
  questionId: number,
  answers: readonly Answer[],
): Promise<(answer: Answer) => Answer> {
  const found = answers.flatMap((a) => (a.sources ?? []).filter((s) => s.status !== "sealed"));
  if (found.length === 0) return (answer) => answer;
  const urls = found.flatMap((s) => (s.url ? [s.url] : []));
  const hide = !(await showUnconfirmed(db));
  const removed = await discardedAmong(db, urls);
  const { results } = await db
    .prepare(
      `SELECT url, status, quotes, summary, fetched_at,
         EXISTS (SELECT 1 FROM evidence_hold h WHERE h.evidence_id = evidence_found.id AND h.code = 'conflict') AS held,
         EXISTS (SELECT 1 FROM ask_find f JOIN ask_find_link l ON l.find_id = f.id
           WHERE f.question_id = ?2 AND l.evidence_id = evidence_found.id AND f.updated_at = evidence_found.created_at) AS mine
       FROM evidence_found
       WHERE url IN (SELECT value FROM json_each(?1)) ORDER BY id`,
    )
    .bind(JSON.stringify(urls), questionId)
    .all<FoundRow>();
  const revised = await revisedQuotes(db, questionId);
  const rows = new Map<string, FoundRow[]>();
  for (const r of results) rows.set(r.url, [...(rows.get(r.url) ?? []), r]);
  const recheck = (s: AnswerSource): AnswerSource => {
    if (!s.url) return s;
    if (confirmedNow(s.status, urlState(s.url, rows.get(s.url))))
      return { ...s, status: "confirmed" };
    if (s.status === "unconfirmed") return s;
    // 확인이 거둬진 자료는 확인 전 규칙(링크만)으로
    return { ref: s.ref, mode: "link", status: "unconfirmed", org: s.org, url: s.url };
  };
  const now = (s: AnswerSource): AnswerSource => {
    if (s.status === "sealed") return s;
    if (s.url && removed.has(s.url))
      return { ref: s.ref, mode: "link", status: s.status, org: REVISE_COPY.removed };
    const next = recheck(s);
    if (hide && next.status === "unconfirmed")
      return { ref: next.ref, mode: "link", status: next.status, org: next.org };
    // 등급이 「다」로 바뀐 자료: 답에 저장해 둔 옛 발췌를 빼고 링크만 남긴다
    const excerpted = next.mode === "full" || next.mode === "excerpt";
    if (excerpted && next.url && urlState(next.url, rows.get(next.url)).noExcerpt)
      return { ref: next.ref, mode: "link", status: next.status, org: next.org, url: next.url };
    return withContent(next, rows.get(next.url ?? ""), revised.get(next.url ?? ""));
  };
  return (answer) => (answer.sources ? { ...answer, sources: answer.sources.map(now) } : answer);
}
