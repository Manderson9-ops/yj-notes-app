import { useEffect, useState, type SyntheticEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CrisisCard } from "../components/ask/CrisisCard";
import { RedFlagCard } from "../components/ask/RedFlagCard";
import { LevelBadge } from "../components/ask/LevelBadge";
import { Chip } from "../components/Chip";
import { Notice } from "../components/Notice";
import { ResultLine, Skeleton } from "../components/motion";
import { QueryError } from "../components/QueryError";
import { Screen } from "../components/Screen";
import { ApiError } from "../lib/api";
import { useAskList, useCreateAsk } from "../lib/ask/api";
import { COPY } from "../lib/ask/copy";
import { lastSeenLine, STATUS_LABEL, whenKo } from "../lib/ask/format";
import { RECORDERS, getDefaultRecorder, setDefaultRecorder } from "../lib/logs/ids";
import * as MC from "../lib/motionCopy";
import { useOverview } from "../lib/notesApi";
import { useTapGuard } from "../lib/tapGuard";
import { useNow } from "../lib/useNow";
import { detectCrisis, isCrisisOnly } from "../../server/ask/crisis";
import { detectRedFlag } from "../../server/ask/redflags";
import "../styles/notes.css";
import "../styles/ask.css";

const BODY_MAX = 1000;

/** S50 물어보기: 질문 입력(위급 신호는 쓰는 즉시 경고) + 최근 질문 목록. */
/** 「새 질문으로 이어가기」가 넘긴 초안(원 질문 링크가 들어 있다). 없거나 모양이 다르면 빈 칸. */
function draftOf(state: unknown): string {
  if (typeof state !== "object" || state === null || !("draft" in state)) return "";
  return typeof state.draft === "string" ? state.draft.slice(0, BODY_MAX) : "";
}

/** 질문을 지우고 넘어온 화면이면 결과 한 줄을 보인다(T-MO1 M36-22). */
const deletedOf = (state: unknown): boolean =>
  typeof state === "object" && state !== null && "deleted" in state && state.deleted === true;

// 꺼짐 안내의 마지막 신호 줄. 「n시간 전」을 이 줄만 30초마다 다시 센다(화면 전체가 다시 그려지지 않게).
function OffSeen({ seenAt }: { seenAt: string }) {
  const now = useNow(30_000);
  return <span data-testid="ask-off-seen">{lastSeenLine(seenAt, now)}</span>;
}

