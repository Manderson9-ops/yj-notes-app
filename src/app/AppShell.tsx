import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { NavLink, Outlet, useLocation, useNavigationType, NavigationType } from "react-router-dom";
import type { FbId } from "../../shared/feedback-anchors";
import {
  FeedbackIcon,
  HomeIcon,
  LibraryIcon,
  LogIcon,
  NoteIcon,
  SettingsIcon,
} from "../components/icons";
import { ThemeDecor } from "../components/decor/ThemeDecor";
import { OfflineBanner } from "../components/OfflineBanner";
import { QuietBoundary } from "../components/QuietBoundary";
import type { Picked } from "../features/feedback/context";
import { COPY } from "../lib/feedback/copy";
import { startSegSlide } from "../lib/segSlide";
import { watchTaps } from "../lib/tapGuard";

// 짚기 모드·시트는 처음 누를 때 내려받는다(첫 화면 크기를 지킨다. zod·등록표 이름 맵은 첫 화면 번들 밖: entry-graph.test.ts).
const FeedbackSheet = lazy(() =>
  import("../features/feedback/FeedbackSheet").then((m) => ({ default: m.FeedbackSheet })),
);
// 새 알림장 수 배지는 /overview 를 쓰는 코드(zod 포함)라 처음 화면 번들 밖에서 내려받는다.
const NotesBadge = lazy(() => import("../components/NotesBadge"));
const PinMode = lazy(() =>
  import("../features/feedback/PinMode").then((m) => ({ default: m.PinMode })),
);

const TABS: { to: string; label: string; icon: ReactNode; end: boolean; fb: FbId }[] = [
  { to: "/", label: "홈", icon: <HomeIcon />, end: true, fb: "shell.tabbar.home" },
  { to: "/logs", label: "기록", icon: <LogIcon />, end: false, fb: "shell.tabbar.logs" },
  { to: "/notes", label: "알림장", icon: <NoteIcon />, end: false, fb: "shell.tabbar.notes" },
  { to: "/library", label: "자료", icon: <LibraryIcon />, end: false, fb: "shell.tabbar.library" },
];

type Mode = "off" | "pin" | "sheet";

/** 질문 상세(/ask/숫자)는 아래에 입력 한 줄이 붙으므로 하단 탭을 그리지 않는다(목록으로 가는 길은 화면 안 링크와 메뉴). */
const ASK_DETAIL = /^\/ask\/\d+\/?$/;

export function AppShell() {
  const [mode, setMode] = useState<Mode>("off");
  const [used, setUsed] = useState(false);
  const [pick, setPick] = useState<Picked | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const { pathname, hash } = useLocation();
  const navType = useNavigationType();
  // 새 화면은 맨 위에서 시작한다(뒤로 가기·# 조각·같은 경로의 query 변경은 그대로). 화면들의 자리 복원
  // (useEffect)보다 먼저 돌게 layout 효과로 둔다.
  const lastPath = useRef(pathname);
  useLayoutEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (navType !== NavigationType.Pop && hash === "")
      window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname, hash, navType]);
  const askDetail = ASK_DETAIL.test(pathname);
  // 칩 줄 강조 면 미끄러짐(M36-32)
  useEffect(() => startSegSlide(), []);
  // 앞 화면에서 누른 자리를 다음 화면이 안다(두 번 두드림 지키기).
  useEffect(watchTaps, []);
  // 화면(경로)이 바뀌면 짚기 모드는 끝난다(렌더 중 상태 맞춤).
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    if (mode === "pin") setMode("off");
  }
  // 짚기 모드가 끝난 뒤(덮개의 이벤트 막기가 풀린 뒤)에 버튼으로 포커스를 돌려 준다.
  useEffect(() => {
    if (mode === "off" && refocus.current) {
      refocus.current = false;
      openRef.current?.focus();
    }
  }, [mode]);
  const choose = (p: Picked | null) => {
    setPick(p);
    setUsed(true);
    setMode("sheet");
  };
  const stopPin = useCallback(() => {
    refocus.current = true;
    setMode("off");
  }, []);
  return (
    <div className="shell">
      {mode === "pin" && (
        // 조각을 못 받으면(연결 끊김) 앱 전체가 멈추지 않게 하고, 짚기 모드에 갇히지 않게 끝낸다
        <QuietBoundary onError={stopPin}>
          <Suspense fallback={null}>
            <PinMode onPick={choose} onStop={stopPin} />
          </Suspense>
        </QuietBoundary>
      )}
      <OfflineBanner />
      <header className="shell-header" data-fb="shell">
        <p className="app-title">가족 기록</p>
        <ThemeDecor slot="header" />
        <div className="shell-actions">
          <button
            ref={openRef}
            type="button"
            className="icon-btn"
            aria-label={COPY.btnName}
            data-testid="feedback-open"
            data-fb="shell.header.feedback"
            onClick={() => {
              setPick(null);
              setMode("pin");
            }}
          >
            <FeedbackIcon />
            <span className="fb-label-full" aria-hidden="true">
              {COPY.btnName}
            </span>
            <span className="fb-label-short" aria-hidden="true">
              {COPY.btnShort}
            </span>
          </button>
          <NavLink to="/settings" className="icon-btn" data-fb="shell.header.settings">
            <SettingsIcon />
            <span>설정</span>
          </NavLink>
        </div>
      </header>
      <main className={askDetail ? "shell-main shell-main--ask" : "shell-main"}>
        <Outlet />
      </main>
      {!askDetail && (
        <nav className="tabbar" aria-label="주요 메뉴" data-fb="shell">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.end} className="tab" data-fb={t.fb}>
              {t.icon}
              <span>{t.label}</span>
              <ThemeDecor slot="tab" />
              {t.to === "/notes" && (
                <QuietBoundary>
                  <Suspense fallback={null}>
                    <NotesBadge />
                  </Suspense>
                </QuietBoundary>
              )}
            </NavLink>
          ))}
        </nav>
      )}
      {used && (
        <QuietBoundary
          onError={() => {
            setMode("off");
          }}
        >
          <Suspense fallback={null}>
            <FeedbackSheet
              open={mode === "sheet"}
              pick={pick}
              returnFocus={openRef}
              onRepin={() => {
                setPick(null);
                setMode("pin");
              }}
              onClose={() => {
                setMode("off");
              }}
            />
          </Suspense>
        </QuietBoundary>
      )}
    </div>
  );
}
