// 답의 출처(T-K6)의 찾은 자료는 응답을 만들 때 다시 본다(revisions.ts 와 같은 규칙): 확인 여부는 지금 값이고,
// 버린 자료는 링크·발췌를 숨긴다. 정식 DB(sealed) 항목은 건드리지 않는다(같은 주소를 버려도 근거는 남는다).
import { discardedAmong } from "./discarded";
import { REVISE_COPY } from "./labels";
import type { Answer, AnswerSource } from "../../shared/ask-schema";

export async function hideDiscardedSources(
  db: D1Database,
  answers: readonly Answer[],
): Promise<(answer: Answer) => Answer> {
  const urls = answers.flatMap((a) =>
    (a.sources ?? []).flatMap((s) => (s.status !== "sealed" && s.url ? [s.url] : [])),
  );
  if (urls.length === 0) return (answer) => answer;
  const removed = await discardedAmong(db, urls);
  const { results } = await db
    .prepare(
      `SELECT DISTINCT url FROM evidence_found
       WHERE status = 'confirmed' AND url IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(urls))
    .all<{ url: string }>();
  const confirmed = new Set(results.map((r) => r.url));
  const now = (s: AnswerSource): AnswerSource => {
    if (s.status === "sealed" || !s.url) return s;
    if (removed.has(s.url))
      return { ref: s.ref, mode: "link", status: s.status, org: REVISE_COPY.removed };
    if (confirmed.has(s.url)) return { ...s, status: "confirmed" };
    if (s.status === "unconfirmed") return s;
    // 확인이 거둬진 자료는 확인 전 규칙(링크만)으로
    return { ref: s.ref, mode: "link", status: "unconfirmed", org: s.org, url: s.url };
  };
  return (answer) => (answer.sources ? { ...answer, sources: answer.sources.map(now) } : answer);
}
