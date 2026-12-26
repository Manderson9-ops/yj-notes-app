// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import type { ReactNode } from "react";
import { GENERAL_BASIS, type Answer } from "../../../shared/ask-schema";
import type { Revision } from "../../../shared/research-view";
import { CallLine, CrisisCard } from "./CrisisCard";
import { LevelBadge } from "./LevelBadge";

/**
 * 답변 카드(S30·S91). 순서: 단계 배지 → 이유 → 요약 → 기록에서 본 것 → 근거 → 지금 해 볼 것(할 말 예시 강조)
 * → 피할 것 → 관찰 방법 → 올라가는/내려가는 신호 → 질문자 한 줄 → 한계. 판정 문구 없음(P1).
 * 본문 글은 서버가 검증한 답변 JSON 이다. 화면 고정 문구는 모두 짧게 나눠 둔다(G7).
 */
/** 품질 검사 기준(워커 목표 점수와 같다). 이보다 낮게 게시된 답에는 참고용 안내를 붙인다. */
export const ASK_QUALITY_TARGET = 9.5;

/** 답의 세 구획 제목(전체 카드와 대화 속 첫 화면 카드가 같이 쓴다). */
export const SECTION_TITLES = {
  tryNow: "지금 해 볼 것",
  avoid: "피할 것",
  upIf: "단계가 올라가는 신호",
} as const;

/** 찾은 자료로 고친 답의 출처(T-K5). */
export type CardSources = Revision["sources"];

/** 「지금 해 볼 것」 목록(할 말 예시 강조). 찾은 자료에 기댄 할 일에는 꼬리표·열기·발췌가 붙는다. */
export function TryNowList({
  answer,
  sources = [],
}: {
  answer: Answer;
  sources?: CardSources | undefined;
}) {
  return (
    <ol className="ask-list ask-steps-list">
      {answer.tryNow.map((t, i) => {
        const source = sources.find((s) => s.ref === t.basis);
        return (
          <li key={String(i)}>
            {t.action}
            {t.basis === GENERAL_BASIS ? (
              <span className="meta ask-general" data-testid="ask-general">
                {" "}
                일반 권고
              </span>
            ) : null}
            {source ? (
              <span className="meta" data-testid="ask-source">
                {" "}
                {source.tag}
                {source.url ? (
                  <>
                    {" · "}
                    <a
                      href={source.url}
                      className="ask-open"
                      target="_blank"
                      rel="noopener noreferrer"
                      data-fb="ask-detail.revise.open"
                    >
                      열기
                    </a>
                  </>
                ) : null}
              </span>
            ) : null}
            {source?.quote ? <blockquote className="ask-quote">{source.quote}</blockquote> : null}
            {t.say ? <q className="ask-say">{t.say}</q> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** 「피할 것」 목록. */
export function AvoidList({ answer }: { answer: Answer }) {
  return (
    <ul className="ask-list">
      {answer.avoid.map((a, i) => (
        <li key={String(i)}>{a}</li>
      ))}
    </ul>
  );
}

/** 「단계가 올라가는 신호」 목록. */
export function UpIfList({ answer }: { answer: Answer }) {
  return (
    <ul className="ask-list">
      {answer.upIf.map((u, i) => (
        <li key={String(i)}>{u}</li>
      ))}
    </ul>
  );
}

/** 품질 검사 기준보다 낮게 게시된 답에 붙이는 안내. */
export function LowQualityNote({ reviewScore }: { reviewScore?: number | null | undefined }) {
  return typeof reviewScore === "number" && reviewScore < ASK_QUALITY_TARGET ? (
    <p className="meta ask-lowq" data-testid="ask-lowq">
      품질 검사 기준보다 낮아 참고용이에요
    </p>
  ) : null;
}

export function AnswerCard({
  level,
  answer,
  reviewScore,
  label = "답변",
  lead,
  actionFirst = false,
  sources = [],
}: {
  level: number;
  answer: Answer;
  reviewScore?: number | null | undefined;
  /** 카드(article)의 이름. 대화 줄기에서는 「n번째 답」. */
  label?: string;
  /** 카드 맨 위에 붙일 줄(대화 줄기의 머리줄·바뀐 점). */
  lead?: ReactNode;
  /** 위급: 배지·이유 다음에 행동 세 구획을 먼저 두고 나머지는 뒤에 둔다(항목은 모두 남는다). */
  actionFirst?: boolean;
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
  const observe = answer.observe;
  const summary = (
    <>
      <h3>상황 요약</h3>
      <p>{answer.summary}</p>
    </>
  );
  const records = (
    <>
      {answer.fromRecords.length > 0 && (
        <>
          <h3>기록에서 본 것</h3>
          <ul className="ask-list">
            {answer.fromRecords.map((r, i) => (
              <li key={`${r.date}-${String(i)}`}>
                <span className="meta">
                  {r.date} · {r.source}
                </span>
                <br />
                {r.what}
                <br />
                <span className="meta ask-link">{r.link}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
  const evid = (
    <>
      <h3>근거</h3>
      <ul className="ask-list">
        {answer.evidence.map((e, i) => (
          <li key={`${e.ref}-${String(i)}`}>
            {e.point}
            <br />
            <span className="meta">
              {sources.find((s) => s.ref === e.ref)?.tag ?? e.ref}
              {e.grade ? ` · 등급 ${e.grade}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
  const tryNow = (
    <>
      <h3>{SECTION_TITLES.tryNow}</h3>
      <TryNowList answer={answer} sources={sources} />
    </>
  );
  const avoid = (
    <>
      <h3>{SECTION_TITLES.avoid}</h3>
      <AvoidList answer={answer} />
    </>
  );
  const obs = (
    <>
      {observe ? (
        <>
          <h3>관찰 방법</h3>
          <dl className="kv">
            <dt>무엇을</dt>
            <dd>{observe.what}</dd>
            <dt>얼마나</dt>
            <dd>{observe.howLong}</dd>
            <dt>어떻게</dt>
            <dd>{observe.how}</dd>
          </dl>
        </>
      ) : null}
    </>
  );
  const up = (
    <>
      <h3>{SECTION_TITLES.upIf}</h3>
      <UpIfList answer={answer} />
    </>
  );
  const rest = (
    <>
      <h3>단계가 내려가는 신호</h3>
      <ul className="ask-list">
        {answer.downIf.map((d, i) => (
          <li key={String(i)}>{d}</li>
        ))}
      </ul>

      {answer.forAsker ? (
        <>
          <h3>질문하신 분께</h3>
          <p>{answer.forAsker}</p>
        </>
      ) : null}

      {answer.limits ? (
        <>
          <h3>한계</h3>
          <p className="meta">{answer.limits}</p>
        </>
      ) : null}
    </>
  );
  return (
    <article className="card ask-answer" aria-label={label} data-fb="common.answer">
      {lead}
      <LevelBadge level={level} />
      <LowQualityNote reviewScore={reviewScore} />
      <p className="ask-reason">{answer.levelReason}</p>

      {actionFirst ? (
        <>
          {tryNow}
          {avoid}
          {up}
          {summary}
          {records}
          {evid}
          {obs}
          {rest}
        </>
      ) : (
        <>
          {summary}
          {records}
          {evid}
          {tryNow}
          {avoid}
          {obs}
          {up}
          {rest}
        </>
      )}
      <CallLine />
    </article>
  );
}
