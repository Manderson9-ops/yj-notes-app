// 답의 출처(T-K6)의 찾은 자료는 응답을 만들 때 다시 본다(revisions.ts 와 같은 규칙): 확인 여부는 지금 값이고,
// 버린 자료는 링크·발췌를 숨긴다. 「확인 전 자료 숨기기」(research_show_unconfirmed)를 켜면 확인 전 자료는 주소·제목·
// 발췌를 뺀 링크 모양만 남긴다(항목째 빼면 화면이 근거 줄의 요약을 보인다).
// 정식 DB(sealed) 항목은 건드리지 않는다(같은 주소를 버려도 근거는 남는다).
import { discardedAmong } from "./discarded";
import { REVISE_COPY } from "./labels";
import { showUnconfirmed } from "./settings";
import type { Answer, AnswerSource } from "../../shared/ask-schema";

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
      `SELECT DISTINCT url FROM evidence_found
       WHERE status = 'confirmed' AND url IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(urls))
    .all<{ url: string }>();
  const confirmed = new Set(results.map((r) => r.url));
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
      : next;
  };
  return (answer) => (answer.sources ? { ...answer, sources: answer.sources.map(now) } : answer);
}
