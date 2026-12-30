// 답의 출처(T-K6)의 찾은 자료는 응답을 만들 때 다시 본다(revisions.ts 와 같은 규칙): 확인 여부는 지금 값이고,
// 버린 자료는 링크·발췌를 숨긴다. 「확인 전 자료 숨기기」(research_show_unconfirmed)를 켜면 확인 전 자료는 주소·제목·
// 발췌를 뺀 링크 모양만 남긴다(항목째 빼면 화면이 근거 줄의 요약을 보인다).
// 링크만 저장된 자료는 조사 기록(evidence_found)에 글이 있으면 인용을 되살린다. 글을 저장하지 않는 「다」는 링크 그대로다.
// 정식 DB(sealed) 항목은 건드리지 않는다(같은 주소를 버려도 근거는 남는다).
import { discardedAmong } from "./discarded";
import { REVISE_COPY } from "./labels";
import { hostOf } from "./sanitize";
import { showUnconfirmed } from "./settings";
import { hasForbiddenWord } from "../../shared/ask-forbidden";
import type { Answer, AnswerSource } from "../../shared/ask-schema";
import { hostClass, linkOnly } from "../../shared/research-hosts";
import { clipQuote, licenseOf, quoteLangOf } from "../../shared/source-quote";

interface FoundRow {
  url: string;
  status: string;
  quotes: string;
  summary: string | null;
}

function quotesOf(json: string): string[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((q): q is string => typeof q === "string") : [];
  } catch {
    return [];
  }
}

/** 링크만인 출처에 조사 기록의 인용을 붙인다. 확실하지 않으면 받은 그대로(링크) 돌려준다. */
function withContent(s: AnswerSource, rows: readonly FoundRow[] | undefined): AnswerSource {
  if (s.mode !== "link" || !s.url || !rows || linkOnly(s.url)) return s;
  const quotes = rows.map((r) => quotesOf(r.quotes));
  if (quotes.some((q) => q.length === 0)) return s;
  const quote = clipQuote(quotes.flat().find((q) => !hasForbiddenWord(q)) ?? "");
  if (quote === "") return s;
  // 「나」는 요약을 저장하지 않는다: 호스트가 「가」이거나 요약이 모두 있을 때만 요약까지 보인다
  const host = hostOf(s.url);
  const full = hostClass(host) === "가" || rows.every((r) => r.summary !== null);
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

export async function hideDiscardedSources(
  db: D1Database,
  answers: readonly Answer[],
): Promise<(answer: Answer) => Answer> {
  const found = answers.flatMap((a) => (a.sources ?? []).filter((s) => s.status !== "sealed"));
  if (found.length === 0) return (answer) => answer;
  const urls = found.flatMap((s) => (s.url ? [s.url] : []));
  const hide = !(await showUnconfirmed(db));
  const removed = await discardedAmong(db, urls);
  const { results } = await db
    .prepare(
      `SELECT url, status, quotes, summary FROM evidence_found
       WHERE status != 'discarded' AND url IN (SELECT value FROM json_each(?1)) ORDER BY id`,
    )
    .bind(JSON.stringify(urls))
    .all<FoundRow>();
  const rows = new Map<string, FoundRow[]>();
  for (const r of results) rows.set(r.url, [...(rows.get(r.url) ?? []), r]);
  const confirmed = new Set(results.filter((r) => r.status === "confirmed").map((r) => r.url));
  const recheck = (s: AnswerSource): AnswerSource => {
    if (!s.url) return s;
    if (confirmed.has(s.url)) return { ...s, status: "confirmed" };
    if (s.status === "unconfirmed") return s;
    // 확인이 거둬진 자료는 확인 전 규칙(링크만)으로
    return { ref: s.ref, mode: "link", status: "unconfirmed", org: s.org, url: s.url };
  };
  const now = (s: AnswerSource): AnswerSource => {
    if (s.status === "sealed") return s;
    if (s.url && removed.has(s.url))
      return { ref: s.ref, mode: "link", status: s.status, org: REVISE_COPY.removed };
    const next = recheck(s);
    return hide && next.status === "unconfirmed"
      ? { ref: next.ref, mode: "link", status: next.status, org: next.org }
      : withContent(next, next.url ? rows.get(next.url) : undefined);
  };
  return (answer) => (answer.sources ? { ...answer, sources: answer.sources.map(now) } : answer);
}
