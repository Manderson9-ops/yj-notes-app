import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnswerCard } from "../components/ask/AnswerCard";
import { ResearchSection } from "../features/research/ResearchSection";
import { ShareBar } from "../components/ask/ShareBar";
import { Conversation } from "../components/ask/Conversation";
import { WorkerStatus } from "../components/ask/WorkerStatus";
import { VoteBar } from "../components/ask/VoteBar";
import { RedFlagCard } from "../components/ask/RedFlagCard";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CheckIcon, ChevronIcon } from "../components/icons";
import { Notice } from "../components/Notice";
import { QueryError } from "../components/QueryError";
import { Screen } from "../components/Screen";
import { Skeleton } from "../components/motion";
import {
  useAskDetail,
  useAskFeedback,
  useDeleteAsk,
  useInstant,
  type AskDetail,
} from "../lib/ask/api";
import { COPY } from "../lib/ask/copy";
import { LABELS } from "../lib/ask/labels";
import { hasRedCardFailed, isCardActive } from "../lib/ask/thread";
import type { ShareMode } from "../lib/ask/share";
import {
  oldAnswerLine,
  reaskByLine,
  STATUS_LINE,
  STEPS,
  stepIndex,
  whenKo,
} from "../lib/ask/format";
import { formatShortKo } from "../lib/dateFormat";
import { getDefaultRecorder } from "../lib/logs/ids";
import { splitReaskReason } from "../../shared/ask-schema";
import { useOverview } from "../lib/notesApi";
import "../styles/notes.css";
import "../styles/ask.css";

/** 다시 답변 중이면 줄 문구를 「다시 작성」 쪽으로 바꾼다(단계 모양은 그대로). */
function lineOf(status: AskDetail["status"], reasking: boolean): string {
  if (!reasking) return STATUS_LINE[status];
  if (status === "reviewing") return COPY.reaskReview;
  if (status === "pending") return COPY.reaskPending;
  return `${COPY.reaskLine1} ${COPY.reaskLine2}`;
}

export function Progress({ status, reasking }: { status: AskDetail["status"]; reasking: boolean }) {
  const at = stepIndex(status);
  // 미완료에서 완료로 바뀐 단계만 체크가 그려진다(T-MO1 M36-15): 다시 답변으로 되돌아갔다 끝나도 다시 그려지고, 처음부터 끝나 있던 단계는 그대로 보인다.
  const [prev, setPrev] = useState({ at, status, fresh: [] as number[] });
  if (prev.at !== at || prev.status !== status) {
    const was = (i: number) => i < prev.at || prev.status === "done";
    const fresh = STEPS.flatMap((_, i) => ((i < at || status === "done") && !was(i) ? [i] : []));
    setPrev({ at, status, fresh });
  }
  return (
    <>
      <ol className="ask-progress" aria-label="진행 단계">
        {STEPS.map((label, i) => (
          <li
            key={label}
            data-state={i < at || status === "done" ? "done" : i === at ? "now" : "next"}
            data-draw={prev.fresh.includes(i) ? "1" : undefined}
            aria-current={i === at && status !== "done" ? "step" : undefined}
          >
            {i < at || status === "done" ? (
              <CheckIcon size={16} />
            ) : (
              <span aria-hidden="true">{i + 1}</span>
            )}
            <span>{reasking && label === "작성 중" ? "다시 작성 중" : label}</span>
          </li>
        ))}
      </ol>
      <p role="status" aria-live="polite" className="ask-status-line">
        {lineOf(status, reasking)}
      </p>
    </>
  );
}

