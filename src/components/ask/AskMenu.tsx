// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { Link } from "react-router-dom";
import type { AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { isCrisisAnswer, isUrgent } from "../../lib/ask/thread";
import { ChevronIcon } from "../icons";
import type { SheetView } from "./AskThread";

/** 메뉴에 나올 항목(설계 §6 표의 조건). 순수 계산이라 시험이 직접 본다. */
export function menuViews(detail: AskDetail, admin: boolean): SheetView[] {
  const done = detail.status === "done";
  const views: SheetView[] = [];
  if (done) views.push("memo");
  if (detail.history.length > 0) views.push("old");
  if (detail.answer && !isCrisisAnswer(detail)) views.push("vote");
  views.push("instant");
  if (admin && done && !isUrgent(detail) && (detail.research?.found.length ?? 0) > 0)
    views.push("review");
  return views;
}

const NAMES: Partial<Record<SheetView, string>> = {
  memo: COPY.menuMemo,
  old: COPY.menuOld,
  vote: COPY.menuVote,
  instant: COPY.menuInstant,
  review: COPY.menuReview,
};

/** 메뉴 시트의 내용: 항목을 누르면 그 일만 있는 시트로 바뀐다. */
export function AskMenu({
  detail,
  admin,
  onPick,
  onDelete,
}: {
  detail: AskDetail;
  admin: boolean;
  onPick: (v: SheetView) => void;
  onDelete: () => void;
}) {
  return (
    <ul className="ask-menu">
      {menuViews(detail, admin).map((v) => (
        <li key={v}>
          <button
            type="button"
            className="menu-item"
            data-fb="ask-detail.menu.item"
            onClick={() => {
              onPick(v);
            }}
          >
            <span>{NAMES[v]}</span>
            <ChevronIcon />
          </button>
        </li>
      ))}
      <li>
        <Link to="/ask" className="menu-item" data-fb="ask-detail.menu.item">
          <span>{COPY.menuList}</span>
        </Link>
      </li>
      <li>
        <button type="button" className="menu-item" data-fb="ask-detail.delete" onClick={onDelete}>
          <span>{COPY.menuDelete}</span>
        </button>
      </li>
    </ul>
  );
}
