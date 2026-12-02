import { lazy, Suspense, useRef, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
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
import { COPY } from "../lib/feedback/copy";

// 시트는 처음 누를 때 내려받는다(첫 화면 크기를 지킨다. zod 는 첫 화면 번들 밖: entry-graph.test.ts).
const FeedbackSheet = lazy(() =>
  import("../features/feedback/FeedbackSheet").then((m) => ({ default: m.FeedbackSheet })),
);

const TABS = [
  { to: "/", label: "홈", icon: <HomeIcon />, end: true },
  { to: "/logs", label: "기록", icon: <LogIcon />, end: false },
  { to: "/notes", label: "알림장", icon: <NoteIcon />, end: false },
  { to: "/library", label: "자료", icon: <LibraryIcon />, end: false },
];

export function AppShell() {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackUsed, setFeedbackUsed] = useState(false);
  const openRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="shell">
      <OfflineBanner />
      <header className="shell-header">
        <p className="app-title">가족 기록</p>
        <ThemeDecor slot="header" />
        <div className="shell-actions">
          <button
            ref={openRef}
            type="button"
            className="icon-btn"
            aria-label={COPY.btnName}
            data-testid="feedback-open"
            onClick={() => {
              setFeedbackUsed(true);
              setFeedbackOpen(true);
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
          <NavLink to="/settings" className="icon-btn">
            <SettingsIcon />
            <span>설정</span>
          </NavLink>
        </div>
      </header>
      <main className="shell-main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="주요 메뉴">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className="tab">
            {t.icon}
            <span>{t.label}</span>
            <ThemeDecor slot="tab" />
          </NavLink>
        ))}
      </nav>
      {feedbackUsed && (
        <Suspense fallback={null}>
          <FeedbackSheet
            open={feedbackOpen}
            returnFocus={openRef}
            onClose={() => {
              setFeedbackOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
