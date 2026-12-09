// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 lib/ask/labels.ts 에 있다.
import { useState } from "react";
import {
  ASK_REASK_TEXT_MAX,
  ASK_VOTE_REASON_MAX,
  REASK_CHOICES,
  joinReaskReason,
  splitReaskReason,
  type ReaskChoice,
} from "../../../shared/ask-schema";
import { REASK_NEW_MATERIAL } from "../../../shared/research-consts";
import { useAskReask, useAskVote, type AskDetail, type AskVoteItem } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { reaskLeftLine } from "../../lib/ask/format";
import { LABELS } from "../../lib/ask/labels";
import { turnLimitReached } from "../../lib/ask/thread";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { Chip } from "../Chip";
import { ChipRadioGroup } from "../ChipRadioGroup";
import { Notice } from "../Notice";

/** 지금 답에 대한 표만(다시 답변 전의 표는 이전 답에 대한 것이라 뺀다). */
export function currentVotes(detail: AskDetail): AskVoteItem[] {
  const since = detail.answer?.createdAt;
  if (detail.history.length === 0 || since === undefined) return detail.votes;
  return detail.votes.filter((v) => v.updatedAt >= since);
}

/** 「가족 의견: 엄마 👍 (내 표) · 할머니 👎」: 이모지는 보조고 글로도 읽힌다. */
export function VoteSummary({ votes, me }: { votes: readonly AskVoteItem[]; me: string }) {
  if (votes.length === 0) return null;
  return (
    <p className="ask-vote-summary" data-testid="ask-vote-summary">
      <span>{COPY.voteLine}</span>{" "}
      {votes.map((v, i) => (
        <span key={v.by}>
          {i > 0 ? " · " : ""}
          {v.by} <span aria-hidden="true">{v.helpful ? "👍" : "👎"}</span>
          <span className="sr-only">{v.helpful ? COPY.voteUp : COPY.voteDown}</span>
          {v.by === me ? <span className="ask-mine"> ({COPY.voteMine})</span> : null}
        </span>
      ))}
    </p>
  );
}

type Notice3 = "saved" | "down" | "cleared" | null;

/**
 * 표(도움이 됐어요/안 됐어요): 선택은 테두리 + 굵게 + 체크 아이콘 + aria-pressed(공용 Chip). 같은 쪽을 다시 누르면 취소,
 * 다른 쪽을 누르면 바꾸기. 👎 를 누르면 이유를 고르고 「다시 답변 받기」(카드 갱신은 질문당 3번) 또는 이유만 저장.
 * 다시 답변은 대화 속 빠른 답이다: 질문은 done 으로 남고 카드만 다시 만드는 턴이 대화에 생긴다. 남은 횟수는 cardUpdates 로 센다.
 * onReasked: 다시 답변을 요청한 직후(알리고 포커스를 대화로 옮기는 일은 부모가 한다).
 */
