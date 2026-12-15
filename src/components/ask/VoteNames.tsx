// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import type { AskVoteItem } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";

/** 「가족 의견: 엄마 👍 (내 표) · 할머니 👎」: 이모지는 보조고 글로도 읽힌다. 표 시트와 대화 끝 한 줄이 같이 쓴다. */
export function VoteNames({ votes, me }: { votes: readonly AskVoteItem[]; me: string }) {
  return (
    <>
      <span>{COPY.voteLine}</span>{" "}
      {votes.map((v, i) => (
        <span key={v.by}>
          {i > 0 ? " · " : ""}
          {v.by} <span aria-hidden="true">{v.helpful ? "👍" : "👎"}</span>
          <span className="sr-only">{v.helpful ? COPY.voteUp : COPY.voteDown}</span>
          {v.by === me ? <span className="ask-mine"> ({COPY.voteMine})</span> : null}
        </span>
      ))}
    </>
  );
}
