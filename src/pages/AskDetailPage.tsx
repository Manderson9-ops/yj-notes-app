import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavigationType, useNavigate, useNavigationType, useParams } from "react-router-dom";
import { AskDock } from "../components/ask/AskDock";
import { AskThread, type SheetView } from "../components/ask/AskThread";
import AskSheets, { type OpenSheet } from "../components/ask/AskSheets";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Notice } from "../components/Notice";
import { QueryError } from "../components/QueryError";
import { Screen } from "../components/Screen";
import { Skeleton } from "../components/motion";
import { isAdminDevice, useResearchMe } from "../features/research/useResearchMe";
import { ApiError } from "../lib/api";
import { useAskDetail, useDeleteAsk, type AskDetail } from "../lib/ask/api";
import { COPY } from "../lib/ask/copy";
import { isBodyItem, isCardActive, isReplyActive, threadItems } from "../lib/ask/thread";
import type { ShareMode } from "../lib/ask/share";
import { useOverview } from "../lib/notesApi";
import "../styles/notes.css";
import "../styles/ask.css";
import "../styles/ask-thread.css";

export { Progress } from "../components/ask/Waiting";

/** 마지막 본문 항목의 윗줄이 화면 아래 줄(입력 줄) 아래로 밀려 안 보이는가. */
function isBelow(el: HTMLElement | null): boolean {
  if (!el) return false;
  const dock = document.querySelector(".ask-dock")?.getBoundingClientRect().height ?? 64;
  return el.getBoundingClientRect().top > window.innerHeight - dock;
}

/** 마지막 본문 항목이 화면 아래 줄(입력 줄) 위에 보이게 옮긴다. 항목이 화면보다 길면 그 첫 줄이 위에 오게 한다. 부드러운 스크롤은 쓰지 않는다. */
function scrollToLast(el: HTMLElement | null) {
  if (!el) return;
  const dock = document.querySelector(".ask-dock")?.getBoundingClientRect().height ?? 64;
  // 위급이면 붉은 고정 줄이 맨 위를 가린다: 그 높이만큼 아래에 맞춘다
  const bar = document.querySelector(".ask-red-top")?.getBoundingClientRect().height ?? 0;
  const room = window.innerHeight - dock - bar;
  const r = el.getBoundingClientRect();
  const dy = r.height > room ? r.top - bar - 8 : r.bottom - (window.innerHeight - dock);
  if (dy > 0 || r.height > room) window.scrollBy({ top: dy, behavior: "instant" });
}