export function VoteBar({ detail, onReasked }: { detail: AskDetail; onReasked: () => void }) {
  const id = detail.question.id;
  const by = getDefaultRecorder() ?? "가족";
  const vote = useAskVote(id);
  const reask = useAskReask(id);
  const votes = currentVotes(detail);
  const mine = votes.find((v) => v.by === by);
  const [notice, setNotice] = useState<Notice3>(null);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<ReaskChoice | null>(null);
  const [text, setText] = useState("");
  // 기다리는 동안 누른 단추의 글자만 바뀐다(T-MO1 M36-18)
  const [pressed, setPressed] = useState<"go" | "save" | null>(null);
  const left = Math.max(0, detail.cardUpdates.max - detail.cardUpdates.used);
  // 위급 잠금(카드는 10단계로 고정)·진행 중 턴(한 번에 1건)·후속 10번 한도: 서버가 422·409·429 로 막는 것을 미리 막는다.
  const locked = detail.redLock || detail.redFlag;
  const busy = detail.threadActive;
  const turnFull = turnLimitReached(detail);
  const down = mine?.helpful === false;
  // 👎 만 있고 이유가 아직 없으면 패널을 바로 연다. 이유가 있으면 링크 버튼으로 다시 연다.
  const autoOpen = mine?.helpful === false && mine.reason === null;
  const showPanel = down && (open || autoOpen);
  const noChoice = choice === null;

  const openPanel = () => {
    const prev = mine?.reason ? splitReaskReason(mine.reason) : null;
    const prevChoice = prev?.choice;
    setChoice(prevChoice === undefined || prevChoice === REASK_NEW_MATERIAL ? null : prevChoice);
    setText(prev?.text ?? "");
    setOpen(true);
  };

  const press = (helpful: boolean) => {
    setNotice(null);
    if (mine?.helpful === helpful) {
      setOpen(false);
      vote.mutate(
        { by, helpful: null },
        {
          onSuccess: () => {
            setNotice("cleared");
          },
        },
      );
      return;
    }
    if (!helpful) {
      setChoice(null);
      setText("");
    }
    setOpen(!helpful);
    vote.mutate(
      { by, helpful },
      {
        onSuccess: () => {
          setNotice(helpful ? "saved" : "down");
        },
      },
    );
  };

  const reasonLine = (): string | undefined =>
    choice === null
      ? undefined
      : joinReaskReason(choice, text.trim() === "" ? undefined : text.trim()).slice(
          0,
          ASK_VOTE_REASON_MAX,
        );

  const keepReason = () => {
    const reason = reasonLine();
    if (reason === undefined) return;
    setPressed("save");
    vote.mutate(
      { by, helpful: false, reason },
      {
        onSuccess: () => {
          setNotice("saved");
          setOpen(false);
        },
      },
    );
  };

  const askAgain = () => {
    if (choice === null) return;
    setPressed("go");
    const reason = reasonLine();
    const t = text.trim();
    // 표의 이유를 먼저 남기고(끝난 질문에만 표를 받는다) 다시 답변을 요청한다.
    vote.mutate(
      { by, helpful: false, ...(reason === undefined ? {} : { reason }) },
      {
        onSuccess: () => {
          reask.mutate(
            { by, choice, ...(t === "" ? {} : { text: t }) },
            {
              onSuccess: () => {
                onReasked();
              },
            },
          );
        },
      },
    );
  };

  const help = noChoice ? "ask-reask-help" : undefined;

  return (
    <section aria-labelledby="ask-vote" data-fb="ask-detail.vote">
      <h2 id="ask-vote">{LABELS.voteTitle}</h2>
      <div className="chip-row">
        <Chip
          fb="ask-detail.vote.up"
          pressed={mine?.helpful === true}
          onPress={() => {
            press(true);
          }}
        >
          <span aria-hidden="true">👍 </span>
          {COPY.voteUp}
        </Chip>
        <Chip
          fb="ask-detail.vote.down"
          pressed={down}
          onPress={() => {
            press(false);
          }}
        >
          <span aria-hidden="true">👎 </span>
          {COPY.voteDown}
        </Chip>
      </div>
      <p role="status" aria-live="polite" className="ask-vote-live" data-testid="ask-vote-live">
        {notice === "saved" ? (
          <>
            <span>{COPY.voteSaved1}</span> <span>{COPY.voteSaved2}</span>
          </>
        ) : notice === "down" ? (
          COPY.voteDownSaved
        ) : notice === "cleared" ? (
          COPY.voteCleared
        ) : null}
      </p>
      <VoteSummary votes={votes} me={by} />
      {vote.isError && (
        <div role="alert">
          <Notice tone="warn">{COPY.voteFail}</Notice>
        </div>
      )}

      {down && !showPanel && (
        <p>
          <button
            type="button"
            className="ask-linkbtn"
            data-fb="ask-detail.reason.change"
            onClick={openPanel}
          >
            {COPY.reasonChange}
          </button>
        </p>
      )}

      {showPanel && (
        <div className="card ask-reask" data-testid="ask-reask-panel">
          <h3 id="ask-reason">{COPY.reasonTitle}</h3>
          <ChipRadioGroup
            labelledBy="ask-reason"
            fb="ask-detail.reason.pick"
            options={REASK_CHOICES.map((c) => ({ value: c, label: c }))}
            value={choice}
            onChange={setChoice}
          />
          <label htmlFor="ask-reask-text" className="ask-field-label">
            {COPY.reasonText}
          </label>
          <textarea
            id="ask-reask-text"
            className="field field-area"
            data-fb="ask-detail.reason.text"
            rows={3}
            maxLength={ASK_REASK_TEXT_MAX}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
          {noChoice && (
            <p className="ask-help" id="ask-reask-help">
              {COPY.reasonHelp}
            </p>
          )}
          {locked ? (
            <Notice tone="info">{COPY.reaskLocked}</Notice>
          ) : left === 0 ? (
            <Notice tone="info">{COPY.reaskMax}</Notice>
          ) : turnFull ? (
            <Notice tone="info">{COPY.reaskTurnMax}</Notice>
          ) : busy ? (
            <p className="meta">{COPY.reaskBusy}</p>
          ) : (
            <p className="meta">{reaskLeftLine(left)}</p>
          )}
          <div className="actions">
            {(left > 0 || locked) && (
              <button
                type="button"
                className="btn btn-primary"
                data-fb="ask-detail.reask.go"
                aria-describedby={help}
                disabled={
                  noChoice || vote.isPending || reask.isPending || locked || busy || turnFull
                }
                onClick={askAgain}
              >
                {pressed === "go" && (vote.isPending || reask.isPending)
                  ? LABELS.reaskBusy
                  : LABELS.reaskGo}
              </button>
            )}
            <button
              type="button"
              className="btn"
              data-fb="ask-detail.reason.save"
              aria-describedby={help}
              disabled={noChoice || vote.isPending}
              onClick={keepReason}
            >
              {pressed === "save" && vote.isPending ? LABELS.reasonSaveBusy : LABELS.reasonSave}
            </button>
          </div>
          {reask.isError && (
            <div role="alert">
              <Notice tone="warn">{COPY.reaskFail}</Notice>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
