// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// S91 디자인 미리보기용 합성 상세(집 PC 상태 구역이 읽는 필드만). 시각은 고정한 합성 「지금」 기준으로 몇 분 전.
import type { AskDetail } from "../lib/ask/api";

/** 합성 「지금」(2020-01-15 14:00 한국 시간): 미리보기가 언제 열어도 같은 글이 나오게 구역의 시계를 이 값에 고정한다. */
export const PREVIEW_NOW = Date.parse("2020-01-15T05:00:00.000Z");

const ago = (now: number, ms: number): string => new Date(now - ms).toISOString();
const MIN = 60_000;

type WorkerFields = Pick<
  AskDetail,
  "status" | "workerOnline" | "workerSeenAt" | "claimedAt" | "waitSince" | "progressAt"
>;

/** 구역이 읽는 필드만 합성하고, 나머지 상세 필드는 읽지 않으므로 형만 맞춘다. */
function asDetail(f: WorkerFields): AskDetail {
  return f as AskDetail;
}

export const previewWorkerCases = (now: number) =>
  [
    {
      name: "대기 · 켜짐",
      detail: asDetail({
        status: "pending",
        workerOnline: true,
        workerSeenAt: ago(now, MIN),
        claimedAt: null,
        waitSince: ago(now, 4 * MIN),
        progressAt: null,
      }),
    },
    {
      name: "대기 · 꺼짐",
      detail: asDetail({
        status: "pending",
        workerOnline: false,
        workerSeenAt: ago(now, 12 * 60 * MIN),
        claimedAt: null,
        waitSince: ago(now, 13 * 60 * MIN),
        progressAt: null,
      }),
    },
    {
      name: "작업 중",
      detail: asDetail({
        status: "answering",
        workerOnline: true,
        workerSeenAt: ago(now, 3 * MIN),
        claimedAt: ago(now, 2 * MIN),
        waitSince: ago(now, 5 * MIN),
        progressAt: ago(now, MIN),
      }),
    },
    {
      name: "작업 중 · 꺼짐",
      detail: asDetail({
        status: "reviewing",
        workerOnline: false,
        workerSeenAt: ago(now, 9 * MIN),
        claimedAt: ago(now, 15 * MIN),
        waitSince: ago(now, 20 * MIN),
        progressAt: ago(now, 8 * MIN),
      }),
    },
  ] as const;
