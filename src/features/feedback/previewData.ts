// font-subset: skip (시안용 합성 글: 본문 글꼴만 쓴다 — tools/fonts/collect.ts)
import type { FeedbackItem } from "./api";

const base = {
  reopenCount: 0,
  confirm: null,
  createdAt: "2020-01-12T03:00:00.000Z",
  updatedAt: "2020-01-12T03:00:00.000Z",
  anchorId: null,
} as const;

export const PREVIEW_FEEDBACK: FeedbackItem[] = [
  {
    ...base,
    id: 1,
    kind: "awkward",
    body: "목록 글자가 작게 보여요 (예시)",
    anchorId: "notes.search.input",
    status: "new",
    wontReason: null,
  },
  {
    ...base,
    id: 2,
    kind: "broken",
    body: "저장 단추가 한 번에 안 눌렸어요 (예시)",
    status: "done",
    wontReason: null,
  },
  {
    ...base,
    id: 3,
    kind: "wish",
    body: "소리로 읽어 주면 좋겠어요 (예시)",
    status: "wont",
    wontReason: "later",
  },
];

export const PREVIEW_NOTICE = {
  kind: "broken",
  body: "저장 단추가 한 번에 안 눌렸어요 (예시)",
} as const;
