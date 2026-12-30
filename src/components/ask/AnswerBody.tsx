// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 행동 질문 답의 본문(T-K6). 대화 속 첫 화면(ThreadAnswer)과 전체 카드(AnswerCard)가 같은 순서로 그린다.
import type { ReactNode } from "react";
import { GENERAL_BASIS, type Answer, type AnswerSource } from "../../../shared/ask-schema";
import { NHS_LICENSE } from "../../../shared/research-hosts";
import { RESEARCH_COPY } from "../../../shared/research-consts";
import type { Revision } from "../../../shared/research-view";
import { evidenceLabel, pointText, unreadPoint } from "../../lib/ask/evidence";
import { CallLine } from "./CrisisCard";
import { LevelBadge } from "./LevelBadge";
import { UnreadNote } from "./UnreadNote";

/** 품질 검사 기준(워커 목표 점수와 같다). 이보다 낮게 게시된 답에는 참고용 안내를 붙인다. */
export const ASK_QUALITY_TARGET = 9.5;
/** 첫 화면에 보이는 줄 수(할 일은 모두 보인다). */
const FIRST_AVOID = 2;
const FIRST_UPIF = 2;
const FIRST_RECORDS = 3;
const NHS_URL = /^https:\/\/([a-z0-9-]+\.)*nhs\.uk(\/|$)/i;

/** 찾은 자료로 고친 답의 출처(T-K5). */
export type CardSources = Revision["sources"];

const STATUS_WORD = {
  sealed: "정식 DB",
  confirmed: RESEARCH_COPY.confirmed,
  unconfirmed: RESEARCH_COPY.unconfirmed,
} as const;

/** 서버가 만든 고친 답 꼬리표(「상태 · 기관」·「관리자가 뺀 자료」)의 앞머리. */
const STATE_TAGS = [RESEARCH_COPY.unconfirmed, RESEARCH_COPY.confirmed, RESEARCH_COPY.removed];

/** 「지금 해 볼 것」에 아직 확인하지 않은 자료 꼬리표가 보이는가(TryNowList 가 그리는 꼬리표와 같은 규칙). */
function unreadInTryNow(answer: Answer, sources: CardSources): boolean {
  return answer.tryNow.some((t) => {
    const revised = sources.find((s) => s.ref === t.basis);
    const own = answer.sources?.find((s) => s.ref === t.basis);
    if (!revised)
      return own?.mode === "excerpt" && own.quote !== undefined && own.status === "unconfirmed";
    return own?.url
      ? own.status === "unconfirmed"
      : revised.tag.startsWith(RESEARCH_COPY.unconfirmed);
  });
}

/** 「근거와 한계」 목록에 아직 확인하지 않은 자료 표시가 보이는가. */
function unreadInEvidence(answer: Answer, sources: CardSources): boolean {
  const own = answer.sources ?? [];
  return (
    own.some((s) => s.status === "unconfirmed" && s.org !== RESEARCH_COPY.removed) ||
    answer.evidence.some((e) => {
      if (own.some((s) => s.ref === e.ref)) return false;
      const tag = sources.find((s) => s.ref === e.ref)?.tag;
      return tag ? tag.startsWith(RESEARCH_COPY.unconfirmed) : unreadPoint(e.point);
    })
  );
}

/** 기록 출처를 묶는 이름과 순서. */
const RECORD_GROUPS = [
  ["어린이집 알림장", ["알림장", "관찰"]],
  ["집 기록", ["가족기록"]],
  ["검진", ["검진"]],
] as const;

function OpenLink({ url, org }: { url: string; org?: string | undefined }) {
  return (
    <a
      href={url}
      className="ask-open"
      target="_blank"
      rel="noopener noreferrer"
      aria-label={org === undefined ? undefined : `${org} 열기`}
      data-fb="ask-detail.source.open"
    >
      열기
    </a>
  );
}

function DotLink({ url, org }: { url: string; org?: string | undefined }) {
  return (
    <>
      {" · "}
      <OpenLink url={url} org={org} />
    </>
  );
}

function Quote({ text, lang }: { text: string; lang?: string | undefined }) {
  return (
    <blockquote className="ask-quote" lang={lang}>
      {text}
    </blockquote>
  );
}

