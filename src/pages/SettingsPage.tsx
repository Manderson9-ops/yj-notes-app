import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { FeedbackLine } from "../components/ask/FeedbackLine";
import { FeedbackSettings } from "../features/feedback/FeedbackSettings";
import { DeviceTagLine, FoundSettings } from "../features/research/FoundSettings";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Screen } from "../components/Screen";
import { SchemePicker } from "../components/SchemePicker";
import { TextSettings } from "../components/TextSettings";
import { ThemePicker } from "../components/ThemePicker";
import { api } from "../lib/api";
import { formatYmdKo, seoulDateOf } from "../lib/dateFormat";
import { useOverview } from "../lib/notesApi";
import { clearQueue, unsentCounts } from "../lib/logs/queue";
import { syncSettingsParts, type SyncInfo } from "../lib/syncText";
import { handleUnauthorized } from "../lib/queryClient";

function SyncLine({ sync, now }: { sync: SyncInfo; now: number }) {
  const p = syncSettingsParts(sync, now);
  return (
    <p className="muted" data-testid="sync-line">
      {p.head}
      {p.day && (
        <>
          {" "}
          <span className="nowrap">{p.day}</span>
        </>
      )}
      {p.rest}
      {p.alert && (
        <>
          {" "}
          <span className="nowrap">{p.alert}</span>
        </>
      )}
    </p>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const [now] = useState(() => Date.now());
  const overview = useOverview();
  const lastLock = overview.data?.security.lastGlobalLockAt ?? null;
  const failures7d = overview.data?.security.failures7d ?? 0;
  const askVotes = overview.data?.ask.feedback7d;
  const logout = useMutation({
    mutationFn: () => api("DELETE", "/session"),
    onSettled: () => {
      handleUnauthorized(qc);
    },
  });

  // 보내지 않은 기록이 이 기기에 있으면 로그아웃 전에 물어본다(남겨 두면 다시 로그인할 때 보낸다).
  const [unsent, setUnsent] = useState<{ pending: number; failed: number } | null>(null);
  const askLogout = async () => {
    const c = await unsentCounts();
    const total = c.pending + c.failed;
    if (total === 0) logout.mutate();
    else setUnsent({ pending: c.pending, failed: c.failed });
  };

  return (
    <Screen fb="settings">
      <h1>설정</h1>
      <section className="settings-section" aria-labelledby="set-theme" data-fb="settings.theme">
        <h2 id="set-theme">화면 테마</h2>
        <ThemePicker />
      </section>
      <section className="settings-section" aria-labelledby="set-scheme" data-fb="settings.scheme">
        <h2 id="set-scheme">화면 밝기</h2>
        <SchemePicker />
      </section>
      <section className="settings-section" aria-labelledby="set-text" data-fb="settings.text">
        <h2 id="set-text">글자·선명도</h2>
        <TextSettings />
      </section>
      <section className="settings-section">
        <button
          type="button"
          className="btn"
          data-fb="settings.logout"
          disabled={logout.isPending}
          onClick={() => {
            void askLogout();
          }}
        >
          {logout.isPending ? "로그아웃하는 중" : "이 기기 로그아웃"}
        </button>
      </section>
      {(lastLock !== null || failures7d > 0) && (
        <section
          className="settings-section"
          aria-labelledby="set-security"
          data-fb="settings.security"
        >
          <h2 id="set-security">보안</h2>
          {lastLock !== null && (
            <p className="muted" data-testid="last-global-lock">
              최근 전체 잠금: {formatYmdKo(seoulDateOf(lastLock))}
            </p>
          )}
          <p className="muted" data-testid="pin-failures-7d">
            최근 7일 PIN 실패: {failures7d}회
          </p>
        </section>
      )}
      {overview.data && overview.data.sync.state !== "none" && (
        <section className="settings-section" aria-labelledby="set-sync" data-fb="settings.sync">
          <h2 id="set-sync">자동 업데이트</h2>
          <SyncLine sync={overview.data.sync} now={now} />
        </section>
      )}
      {askVotes && (
        <section className="settings-section" aria-labelledby="set-ask" data-fb="settings.ask">
          <h2 id="set-ask">물어보기</h2>
          <FeedbackLine up={askVotes.up} down={askVotes.down} notes={askVotes.notes} />
        </section>
      )}
      <FoundSettings />
      <FeedbackSettings />
      <section className="settings-section" aria-labelledby="set-more">
        <h2 id="set-more">더 보기</h2>
        <Link className="link" to="/settings/design" data-fb="settings.design">
          디자인 미리보기
        </Link>
      </section>
      <p className="app-version" data-fb="settings.version">
        앱 버전 {__APP_VERSION__}
      </p>
      <DeviceTagLine />
      <ConfirmDialog
        open={unsent !== null}
        title="보내지 않은 기록이 있어요"
        confirmLabel="지우고 로그아웃"
        secondaryLabel="남겨 두고 로그아웃"
        cancelLabel="취소"
        busy={logout.isPending}
        busyLabel="로그아웃하는 중"
        onCancel={() => {
          setUnsent(null);
        }}
        onSecondary={() => {
          setUnsent(null);
          logout.mutate();
        }}
        onConfirm={() => {
          void clearQueue().then(() => {
            setUnsent(null);
            logout.mutate();
          });
        }}
      >
        <p>
          이 기기에 보내지 않은 기록이 {String((unsent?.pending ?? 0) + (unsent?.failed ?? 0))}건
          있어요.
        </p>
        {(unsent?.pending ?? 0) > 0 && (
          <p>{String(unsent?.pending ?? 0)}건은 남겨 두면 다시 로그인할 때 보내요.</p>
        )}
        {(unsent?.failed ?? 0) > 0 && (
          <>
            <p>{String(unsent?.failed ?? 0)}건은 보내지 못했어요.</p>
            <p>남겨 두면 기록 화면에서 볼 수 있어요.</p>
          </>
        )}
        <p>지우면 되돌릴 수 없어요.</p>
      </ConfirmDialog>
    </Screen>
  );
}
