// 저장하지 못한 답이 있으면 어느 화면에서든 한 줄로 알리고 그 항목으로 보낸다.
import { Link, useLocation } from "react-router-dom";
import { useDismiss, useSaveState } from "./api";
import { COPY } from "./copy";
import "./milestones.css";

/** `except`: 화면이 이미 그 항목의 실패를 보이고 있을 때 */
export function UnsavedNotice({ except }: { except?: string | undefined }) {
  const state = useSaveState();
  const dismiss = useDismiss();
  const { pathname } = useLocation();
  const [id, next] = Object.keys(state).filter(
    (k) => k !== except && state[k]?.error !== undefined && !state[k].closed,
  );
  if (id === undefined) return null;
  // 반응의 키는 `note:날짜:기록자`
  const [, date, who] = id.startsWith("note:") ? id.split(":") : [];
  const to = date ? `/notes/${date}` : `/milestones#${encodeURIComponent(id)}`;
  return (
    <p className="ms-error no-print" role="status">
      {COPY.unsaved}
      {who && ` (${who})`} {/* 이미 그 날 화면이면 갈 곳이 없다: 이름을 보고 그 사람 칩을 고른다 */}
      {to !== pathname && (
        <Link to={to} className="link" data-fb="common.milestones.unsaved">
          {date ? COPY.unsavedDayLink : COPY.unsavedLink}
        </Link>
      )}{" "}
      <button
        type="button"
        className="btn ms-bodyfont"
        data-fb="common.milestones.dismiss"
        onClick={() => {
          dismiss(id);
          if (next !== undefined) return;
          // 마지막 알림이면 단추가 사라진다: 초점을 화면 제목으로 옮긴다.
          const title = document.querySelector<HTMLElement>("h1");
          title?.setAttribute("tabindex", "-1");
          title?.focus({ preventScroll: true });
        }}
      >
        {COPY.dismiss}
      </button>
    </p>
  );
}
