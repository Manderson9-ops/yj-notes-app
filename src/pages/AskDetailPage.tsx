import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavigationType, useNavigate, useNavigationType, useParams } from "react-router-dom";
import { AskDock } from "../components/ask/AskDock";
import { AskThread, type SheetView } from "../components/ask/AskThread";
import type { OpenSheet } from "../components/ask/AskSheets";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Notice } from "../components/Notice";
import { QueryError } from "../components/QueryError";
import { Screen } from "../components/Screen";
import { Skeleton } from "../components/motion";
import { isAdminDevice, useResearchMe } from "../features/research/useResearchMe";
import { useAskDetail, useDeleteAsk, type AskDetail } from "../lib/ask/api";
import { COPY } from "../lib/ask/copy";
import { isBodyItem, threadItems } from "../lib/ask/thread";
import type { ShareMode } from "../lib/ask/share";
import { useOverview } from "../lib/notesApi";
import "../styles/notes.css";
import "../styles/ask.css";
import "../styles/ask-thread.css";

export { Progress } from "../components/ask/Waiting";

// 시트 모음은 처음 누를 때 내려받는다(첫 화면 크기를 지킨다)
const AskSheets = lazy(() => import("../components/ask/AskSheets"));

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
      ) : detail.isError ? (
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
  const placed = useRef(false);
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
  // 처음 자리(설계 §8): 상세가 처음 done 으로 들어온 한 번만 옮긴다. 이미 움직인 자리(새로 고침·뒤로 가기)나 #조각 이동과는 싸우지 않는다.
  useEffect(() => {
    if (placed.current || status !== "done") return;
    placed.current = true;
    if (window.location.hash === "" && !keepScroll.current) scrollToLast(lastRef.current);
  }, [status]);
  // 내가 보낸 글만 따라 내려간다: 조회로 온 새 글은 읽던 자리를 옮기지 않는다
  const bodyCount = threadItems(detail).filter(isBodyItem).length;
  const seen = useRef(bodyCount);
  useEffect(() => {
    if (follow.current && bodyCount > seen.current) {
      follow.current = false;
      scrollToLast(lastRef.current);
    }
    seen.current = bodyCount;
  }, [bodyCount]);

  const afterReask = () => {
    // 새 서버: 질문은 done 으로 남고 대화에 다시 답변 턴이 생긴다 → 포커스를 대화로. 옛 서버(질문이 대기로 돌아감)는 위 효과가 진행 상황으로 옮긴다.
    focusPending.current = true;
    follow.current = true;
    setSheet(null);
    setAnnounce(COPY.reaskSent);
    chatRef.current?.focus();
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
          onReasked={afterReask}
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
      />
      {sheetsUsed && (
        <Suspense fallback={null}>
          <AskSheets
            detail={detail}
            sheet={sheet}
            onSheet={setSheet}
            mode={mode}
            onMode={setMode}
            admin={admin}
            reviewIds={reviewIds}
            onReasked={afterReask}
            onDelete={() => {
              setSheet(null);
              onDelete();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
