// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { COPY } from "../../lib/ask/copy";

/** 아직 확인하지 않은 자료가 보이는 목록 바로 아래의 설명 한 줄. */
export function UnreadNote() {
  return (
    <p className="meta" data-testid="ask-unread-note">
      {COPY.srcOfficial} {COPY.srcUnread1} {COPY.srcUnread2}
    </p>
  );
}
