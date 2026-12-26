// 답의 출처(T-K6)에도 「버리기」 규칙을 똑같이 적용한다: 링크·발췌를 숨긴다(revisions.ts 와 같은 규칙).
import { discardedAmong } from "./discarded";
import { REVISE_COPY } from "./labels";
import type { Answer } from "../../shared/ask-schema";

export async function hideDiscardedSources(
  db: D1Database,
  answers: readonly Answer[],
): Promise<(answer: Answer) => Answer> {
  const removed = await discardedAmong(
    db,
    answers.flatMap((a) => (a.sources ?? []).flatMap((s) => (s.url ? [s.url] : []))),
  );
  return (answer) => {
    if (removed.size === 0 || !answer.sources) return answer;
    return {
      ...answer,
      sources: answer.sources.map((s) =>
        s.url && removed.has(s.url)
          ? { ref: s.ref, mode: "link", status: s.status, org: REVISE_COPY.removed }
          : s,
      ),
    };
  };
}
