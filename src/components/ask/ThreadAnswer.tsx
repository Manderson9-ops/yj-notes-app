// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 본문 글꼴(.ask-bodyfont)로 그린다.
import type { ReactNode } from "react";
import { COPY } from "../../lib/ask/copy";
import { answerHeadLine, answerName, changeLine } from "../../lib/ask/format";
import type { ThreadCard } from "../../lib/ask/thread";
import {
  AnswerCard,
  AvoidList,
  LowQualityNote,
  SECTION_TITLES,
  TryNowList,
  UpIfList,
} from "./AnswerCard";
import { CallLine } from "./CrisisCard";
import { LevelBadge } from "./LevelBadge";

/**
 * 대화 속 답 카드의 첫 화면판: 「n번째 답 · 시각」 → (새 답이면) 바뀐 점 → 단계 배지 → 참고용 안내 → 이유 →
 * 지금 해 볼 것 → 피할 것 → 올라가는 신호. 나머지 항목은 「자세히 보기」(전체 카드 시트)에 그대로 있다.
 * 위급(urgent)이면 줄이지 않고 전체를 펼친다. 행동 질문이 아닌 답은 요약과 안내만 보이고 비교·자세히 버튼이 없다.
 */
export function ThreadAnswer({
  card,
  prev,
  redo,
  newer,
  urgent,
  onDetail,
  onCompare,
  crisisAction,
}: {
  card: ThreadCard;
  prev: ThreadCard | null;
  redo: boolean;
  newer: boolean;
  urgent: boolean;
  onDetail: () => void;
  onCompare: () => void;
  /** 위기 안내 답의 「양육 질문으로 답 받기」(받을 수 있을 때만). */
  crisisAction?: ReactNode;
}) {
  const { answer } = card;
  const name = answerName(card.no);
  const behavior = answer.kind === "behavior";
  // 앞 답이 위기 안내면 바뀐 점·비교를 하지 않는다
  const comparable = behavior && prev?.answer.kind === "behavior" ? prev : null;
  const head = (
    <div className="ask-ans-head">
      <p className="meta">{answerHeadLine(card.no, card.createdAt)}</p>
      {comparable && <p className="ask-change">{changeLine(comparable, card)}</p>}
      {card.revision && (
        <div data-testid="ask-revised">
          {card.revision.lines.map((line) => (
            <p key={line} className="ask-change">
              {line}
            </p>
          ))}
          {card.revision.changed.length > 0 && (
            <ul className="ask-list">
              {card.revision.changed.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {redo && (
        <p className="meta" data-testid="ask-card-redo-top">
          {COPY.cardRedoTop}
        </p>
      )}
      {!card.current && (
        <p className="meta ask-oldnote">{newer ? COPY.oldCardNote : COPY.oldCardOnly}</p>
      )}
    </div>
  );
  const compare = comparable ? (
    <button
      type="button"
      className="btn ask-bodyfont"
      data-fb="ask-detail.compare"
      onClick={onCompare}
    >
      {COPY.compareBtn}
    </button>
  ) : null;
  if (answer.kind === "crisis") {
    // 안내 카드는 대화 맨 위에 있다: 머리줄과 단추만(T-K1)
    return (
      <article className="ask-ans" aria-label={name} data-kind="crisis" data-fb="common.answer">
        {head}
        {crisisAction}
      </article>
    );
  }
  if (urgent || !behavior) {
    return (
      <AnswerCard
        level={card.level}
        answer={answer}
        sources={card.revision?.sources}
        reviewScore={card.reviewScore}
        label={name}
        actionFirst={urgent}
        lead={
          <>
            {head}
            {compare}
          </>
        }
      />
    );
  }
  return (
    <article className="ask-ans" aria-label={name} data-fb="common.answer">
      {head}
      <LevelBadge level={card.level} />
      <LowQualityNote reviewScore={card.reviewScore} />
      <p className="ask-reason">{answer.levelReason}</p>
      <section className="ask-act" data-sec="now">
        <h3>{SECTION_TITLES.tryNow}</h3>
        <TryNowList answer={answer} sources={card.revision?.sources} />
      </section>
      <section className="ask-act" data-sec="avoid">
        <h3>{SECTION_TITLES.avoid}</h3>
        <AvoidList answer={answer} />
      </section>
      <section className="ask-act" data-sec="up">
        <h3>{SECTION_TITLES.upIf}</h3>
        <UpIfList answer={answer} />
      </section>
      <CallLine />
      <div className="ask-ans-actions">
        {compare}
        <button
          type="button"
          className="btn ask-bodyfont"
          data-fb="ask-detail.detail"
          onClick={onDetail}
        >
          {COPY.detailBtn}
        </button>
      </div>
    </article>
  );
}