/** 「지금 해 볼 것」 목록: 할 말 예시·까닭, 찾은 자료에 기댄 할 일의 꼬리표, 발췌로만 보일 수 있는 자료의 원문. */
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
        const revised = sources.find((s) => s.ref === t.basis);
        const own = answer.sources?.find((s) => s.ref === t.basis);
        const linked = revised && own?.url ? own : undefined;
        const url = linked?.url ?? revised?.url;
        // NHS 는 옮긴 줄에 기관 이름 대신 이용 조건 글을 보인다
        const orgSlot = linked && NHS_URL.test(linked.url ?? "") ? NHS_LICENSE : linked?.org;
        const excerpt = own?.mode === "excerpt" ? own : undefined;
        const quote = excerpt?.quote ?? (linked ? undefined : revised?.quote);
        return (
          <li key={String(i)}>
            {t.action}
            {t.basis === GENERAL_BASIS ? (
              <span className="meta ask-general" data-testid="ask-general">
                {" "}
                일반 권고
              </span>
            ) : null}
            {revised ? (
              <span className="meta" data-testid="ask-source">
                {" "}
                {linked ? `${STATUS_WORD[linked.status]} · ${String(orgSlot)}` : revised.tag}
                {url ? <DotLink url={url} org={linked?.org} /> : null}
              </span>
            ) : null}
            {t.say ? <q className="ask-say">{t.say}</q> : null}
            {t.why ? <span className="ask-why">까닭: {t.why}</span> : null}
            {quote ? <Quote text={quote} lang={excerpt?.quoteLang} /> : null}
            {excerpt?.quote && !revised ? (
              <span className="meta ask-src-org">
                {excerpt.status === "sealed" ? "" : `${STATUS_WORD[excerpt.status]} · `}
                {excerpt.org}
                {excerpt.url ? <DotLink url={excerpt.url} org={excerpt.org} /> : null}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** 근거 한 줄의 출처. 무엇을 보이는지는 자료의 표시 방식(mode)이 정한다(docs/11 §3-13). */
function SourceView({ source, point }: { source: AnswerSource; point?: string | undefined }) {
  const { mode, org, quote } = source;
  const shows = mode === "full" || mode === "excerpt";
  const quoted = shows && quote !== undefined;
  // 확인한 자료의 날짜는 확인한 날인지 받아온 날인지 알 수 없어 보이지 않는다
  const dated = shows && source.status !== "confirmed" && source.checkedAt !== undefined;
  return (
    <>
      {mode === "brief" || mode === "link" ? (
        <span className="ask-src-org">
          {mode === "link" && source.title ? `${org} · ${source.title}` : org}
        </span>
      ) : null}
      {point !== undefined && (mode === "full" || mode === "brief" || mode === "cite") ? (
        <span className="ask-src-point">{point}</span>
      ) : null}
      {mode === "full" && source.license ? (
        <span className="meta ask-src-license">{source.license}</span>
      ) : null}
      {mode === "cite" ? (
        <span className="meta ask-src-org">{source.title ? `${org} · ${source.title}` : org}</span>
      ) : null}
      {quoted ? (
        <>
          <Quote text={quote} lang={source.quoteLang} />
          <span className="meta ask-src-org">{org}</span>
        </>
      ) : null}
      {org === RESEARCH_COPY.removed ? null : (
        <span className="meta ask-src-status">
          {STATUS_WORD[source.status]}
          {dated
            ? ` · ${source.status === "sealed" ? "확인한 날" : "받아온 날"} ${String(source.checkedAt)}`
            : ""}
        </span>
      )}
      {source.url ? <OpenLink url={source.url} org={org} /> : null}
    </>
  );
}

function Evidence({ answer, sources }: { answer: Answer; sources: CardSources }) {
  const own = answer.sources ?? [];
  const cited = new Set(answer.evidence.map((e) => e.ref));
  return (
    <ul className="ask-list">
      {answer.evidence.map((e, i) => {
        const source = own.find((s) => s.ref === e.ref);
        const tag = sources.find((s) => s.ref === e.ref)?.tag;
        const tagged = STATE_TAGS.some((word) => tag?.startsWith(word));
        return (
          <li key={`${e.ref}-${String(i)}`}>
            {source ? (
              <SourceView source={source} point={pointText(e.point, true)} />
            ) : (
              <>
                <span className="ask-src-point">{pointText(e.point, tagged)}</span>
                <span className="meta ask-src-org">{tag ?? evidenceLabel(e.ref)}</span>
              </>
            )}
            {e.grade ? <span className="meta ask-src-status">근거 등급 {e.grade}</span> : null}
          </li>
        );
      })}
      {own
        .filter((s) => !cited.has(s.ref))
        .map((s) => (
          <li key={s.ref}>
            <SourceView source={s} />
          </li>
        ))}
    </ul>
  );
}

/** 고친 답이 쓴 자료 가운데 글을 보일 수 있고 할 일 아래에는 그 글이 없는 것. */
function foundContent(answer: Answer, sources: CardSources) {
  return sources.flatMap((s) => {
    if (!s.url) return [];
    const own = answer.sources?.find((o) => o.ref === s.ref);
    const point =
      own?.mode === "full" ? answer.evidence.find((e) => e.ref === s.ref)?.point : undefined;
    // 할 일에 쓰인 자료의 발췌는 그 할 일 아래에 있다
    const quote =
      own?.mode === "excerpt" && !answer.tryNow.some((t) => t.basis === s.ref)
        ? own.quote
        : undefined;
    return own && (point ?? quote) !== undefined ? [{ ...s, url: s.url, own, point, quote }] : [];
  });
}

function Records({ answer, full }: { answer: Answer; full: boolean }) {
  const shown = full ? answer.fromRecords : answer.fromRecords.slice(0, FIRST_RECORDS);
  if (shown.length === 0 && !answer.homeAsk) return null;
  return (
    <section data-sec="records">
      <h3>기록에서 본 것</h3>
      {RECORD_GROUPS.map(([name, kinds]) => {
        const rows = shown.filter((r) => (kinds as readonly string[]).includes(r.source));
        if (rows.length === 0) return null;
        return (
          <div key={name}>
            <h4>{name}</h4>
            <ul className="ask-list">
              {rows.map((r, i) => (
                <li key={`${r.date}-${String(i)}`}>
                  <span className="meta">{r.date}</span> · {r.what}
                  {full ? (
                    <>
                      <br />
                      <span className="meta ask-link">{r.link}</span>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {answer.homeAsk ? <p className="ask-homeask">{answer.homeAsk}</p> : null}
    </section>
  );
}

const lines = (items: readonly string[]): ReactNode => (
  <ul className="ask-list">
    {items.map((t, i) => (
      <li key={String(i)}>{t}</li>
    ))}
  </ul>
);

export function AnswerBody({
  answer,
  level,
  reviewScore,
  hard = false,
  urgent = false,
  full = false,
  sources = [],
}: {
  answer: Answer;
  level: number;
  reviewScore?: number | null | undefined;
  /** 질문 글에서 부모가 힘들다고 한 경우: 「질문하신 분께」를 맨 위로. */
  hard?: boolean;
  /** 위급: 연락 안내를 맨 위에 한 번, 행동과 상의할 때를 앞에 둔다. */
  urgent?: boolean;
  full?: boolean;
  sources?: CardSources | undefined;
}) {
  const { oneLine, observe } = answer;
  // 찾은 자료로 더한 줄은 맨 끝에 붙으므로 고친 답은 줄이지 않는다
  const all = full || sources.length > 0;
  const high = urgent || level >= 8;
  const forAskerFirst = hard && !urgent && oneLine !== undefined;
  const forAsker = answer.forAsker ? (
    <section data-sec="asker">
      <h3>질문하신 분께</h3>
      <p>{answer.forAsker}</p>
    </section>
  ) : null;
  const sentence = oneLine ? (
    <p className="ask-one">{oneLine}</p>
  ) : (
    <p className="ask-reason">{answer.levelReason}</p>
  );
  const badge = (
    <>
      <LevelBadge level={level} />
      {typeof reviewScore === "number" && reviewScore < ASK_QUALITY_TARGET ? (
        <p className="meta ask-lowq" data-testid="ask-lowq">
          품질 검사 기준보다 낮아 참고용이에요
        </p>
      ) : null}
    </>
  );
  // 설명 줄은 한 답에 한 번: 새로 찾은 내용, 할 일 목록, 근거 목록의 순서로 처음 보이는 곳
  const found = full ? [] : foundContent(answer, sources);
  const noteAtFound = found.some((f) => f.own.status === "unconfirmed");
  const noteAtTry = !noteAtFound && unreadInTryNow(answer, sources);
  const noteAtBasis = !noteAtFound && !noteAtTry && unreadInEvidence(answer, sources);
  // 이용 조건 글은 자료가 여럿이어도 한 번만(NHS 글은 꼬리표에 이미 들어 있다)
  const license = found.find((f) => !f.tag.includes(f.own.license ?? ""))?.own.license;
  const foundSec =
    found.length > 0 ? (
      <section data-sec="found" data-testid="ask-found-content">
        <h3>새로 찾은 내용</h3>
        <ul className="ask-list">
          {found.map((f) => (
            <li key={f.ref}>
              {f.point !== undefined ? (
                <span className="ask-src-point">{pointText(f.point, true)}</span>
              ) : null}
              {f.quote ? <Quote text={f.quote} lang={f.own.quoteLang} /> : null}
              <span className="meta ask-src-org">
                {f.tag}
                <DotLink url={f.url} org={f.own.org} />
              </span>
            </li>
          ))}
        </ul>
        {license ? <p className="meta ask-src-license">{license}</p> : null}
        {noteAtFound ? <UnreadNote /> : null}
      </section>
    ) : null;
  const tryNow = (
    <section className="ask-act" data-sec="now">
      <h3>지금 해 볼 것</h3>
      <TryNowList answer={answer} sources={sources} />
      {noteAtTry ? <UnreadNote /> : null}
    </section>
  );
  const avoid = (
    <section className="ask-act" data-sec="avoid">
      <h3>피할 것</h3>
      {lines(all ? answer.avoid : answer.avoid.slice(0, FIRST_AVOID))}
    </section>
  );
  const upIf = all ? answer.upIf : answer.upIf.slice(0, FIRST_UPIF);
  const up = (
    <section className="ask-act" data-sec="up">
      <h3>상의할 때</h3>
      {lines(upIf)}
    </section>
  );
  const watched = observe ? (
    <p>
      {observe.what} ({observe.howLong})
    </p>
  ) : null;
  const how = full && observe ? <p className="meta">{observe.how}</p> : null;
  const better =
    full && answer.downIf.length > 0 ? (
      <>
        <h4>나아지는 모습</h4>
        {lines(answer.downIf)}
      </>
    ) : null;
  const watch = (high ? watched || how || better : watched || upIf.length > 0 || better) ? (
    <section data-sec="watch">
      <h3>{high ? "지켜볼 것" : "지켜볼 것과 상의할 때"}</h3>
      {!high && watched ? <h4>지켜볼 것</h4> : null}
      {watched}
      {how}
      {!high && upIf.length > 0 ? (
        <>
          <h4>상의할 때</h4>
          {lines(upIf)}
        </>
      ) : null}
      {better}
    </section>
  ) : null;
  const situation = full ? (
    <section data-sec="summary">
      <h3>자세한 상황</h3>
      <p>{answer.summary}</p>
      {oneLine ? <p>{answer.levelReason}</p> : null}
    </section>
  ) : null;
  const basis = (
    <details className="ask-basis" open={full}>
      <summary data-fb="ask-detail.sources">근거와 한계</summary>
      <Evidence answer={answer} sources={sources} />
      {noteAtBasis ? <UnreadNote /> : null}
      {answer.limits ? <p className="meta">{answer.limits}</p> : null}
    </details>
  );
  const middle = (
    <>
      <Records answer={answer} full={full} />
      {watch}
      {forAskerFirst ? null : forAsker}
      {situation}
      {basis}
    </>
  );
  if (urgent) {
    return (
      <>
        <CallLine />
        {badge}
        {tryNow}
        {avoid}
        {up}
        {sentence}
        {middle}
      </>
    );
  }
  return (
    <>
      {forAskerFirst ? forAsker : null}
      {sentence}
      {badge}
      {level >= 8 ? up : null}
      {foundSec}
      {tryNow}
      {avoid}
      {middle}
      <CallLine />
    </>
  );
}
