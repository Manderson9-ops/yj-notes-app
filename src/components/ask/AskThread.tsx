// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 lib/ask/labels.ts 에 있다.
import { type Ref } from "react";
import { parentHard } from "../../../shared/parent-hard";
import { Link } from "react-router-dom";
import { ASK_TURN_MAX } from "../../../shared/ask-schema";
import { ResearchSection } from "../../features/research/ResearchSection";
import type { AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { lastSeenLine, turnCountLine, whenKo } from "../../lib/ask/format";
import { LABELS } from "../../lib/ask/labels";
import {
  canAskAsParenting,
  continueDraft,
  currentVotes,
  hasRedCardFailed,
  isBodyItem,
  isUrgent,
  threadItems,
  type ThreadItem,
} from "../../lib/ask/thread";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { useNow } from "../../lib/useNow";
import { AlertIcon, ChevronIcon } from "../icons";
import { Notice } from "../Notice";
import { TurnBubble } from "./ChatBubble";
import { CallLine, CrisisCard } from "./CrisisCard";
import { ParentingButton } from "./ParentingButton";
import { ThreadAnswer } from "./ThreadAnswer";
import { VoteNames } from "./VoteNames";
import { WaitingBubble } from "./Waiting";

/** 시트를 여는 요청: 어느 시트(view)와 몇 번째 답(no)인지. */
export type SheetView =
  "menu" | "memo" | "old" | "vote" | "instant" | "review" | "detail" | "compare";

// 꺼짐 안내: 마지막 신호의 「n시간 전」을 이 안내만 30초마다 다시 센다(대화 전체가 다시 그려지지 않게)
function OfflineNote({ seenAt }: { seenAt: string | null }) {
  const now = useNow(30_000);
  return (
    <Notice tone="info">
      <span data-testid="ask-chat-offline">{COPY.chatOffline}</span>
      <br />
      <span data-testid="ask-chat-seen">{lastSeenLine(seenAt, now)}</span>
    </Notice>
  );
}

/** 가족 의견 한 줄: 누르면 의견·공유 시트가 열린다. */
function VoteLine({ detail, onOpen }: { detail: AskDetail; onOpen: () => void }) {
  const votes = currentVotes(detail);
  const me = getDefaultRecorder() ?? "가족";
  return (
    <button
      type="button"
      className="ask-voteline"
      data-fb="ask-detail.voteline"
      data-testid="ask-vote-line"
      onClick={onOpen}
    >
      <span>{votes.length === 0 ? COPY.voteNone : <VoteNames votes={votes} me={me} />}</span>
      <span className="ask-voteline-go">
        <span>{COPY.voteLineGo}</span>
        <ChevronIcon />
      </span>
    </button>
  );
}

/**
 * 대화 줄기(설계 §3): 위에서 아래로만 이어진다. 순서는 threadItems 가 정하고, 여기서는 항목마다 그리기만 한다.
 * 마지막 본문 항목(lastRef)은 부모가 처음 자리를 잡을 때 쓴다.
 */
export function AskThread({
  detail,
  medianTotalMs,
  checkedAt,
  admin,
  onSheet,
  onReasked,
  headingRef,
  progressRef,
  lastRef,
}: {
  detail: AskDetail;
  medianTotalMs: number | null;
  checkedAt: number;
  admin: boolean;
  onSheet: (view: SheetView, no?: number) => void;
  /** 자료 캡슐의 「새 자료로 다시 답 받기」를 보낸 뒤(시트의 다시 답변과 같은 알림·따라 내려가기). */
  onReasked: () => void;
  headingRef: Ref<HTMLHeadingElement>;
  progressRef: Ref<HTMLHeadingElement>;
  lastRef: Ref<HTMLLIElement>;
}) {
  const items = threadItems(detail);
  const urgent = isUrgent(detail);
  // 자해·학대 신호뿐인 위기 글은 붉은 줄 대신 위기 안내가 맨 위다(T-K1).
  // 맨 위에 안내 카드가 없으면(지금 답은 보통 답이고 후속 글만 위기) 붉은 줄을 남긴다.
  const redBar = urgent && !(detail.crisisOnly && detail.crisis);
  const lastBody = items.findLastIndex(isBodyItem);
  const { question } = detail;
  const draw = (item: ThreadItem, i: number) => {
    const ref = i === lastBody ? lastRef : undefined;
    switch (item.kind) {
      case "origin":
        return (
          <li key="origin">
            <Link to={`/ask/${String(item.id)}`} className="link" data-fb="ask-detail.origin">
              {COPY.originLink}
            </Link>
          </li>
        );
      case "question":
        return (
          <li key="question" ref={ref} className="ask-item">
            <div className="ask-bubble" data-role="asker" data-fb="ask-detail.question">
              <p className="meta ask-bubble-by">
                {question.askedBy} · {whenKo(question.createdAt)}
              </p>
              <p className="ask-bubble-text">{question.body}</p>
            </div>
          </li>
        );
      case "card":
        return (
          <li key={`card-${String(item.card.no)}`} ref={ref} className="ask-item">
            <ThreadAnswer
              card={item.card}
              prev={item.prev}
              redo={item.redo}
              newer={item.newer}
              urgent={urgent}
              hard={parentHard(question.body)}
              onDetail={() => {
                onSheet("detail", item.card.no);
              }}
              onCompare={() => {
                onSheet("compare", item.card.no);
              }}
              crisisAction={
                item.card.current && canAskAsParenting(detail) ? (
                  <ParentingButton detail={detail} onDone={onReasked} />
                ) : null
              }
            />
          </li>
        );
      case "turn":
        return (
          <TurnBubble
            key={`turn-${String(item.turn.id)}`}
            ref={ref}
            turn={item.turn}
            change={item.change}
          />
        );
      case "waiting":
      case "failed":
        return (
          <li key="wait" ref={ref} className="ask-item">
            <WaitingBubble
              detail={detail}
              medianTotalMs={medianTotalMs}
              checkedAt={checkedAt}
              headingRef={progressRef}
            />
            {/* 첫 답이 오기 전(집 PC 가 꺼졌거나 실패한 때 포함)에는 낱말 판정과 상관없이 연락처를 보인다 */}
            {!detail.answer && detail.history.length === 0 && !detail.crisis && <CallLine />}
          </li>
        );
      case "noAnswer":
        return (
          <li key="noanswer" className="ask-item">
            <Notice tone="warn">{COPY.noAnswer}</Notice>
            {!detail.crisis && <CallLine />}
          </li>
        );
      case "votes":
        return (
          <li key="votes" className="ask-item">
            <VoteLine
              detail={detail}
              onOpen={() => {
                onSheet("vote");
              }}
            />
          </li>
        );
      case "research":
        return (
          <li key="research" className="ask-item">
            <ResearchSection
              detail={detail}
              admin={admin}
              onReasked={onReasked}
              onReview={() => {
                onSheet("review");
              }}
            />
          </li>
        );
      case "offline":
        return (
          <li key="offline" className="ask-item">
            <OfflineNote seenAt={detail.workerSeenAt} />
          </li>
        );
      case "limit":
        return (
          <li key="limit" className="ask-item" data-testid="ask-chat-full">
            <Notice tone="info">
              <span>{COPY.turnLimit}</span> <span>{COPY.turnLimitGo}</span>
            </Notice>
            <p>
              <Link
                to="/ask"
                state={{ draft: continueDraft(question.id, window.location.origin) }}
                className="btn-primary ask-send"
                data-fb="ask-detail.chat.new"
              >
                {LABELS.chatNew}
              </Link>
            </p>
          </li>
        );
      case "count":
        return (
          <li key="count" className="ask-item">
            <p className="meta" data-testid="ask-turn-count">
              {turnCountLine(detail.turnsUsed, ASK_TURN_MAX)}
            </p>
          </li>
        );
    }
  };
  return (
    <section
      aria-labelledby="ask-chat"
      data-testid="ask-chat"
      data-fb="ask-detail.chat"
      className="ask-thread"
    >
      <h2 id="ask-chat" ref={headingRef} tabIndex={-1} className="sr-only">
        {LABELS.chatTitle}
      </h2>
      {redBar && (
        <div className="ask-red-top" data-tone="serious" data-testid="ask-red-top">
          <AlertIcon />
          <strong>{COPY.redTop}</strong>
        </div>
      )}
      {redBar && <p className="ask-red-after">{COPY.redAfter}</p>}
      {detail.crisis && (
        <div data-testid="ask-crisis-top">
          <CrisisCard kinds={detail.crisis} />
          <p className="meta">
            <span>{COPY.familyRead1}</span> <span>{COPY.familyRead2}</span>
          </p>
        </div>
      )}
      {hasRedCardFailed(detail) && (
        <div role="alert" data-testid="ask-red-failed">
          <Notice tone="alert">{COPY.redFailed}</Notice>
        </div>
      )}
      <ol className="ask-flow" aria-labelledby="ask-chat">
        {items.map(draw)}
      </ol>
    </section>
  );
}