function Instant({ id }: { id: number }) {
  const q = useInstant(id);
  if (q.isPending) return null;
  if (q.isError) return null;
  const { notes, docs } = q.data;
  return (
    <section aria-labelledby="ask-instant">
      <h2 id="ask-instant">비슷한 알림장·자료</h2>
      {notes.length === 0 && docs.length === 0 ? (
        <p className="meta">{COPY.noInstant}</p>
      ) : (
        <div className="card">
          {notes.map((n) => (
            <Link
              key={n.id}
              to={`/notes/${n.date}`}
              className="list-row ask-hit"
              data-fb="ask-detail.hit"
            >
              <span>
                <span className="meta">{formatShortKo(n.date)}</span>
                <br />
                {n.snippet}
              </span>
            </Link>
          ))}
          {docs.map((d) => (
            <Link
              key={d.slug}
              to={`/library/doc/${d.slug}`}
              className="list-row ask-hit"
              data-fb="ask-detail.hit"
            >
              <span>
                <span className="meta">자료</span>
                <br />
                {d.title}
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/** 해 봤어요 메모: 해 본 방법과 결과를 적으면 다음 답변에 반영돼요(도움 여부는 위 표). */
function Memo({ detail }: { detail: AskDetail }) {
  const id = detail.question.id;
  const send = useAskFeedback(id);
  const by = getDefaultRecorder() ?? "가족";
  const [note, setNote] = useState("");
  return (
    <section aria-labelledby="ask-feedback">
      <h2 id="ask-feedback">{LABELS.noteTitle}</h2>
      <p className="meta" id="ask-note-guide">
        {COPY.noteGuide}
      </p>
      <div className="field-row">
        <label htmlFor="ask-note" className="sr-only">
          {LABELS.noteTitle}
        </label>
        <textarea
          id="ask-note"
          aria-describedby="ask-note-guide"
          className="field field-area"
          data-fb="ask-detail.note"
          rows={3}
          maxLength={500}
          placeholder={COPY.noteHint}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
        <button
          type="button"
          className="btn"
          data-fb="ask-detail.note.send"
          disabled={send.isPending || note.trim() === ""}
          onClick={() => {
            send.mutate(
              { by, note: note.trim() },
              {
                onSuccess: () => {
                  setNote("");
                },
              },
            );
          }}
        >
          {send.isPending ? "남기는 중" : "메모 남기기"}
        </button>
      </div>
      {send.isError && (
        <div role="alert">
          <Notice tone="warn">{COPY.noteFail}</Notice>
        </div>
      )}
      {detail.feedback.length > 0 && (
        <div className="card">
          {detail.feedback.map((f) => (
            <div className="list-row" key={f.id}>
              <span>
                <span className="meta">
                  {f.by} · {whenKo(f.createdAt)}
                </span>
                <br />
                <span className="ask-note">{f.note}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** 이전 답변(다시 답변 전의 답): 접어 둔다. */
function OldAnswers({ detail }: { detail: AskDetail }) {
  if (detail.history.length === 0) return null;
  return (
    <section aria-labelledby="ask-old">
      <h2 id="ask-old">{LABELS.oldTitle}</h2>
      {[...detail.history].reverse().map((h) => (
        <details key={h.version} className="ask-old">
          <summary data-fb="ask-detail.old">
            <ChevronIcon size={20} />
            <span>{oldAnswerLine(h.version, h.createdAt)}</span>
          </summary>
          <AnswerCard level={h.level ?? h.answer.level} answer={h.answer} />
        </details>
      ))}
    </section>
  );
}

export default function AskDetailPage() {
  const params = useParams();
  const navigate = useNavigate();
  const id = /^\d{1,9}$/.test(params.id ?? "") ? Number(params.id) : null;
  const detail = useAskDetail(id);
  const overview = useOverview();
  const del = useDeleteAsk();
  const [asking, setAsking] = useState(false);

  return (
    <Screen fb="ask-detail">
      <h1>질문</h1>
      <p>
        <Link to="/ask" className="link" data-fb="ask-detail.back">
          물어보기로 돌아가기
        </Link>
      </p>
      {id === null ? (
        <Notice tone="alert">{COPY.notFound}</Notice>
      ) : detail.isPending ? (
        <Skeleton card />
      ) : detail.isError ? (
        <QueryError
          error={detail.error}
          onRetry={() => {
            void detail.refetch();
          }}
        />
      ) : (
        <div className="reveal">
          <Body
            detail={detail.data}
            medianTotalMs={overview.data?.ask.medianTotalMs7d ?? null}
            checkedAt={detail.dataUpdatedAt}
            onDelete={() => {
              setAsking(true);
            }}
          />
        </div>
      )}
      <ConfirmDialog
        open={asking}
        title="이 질문을 지울까요?"
        confirmLabel="지우기"
        busyLabel="지우는 중"
        busy={del.isPending}
        onCancel={() => {
          setAsking(false);
          del.reset();
        }}
        onConfirm={() => {
          if (id === null) return;
          del.mutate(id, {
            onSuccess: () => {
              setAsking(false);
              void navigate("/ask", { state: { deleted: true } });
            },
          });
        }}
      >
        <p>{COPY.delNote}</p>
        {del.isError && <p className="field-error">{COPY.delFail}</p>}
      </ConfirmDialog>
    </Screen>
  );
}

function Body({
  detail,
  medianTotalMs,
  checkedAt,
  onDelete,
}: {
  detail: AskDetail;
  medianTotalMs: number | null;
  checkedAt: number;
  onDelete: () => void;
}) {
  const { question, status } = detail;
  const reasking = detail.reask.count > 0 && status !== "done" && status !== "failed";
  const [mode, setMode] = useState<ShareMode>("summary");
  // 다시 답변을 요청하면 포커스를 진행 상황으로 옮기고 알린다(알림 칸은 늘 떠 있어야 읽힌다).
  const [announce, setAnnounce] = useState("");
  const progressRef = useRef<HTMLHeadingElement>(null);
  const chatRef = useRef<HTMLHeadingElement>(null);
  const focusPending = useRef(false);
  // 위급 턴의 카드를 끝내 만들지 못했으면 이전 카드 위에 경고를 고정한다(정상 종료로 다루지 않는다).
  const redFailed = hasRedCardFailed(detail);
  const cardRedo = detail.turns.some(isCardActive);
  useEffect(() => {
    if (focusPending.current && status !== "done") {
      focusPending.current = false;
      progressRef.current?.focus();
    }
  }, [status]);
  const reaskChoice = detail.reask.reason
    ? (splitReaskReason(detail.reask.reason).choice ?? detail.reask.reason)
    : "";
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-testid="ask-announce">
        {announce}
      </p>
      {(detail.redFlag || redFailed) && <RedFlagCard />}
      {redFailed && (
        <div role="alert" data-testid="ask-red-failed">
          <Notice tone="alert">{COPY.redFailed}</Notice>
        </div>
      )}
      {detail.originQuestionId !== null && (
        <p>
          <Link
            to={`/ask/${String(detail.originQuestionId)}`}
            className="link"
            data-fb="ask-detail.origin"
          >
            {COPY.originLink}
          </Link>
        </p>
      )}
      <section aria-labelledby="ask-q">
        <h2 id="ask-q">질문</h2>
        <div className="card" data-fb="ask-detail.question">
          <p className="meta">
            {question.askedBy} · {whenKo(question.createdAt)}
          </p>
          <p className="ask-question">{question.body}</p>
        </div>
      </section>

      {status !== "done" && (
        <section aria-labelledby="ask-progress">
          <h2 id="ask-progress" ref={progressRef} tabIndex={-1}>
            진행 상황
          </h2>
          <Progress status={status} reasking={reasking} />
          {reasking && (
            <p className="ask-reask-by" data-testid="ask-reask-by">
              {reaskByLine(detail.reask.by ?? "", reaskChoice)}
            </p>
          )}
          {status !== "failed" && (
            <WorkerStatus detail={detail} medianTotalMs={medianTotalMs} checkedAt={checkedAt} />
          )}
          {status === "failed" && (
            <>
              <Notice tone="alert">
                <span>{COPY.fail1}</span> <span>{COPY.fail2}</span>
              </Notice>
              <p>
                <Link to="/ask" className="btn" data-fb="ask-detail.new">
                  {LABELS.askNew}
                </Link>
              </p>
            </>
          )}
        </section>
      )}

      <Instant id={question.id} />

      {status === "done" && (
        <section aria-labelledby="ask-answer">
          <h2 id="ask-answer">답변</h2>
          {detail.answer ? (
            <>
              {cardRedo && (
                <p className="meta" data-testid="ask-card-redo-top">
                  {COPY.cardRedoTop}
                </p>
              )}
              <AnswerCard
                level={detail.answer.level ?? detail.answer.answer.level}
                answer={detail.answer.answer}
                reviewScore={detail.answer.reviewScore}
              />
              <ResearchSection detail={detail} />
              <ShareBar detail={detail} mode={mode} onMode={setMode} />
            </>
          ) : (
            <Notice tone="warn">{COPY.noAnswer}</Notice>
          )}
        </section>
      )}

      {status === "done" && <Conversation detail={detail} headingRef={chatRef} />}

      {status === "done" && (
        <VoteBar
          detail={detail}
          onReasked={() => {
            // 새 서버: 질문은 done 으로 남고 대화에 다시 답변 턴이 생긴다 → 포커스를 대화로. 옛 서버(질문이 대기로 돌아감)는 아래 효과가 진행 상황으로 옮긴다.
            focusPending.current = true;
            setAnnounce(COPY.reaskSent);
            chatRef.current?.focus();
          }}
        />
      )}
      {status === "done" && <Memo detail={detail} />}
      <OldAnswers detail={detail} />

      <p>
        <button type="button" className="btn" data-fb="ask-detail.delete" onClick={onDelete}>
          질문 지우기
        </button>
      </p>
    </>
  );
}
