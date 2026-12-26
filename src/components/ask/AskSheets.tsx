// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 lib/ask/labels.ts 에 있다.
// 질문 상세의 시트 모음(상세 화면 조각에 함께 들어간다 — 따로 내려받다 실패하면 화면이 멈추므로 React.lazy 를 쓰지 않는다): 시트는 한 번에 한 가지 일만 보인다.
// 메모·가족 의견(표·이유)은 시트를 닫아도 쓰던 글이 남게 닫힌 채로 붙어 있고, 나머지는 열었을 때만 그린다.
import { FoundReview } from "../../features/research/FoundReview";
import type { AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { answerName, oldAnswerLine } from "../../lib/ask/format";
import { LABELS } from "../../lib/ask/labels";
import type { ShareMode } from "../../lib/ask/share";
import { cardsOf, compareCards, isCrisisAnswer, isUrgent } from "../../lib/ask/thread";
import { parentHard } from "../../../shared/parent-hard";
import { AnswerCard } from "./AnswerCard";
import { AskMemo } from "./AskMemo";
import { AskMenu } from "./AskMenu";
import { AskSheet } from "./AskSheet";
import type { SheetView } from "./AskThread";
import { Instant } from "./Instant";
import { ShareBar } from "./ShareBar";
import { VoteBar } from "./VoteBar";
import { ChevronIcon } from "../icons";

/** 열려 있는 시트: 어느 일(view)인지, 답 번호가 필요한 일(detail·compare)이면 몇 번째 답인지. */
export interface OpenSheet {
  view: SheetView;
  no: number;
}

function OldAnswers({ detail }: { detail: AskDetail }) {
  return (
    <div>
      {[...detail.history].reverse().map((h) => (
        <details key={h.version} className="ask-old">
          <summary data-fb="ask-detail.old">
            <ChevronIcon size={20} />
            <span>{oldAnswerLine(h.version, h.createdAt)}</span>
          </summary>
          <AnswerCard
            level={h.level ?? h.answer.level}
            answer={h.answer}
            sources={detail.revisions?.find((r) => r.version === h.version)?.sources}
            urgent={isUrgent(detail)}
            hard={parentHard(detail.question.body)}
          />
        </details>
      ))}
    </div>
  );
}

/** 앞 답과 지금 답 나란히: 단계 변화와 「지금 해 볼 것」 앞뒤. 새로 생긴 줄은 색뿐 아니라 글자 「새로」도 붙는다. */
function Compare({ detail, no }: { detail: AskDetail; no: number }) {
  const cards = cardsOf(detail);
  const cur = cards.find((c) => c.no === no);
  const prev = cards.find((c) => c.no === no - 1);
  const cmp = cur && prev ? compareCards(prev, cur) : null;
  if (!cur || !prev || !cmp) return <p className="meta">{COPY.cmpNone}</p>;
  return (
    <div className="ask-two" data-testid="ask-compare">
      <section aria-label={COPY.cmpBefore}>
        <h3>
          {COPY.cmpBefore} · {answerName(prev.no)}
        </h3>
        <p>
          {COPY.cmpLevel} {cmp.from}
        </p>
        <ul className="ask-list">
          {cmp.before.map((t, i) => (
            <li key={String(i)}>{t}</li>
          ))}
        </ul>
      </section>
      <section aria-label={cur.current ? COPY.cmpAfter : COPY.cmpNext} data-now="1">
        <h3>
          {cur.current ? COPY.cmpAfter : COPY.cmpNext} · {answerName(cur.no)}
        </h3>
        <p>
          {COPY.cmpLevel} {cmp.to}
        </p>
        <ul className="ask-list">
          {cmp.after.map((a, i) => (
            <li key={String(i)}>
              {a.isNew && <strong className="ask-new">{COPY.cmpNew} </strong>}
              {a.text}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AskSheets({
  detail,
  sheet,
  onSheet,
  mode,
  onMode,
  admin,
  reviewIds,
  onReasked,
  onDelete,
}: {
  detail: AskDetail;
  sheet: OpenSheet | null;
  onSheet: (v: OpenSheet | null) => void;
  mode: ShareMode;
  onMode: (m: ShareMode) => void;
  admin: boolean;
  reviewIds: readonly number[];
  onReasked: () => void;
  onDelete: () => void;
}) {
  const view = sheet?.view ?? "menu";
  const no = sheet?.no ?? 0;
  const card = cardsOf(detail).find((c) => c.no === no);
  const title: Record<SheetView, string> = {
    menu: COPY.menuTitle,
    memo: LABELS.noteTitle,
    old: LABELS.oldTitle,
    vote: COPY.menuVote,
    instant: COPY.menuInstant,
    review: COPY.titleReview,
    detail: `${answerName(no)} 전체`,
    compare: COPY.titleCompare,
  };
  return (
    <AskSheet
      open={sheet !== null}
      title={title[view]}
      onClose={() => {
        onSheet(null);
      }}
    >
      {sheet !== null && view === "menu" && (
        <AskMenu
          detail={detail}
          admin={admin}
          onPick={(v) => {
            onSheet({ view: v, no: 0 });
          }}
          onDelete={onDelete}
        />
      )}
      <div hidden={view !== "memo"}>
        <AskMemo detail={detail} />
      </div>
      <div hidden={view !== "vote"}>
        {detail.answer && !isCrisisAnswer(detail) && (
          <>
            <VoteBar detail={detail} onReasked={onReasked} />
            <ShareBar detail={detail} mode={mode} onMode={onMode} />
          </>
        )}
      </div>
      {sheet !== null && view === "old" && <OldAnswers detail={detail} />}
      {sheet !== null && view === "instant" && <Instant id={detail.question.id} heading={false} />}
      {sheet !== null && view === "review" && (
        <FoundReview questionId={detail.question.id} ids={reviewIds} />
      )}
      {sheet !== null && view === "detail" && card && (
        <AnswerCard
          level={card.level}
          answer={card.answer}
          sources={card.revision?.sources}
          reviewScore={card.reviewScore}
          urgent={isUrgent(detail)}
          hard={parentHard(detail.question.body)}
          label={`${answerName(card.no)} 전체`}
        />
      )}
      {sheet !== null && view === "compare" && <Compare detail={detail} no={no} />}
    </AskSheet>
  );
}
