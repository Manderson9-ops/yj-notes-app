// 저장하지 못한 답이 있으면 어느 화면에서든 한 줄로 알리고 그 항목으로 보낸다.
import { Link } from "react-router-dom";
import { useSaveState } from "./api";
import { COPY } from "./copy";

/** `except`: 화면이 이미 그 항목의 실패를 보이고 있을 때 */
export function UnsavedNotice({ except }: { except?: string | undefined }) {
  const state = useSaveState();
  const id = Object.keys(state).find((k) => k !== except && state[k]?.error !== undefined);
  if (id === undefined) return null;
  // 반응의 키는 `note:날짜:기록자`
  const date = id.startsWith("note:") ? id.split(":")[1] : undefined;
  return (
    <p className="ms-error no-print" role="status">
      {COPY.unsaved}{" "}
      <Link
        to={date ? `/notes/${date}` : `/milestones#${encodeURIComponent(id)}`}
        className="link"
        data-fb="common.milestones.unsaved"
      >
        {date ? COPY.unsavedDayLink : COPY.unsavedLink}
      </Link>
    </p>
  );
}
