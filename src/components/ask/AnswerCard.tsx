// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import type { ReactNode } from "react";
import type { Answer } from "../../../shared/ask-schema";
import { AnswerBody, type CardSources } from "./AnswerBody";
import { CallLine, CrisisCard } from "./CrisisCard";

/**
 * 답변 카드(S30·S91). 행동 질문 답의 순서는 AnswerBody 가 정한다. 판정 문구 없음(P1).
 * 본문 글은 서버가 검증한 답변 JSON 이다. 화면 고정 문구는 모두 짧게 나눠 둔다(G7).
 */
export { TryNowList, type CardSources } from "./AnswerBody";

export function AnswerCard({
  level,
  answer,
  reviewScore,
  label = "답변",
  lead,
  urgent = false,
  hard = false,
  sources = [],
}: {
  level: number;
  answer: Answer;
  reviewScore?: number | null | undefined;
  /** 카드(article)의 이름. 대화 줄기에서는 「n번째 답」. */
  label?: string;
  /** 카드 맨 위에 붙일 줄(대화 줄기의 머리줄·바뀐 점). */
  lead?: ReactNode;
  /** 위급: 연락 안내를 맨 위에, 행동과 상의할 때를 앞에 둔다(항목은 모두 남는다). */
  urgent?: boolean;
  /** 질문 글에서 부모가 힘들다고 한 경우. */
  hard?: boolean;
  sources?: CardSources | undefined;
}) {
  if (answer.kind === "not_behavior") {
    // 행동 질문이 아닌 글: 단계 배지·기록·근거 없이 요약과 안내 한 줄만 보인다.
    return (
      <article
        className="card ask-answer"
        aria-label={label}
        data-kind="not_behavior"
        data-fb="common.answer"
      >
        {lead}
        <p>{answer.summary}</p>
        <p className="meta ask-guidance" data-testid="ask-guidance">
          {answer.levelReason}
        </p>
        <CallLine />
      </article>
    );
  }
  if (answer.kind === "crisis") {
    // 위기 안내 답(T-K1): 이전 답 시트처럼 맨 위 카드가 없는 곳에서도 연락처가 보이게 안내를 함께 그린다.
    return (
      <article
        className="card ask-answer"
        aria-label={label}
        data-kind="crisis"
        data-fb="common.answer"
      >
        {lead}
        <p>{answer.summary}</p>
        {answer.crisis ? <CrisisCard kinds={answer.crisis} /> : null}
      </article>
    );
  }
  return (
    <article className="card ask-answer" aria-label={label} data-fb="common.answer">
      {lead}
      <AnswerBody
        answer={answer}
        level={level}
        reviewScore={reviewScore}
        hard={hard}
        urgent={urgent}
        sources={sources}
        full
      />
    </article>
  );
}
