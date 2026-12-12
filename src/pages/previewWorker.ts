// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import type { AskDetail } from "../lib/ask/api";

/** S91 미리보기의 합성 「지금」(2020-01-15 14:00 한국 시간): 언제 열어도 같은 글이 나오게 구역의 시계를 고정한다. */
export const PREVIEW_NOW = Date.parse("2020-01-15T05:00:00.000Z");

const at = (min: number): string => new Date(PREVIEW_NOW - min * 60_000).toISOString();
// 구역이 읽는 필드만 합성한다(나머지 상세 필드는 읽지 않는다)
const mk = (f: Partial<AskDetail>) => ({ claimedAt: null, progressAt: null, ...f }) as AskDetail;

export const PREVIEW_WORKER = [
  [
    "대기 · 꺼짐",
    mk({ status: "pending", workerOnline: false, workerSeenAt: at(720), waitSince: at(780) }),
  ],
  ["대기 · 켜짐", mk({ status: "pending", workerOnline: true, waitSince: at(4) })],
  ["작업 중", mk({ status: "answering", workerOnline: true, claimedAt: at(2), progressAt: at(1) })],
] as const;