export default function AskPage() {
  // 초안을 채워 여는 링크의 두 번째 두드림이 「보내기」에 닿지 않게 한다.
  useTapGuard();
  const navigate = useNavigate();
  const location = useLocation();
  const overview = useOverview();
  const create = useCreateAsk();
  const list = useAskList();
  const [recorder, setRecorder] = useState(() => getDefaultRecorder() ?? "");
  // 고친 초안은 이 방문(이동 기록 한 칸)의 것으로 메모리에 둔다: 뒤로·앞으로 돌아와도 남고 로그아웃에서 지워진다.
  const qc = useQueryClient();
  const draftKey = ["ask-draft", location.key];
  const [text, setLocal] = useState(
    () => qc.getQueryData<string>(draftKey) ?? draftOf(location.state),
  );
  const setText = (value: string) => {
    setLocal(value);
    qc.setQueryDefaults(["ask-draft"], { gcTime: Infinity });
    qc.setQueryData(draftKey, value);
  };
  const [deleted, setDeleted] = useState<string | null>(() =>
    deletedOf(location.state) ? MC.askDeleted : null,
  );
  // 뒤로 가기·새로 고침으로 돌아와도 같은 줄이 또 뜨지 않게 이동 기록의 값을 비운다.
  useEffect(() => {
    if (deletedOf(location.state)) void navigate(".", { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 열 때 한 번만
  }, []);
  const { redFlag: red, rules } = detectRedFlag(text);
  const crisis = detectCrisis(text).kinds;
  const canSend = recorder !== "" && text.trim() !== "" && !create.isPending;
  const worker = overview.data?.ask.worker;

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!canSend) return;
    create.mutate(
      { body: text.trim(), askedBy: recorder },
      {
        onSuccess: (res) => {
          setDefaultRecorder(recorder);
          qc.removeQueries({ queryKey: draftKey });
          // 뒤로 가기로 돌아와도 보낸 초안이 다시 채워지지 않게 이동 기록의 값을 비운다.
          if (draftOf(location.state) !== "") void navigate(".", { replace: true, state: null });
          void navigate(`/ask/${String(res.id)}`);
        },
      },
    );
  };

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Screen fb="ask">
      <h1>물어보기</h1>
      <p className="muted">
        <span>{COPY.intro1}</span> <span>{COPY.intro2}</span>
      </p>

      {worker && !worker.online && (
        <Notice tone="info">
          <span>{COPY.off1}</span> <span>{COPY.off2}</span>
          {worker.seenAt !== null && (
            <>
              <br />
              <OffSeen seenAt={worker.seenAt} />
            </>
          )}
        </Notice>
      )}

      <form onSubmit={submit} aria-label="질문 쓰기">
        <p className="ask-field-label" id="ask-who">
          질문하는 사람
        </p>
        <div className="chip-row" role="group" aria-labelledby="ask-who">
          {RECORDERS.map((r) => (
            <Chip
              key={r}
              fb="ask.who"
              pressed={recorder === r}
              onPress={() => {
                setRecorder(r);
              }}
            >
              {r}
            </Chip>
          ))}
        </div>

        <div className="field-row">
          <label htmlFor="ask-body" className="ask-field-label">
            {COPY.bodyLabel}
          </label>
          <textarea
            id="ask-body"
            className="field field-area ask-body"
            data-fb="ask.body"
            rows={5}
            maxLength={BODY_MAX}
            placeholder={COPY.bodyHint}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
          />
          <p className="meta" aria-hidden="true">
            {text.length} / {BODY_MAX}
          </p>
        </div>

        {red && !isCrisisOnly(crisis, rules) && <RedFlagCard />}
        {crisis.length > 0 && (
          <>
            <CrisisCard kinds={crisis} />
            <p className="meta">{COPY.familyWrite}</p>
          </>
        )}

        {create.isError && (
          <div role="alert">
            <Notice tone="warn">
              {create.error instanceof ApiError && create.error.status === 429 ? (
                <>
                  <span>{COPY.many1}</span> <span>{COPY.many2}</span>
                </>
              ) : (
                COPY.sendFail
              )}
            </Notice>
          </div>
        )}
        {recorder === "" && <p className="meta">{COPY.pickWho}</p>}
        <button
          type="submit"
          className="btn-primary btn-lg ask-send"
          data-fb="ask.send"
          disabled={!canSend}
        >
          {create.isPending ? "보내는 중" : "보내기"}
        </button>
      </form>

      <section aria-labelledby="ask-recent">
        <h2 id="ask-recent">최근 질문</h2>
        <ResultLine
          text={deleted}
          onClear={() => {
            setDeleted(null);
          }}
        />
        {list.isPending ? (
          <Skeleton card />
        ) : list.isError ? (
          <QueryError
            error={list.error}
            onRetry={() => {
              void list.refetch();
            }}
          />
        ) : items.length === 0 ? (
          <div className="empty" data-fb="ask.empty">
            <p>{COPY.none}</p>
          </div>
        ) : (
          <div className="card-stack reveal">
            {items.map((q) => (
              <Link
                key={q.id}
                to={`/ask/${String(q.id)}`}
                className="card ask-row"
                data-fb="ask.row"
              >
                <p className="meta">
                  {q.askedBy} · {whenKo(q.createdAt)}
                </p>
                <p className="ask-preview">{q.bodyPreview}</p>
                <p className="ask-row-state">
                  <span className="badge">{STATUS_LABEL[q.status]}</span>
                  {q.note && <span className="meta ask-bodyfont">{q.note}</span>}
                  {q.level !== undefined && <LevelBadge level={q.level} compact />}
                  {q.redFlag && <span className="badge">{COPY.redBadge}</span>}
                </p>
              </Link>
            ))}
          </div>
        )}
        {list.hasNextPage && (
          <button
            type="button"
            className="btn"
            data-fb="ask.more"
            disabled={list.isFetchingNextPage}
            onClick={() => {
              void list.fetchNextPage();
            }}
          >
            {list.isFetchingNextPage ? "불러오는 중" : "더 보기"}
          </button>
        )}
      </section>
    </Screen>
  );
}