export default function AskDetailPage() {
  const params = useParams();
  const navigate = useNavigate();
  const id = /^\d{1,9}$/.test(params.id ?? "") ? Number(params.id) : null;
  const detail = useAskDetail(id);
  const overview = useOverview();
  const del = useDeleteAsk();
  const [asking, setAsking] = useState(false);
  const gone = detail.isError && detail.error instanceof ApiError && detail.error.status === 404;

  return (
    <Screen fb="ask-detail">
      <div className="ask-top">
        <Link to="/ask" className="link" data-fb="ask-detail.back">
          물어보기로 돌아가기
        </Link>
        <h1>질문</h1>
      </div>
      {id === null ? (
        <Notice tone="alert">{COPY.notFound}</Notice>
      ) : detail.isPending ? (
        <Skeleton card />
      ) : detail.data === undefined || gone ? (
        // 받아 둔 질문이 있으면 조회가 한 번 실패해도 지우지 않는다. 지워진 질문(404)만 오류를 보인다.
        <QueryError
          error={detail.error}
          onRetry={() => {
            void detail.refetch();
          }}
        />
      ) : (
        <Body
          key={id}
          detail={detail.data}
          medianTotalMs={overview.data?.ask.medianTotalMs7d ?? null}
          checkedAt={detail.dataUpdatedAt}
          onDelete={() => {
            setAsking(true);
          }}
        />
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
  const { status } = detail;
  const me = useResearchMe();
  const admin = isAdminDevice(me.data);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  // 시트 모음은 한 번 열면 닫아도 붙여 둔다(쓰던 글이 남는다)
  const [sheetsUsed, setSheetsUsed] = useState(false);
  const [mode, setMode] = useState<ShareMode>("summary");
  // 시트를 연 때의 찾은 자료 번호: 버린 뒤에도 그 자리에서 다시 근거로 넣을 수 있다
  const [reviewIds, setReviewIds] = useState<readonly number[]>([]);
  // 다시 답변을 요청하면 포커스를 진행 상황으로 옮기고 알린다(알림 칸은 늘 떠 있어야 읽힌다).
  const [announce, setAnnounce] = useState("");
  const progressRef = useRef<HTMLHeadingElement>(null);
  const chatRef = useRef<HTMLHeadingElement>(null);
  const lastRef = useRef<HTMLLIElement>(null);
  const focusPending = useRef(false);
  // 시트에서 다시 답변을 보낸 뒤, 시트가 닫히면 「대화」 제목으로 포커스를 옮긴다
  const focusAfterClose = useRef(false);
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  // 뒤로 가기·새로 고침(POP)으로 이미 내려가 있는 자리는 그대로 둔다. 그 밖(목록에서 눌러 들어옴 등)은 늘 자리를 잡는다.
  const navType = useNavigationType();
  const keepScroll = useRef(navType === NavigationType.Pop && window.scrollY !== 0);
  // 아직 답이 없는 질문을 눌러 들어오면 맨 위부터 보인다
  useLayoutEffect(() => {
    if (!keepScroll.current && status !== "done" && window.scrollY !== 0)
      window.scrollTo({ top: 0, behavior: "instant" });
    // 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const follow = useRef(false);
  useEffect(() => {
    if (focusPending.current && status !== "done") {
      focusPending.current = false;
      progressRef.current?.focus();
    }
  }, [status]);
  // 처음 자리(설계 §8): 화면을 연 때의 첫 데이터에서 한 번만 옮긴다. 기다리다 답이 온 것은 자리를 옮기지 않고, 새로 고침·뒤로 가기·#조각 이동과도 싸우지 않는다.
  useEffect(() => {
    if (status === "done" && window.location.hash === "" && !keepScroll.current)
      scrollToLast(lastRef.current);
    // 처음 한 번만
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 내가 보낸 글만 따라 내려간다: 조회로 온 새 글은 읽던 자리를 옮기지 않고, 안 보이는 곳에 오면 「아래에 새 글이 있어요」만 띄운다
  const bodyItems = threadItems(detail).filter(isBodyItem);
  const bodyCount = bodyItems.length;
  const lastItem = bodyItems.at(-1);
  // 글이 새로 생긴 때만 바뀌는 열쇠(집 PC 가 집어 간 것 같은 진행 단계 변화는 새 글이 아니다)
  const lastKey =
    lastItem === undefined
      ? ""
      : lastItem.kind === "card"
        ? `card-${String(lastItem.card.no)}`
        : lastItem.kind === "turn"
          ? `turn-${String(lastItem.turn.id)}-${String(isReplyActive(lastItem.turn))}-${String(isCardActive(lastItem.turn))}`
          : lastItem.kind;
  const seen = useRef(bodyCount);
  const seenKey = useRef(lastKey);
  const [newBelow, setNewBelow] = useState(false);
  useEffect(() => {
    const grew = bodyCount > seen.current;
    seen.current = bodyCount;
    const changed = lastKey !== seenKey.current;
    seenKey.current = lastKey;
    if (follow.current && grew) {
      follow.current = false;
      scrollToLast(lastRef.current);
      setNewBelow(false);
    } else if (changed) {
      setNewBelow(isBelow(lastRef.current));
    }
  }, [bodyCount, lastKey]);
  useEffect(() => {
    if (!newBelow) return;
    const check = () => {
      if (!isBelow(lastRef.current)) setNewBelow(false);
    };
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, [newBelow]);
  useEffect(() => {
    if (sheet !== null || !focusAfterClose.current) return;
    focusAfterClose.current = false;
    // 시트가 닫히며 브라우저가 포커스를 되돌리는 일이 끝난 다음에 옮긴다
    const t = window.requestAnimationFrame(() => {
      // 옛 서버처럼 질문이 대기로 돌아간 경우는 진행 상황이 포커스를 가져간다(위 효과)
      if (statusRef.current === "done") chatRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(t);
    };
  }, [sheet]);

  // 자료 캡슐의 다시 답변: 포커스·자리는 옮기지 않고 알림과 따라 내려가기만 한다
  const afterCapsuleReask = () => {
    follow.current = true;
    setAnnounce(COPY.reaskSent);
  };
  // 시트의 다시 답변: 시트를 닫고 알린 다음, 닫힌 뒤 「대화」 제목으로 포커스. 옛 서버(질문이 대기로 돌아감)는 위 효과가 진행 상황으로 옮긴다.
  const afterSheetReask = () => {
    focusPending.current = true;
    focusAfterClose.current = true;
    follow.current = true;
    setSheet(null);
    setAnnounce(COPY.reaskSent);
  };
  const open = (view: SheetView, no = 0) => {
    if (view === "review") setReviewIds(detail.research?.found.map((f) => f.id) ?? []);
    setSheetsUsed(true);
    setSheet({ view, no });
  };
  return (
    <>
      <div className="reveal ask-main">
        <p role="status" aria-live="polite" className="sr-only" data-testid="ask-announce">
          {announce}
        </p>
        <AskThread
          detail={detail}
          medianTotalMs={medianTotalMs}
          checkedAt={checkedAt}
          admin={admin}
          onSheet={open}
          onReasked={afterCapsuleReask}
          headingRef={chatRef}
          progressRef={progressRef}
          lastRef={lastRef}
        />
      </div>
      <AskDock
        detail={detail}
        onMenu={() => {
          open("menu");
        }}
        onSent={() => {
          follow.current = true;
        }}
        {...(newBelow
          ? {
              onNewBelow: () => {
                scrollToLast(lastRef.current);
                // 누른 버튼이 사라지므로 포커스를 새 글로 옮긴다
                if (lastRef.current) {
                  lastRef.current.tabIndex = -1;
                  lastRef.current.focus({ preventScroll: true });
                }
                setNewBelow(false);
              },
            }
          : {})}
      />
      {sheetsUsed && (
        <AskSheets
          detail={detail}
          sheet={sheet}
          onSheet={setSheet}
          mode={mode}
          onMode={setMode}
          admin={admin}
          reviewIds={reviewIds}
          onReasked={afterSheetReask}
          onDelete={() => {
            setSheet(null);
            onDelete();
          }}
        />
      )}
    </>
  );
}
