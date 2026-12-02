// 앱 의견(T-FB1) 열거값·한도·정규식. 상대 import 가 없어서 node 로 직접 도는 도구(tools/admin/feedback.ts)도 쓴다.
// 화면·서버는 feedback-schema.ts 로 이 값들을 그대로 가져올 수 있다(다시 내보냄).

export const FEEDBACK_KINDS = ["broken", "awkward", "wish"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_STATUSES = ["new", "queued", "doing", "done", "wont"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

/** 워커가 쓸 수 있는 상태(`new` 는 가족의 「아직 안 돼요」로만 돌아온다). */
export const WORKER_STATUSES = ["queued", "doing", "done", "wont"] as const;
export type WorkerFeedbackStatus = (typeof WORKER_STATUSES)[number];

export const WONT_REASONS = ["dup", "exists", "scope", "later"] as const;
export type WontReason = (typeof WONT_REASONS)[number];

export const FEEDBACK_CONFIRMS = ["ok", "still"] as const;
export type FeedbackConfirm = (typeof FEEDBACK_CONFIRMS)[number];

export const FEEDBACK_BODY_MAX = 280;
export const FEEDBACK_DEVICE_LIMIT_24H = 20;
export const FEEDBACK_TOTAL_LIMIT_24H = 60;
export const FEEDBACK_LIST_LIMIT = 50;
export const FEEDBACK_WORKER_PAGE = 100;
export const FEEDBACK_WORKER_MAX_BYTES = 200_000;
/** 워커 조회는 이 시간보다 오래된 `family_at` 만 준다(쓰기 시각과 저장 순서 어긋남 방지). */
export const FEEDBACK_WORKER_SETTLE_MS = 5_000;

export const CARD_RE = /^T-[A-Z0-9-]+$/;
export const ISO_24_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const ID_RE = /^[0-9]{1,9}$/;
export const ROUTE_RE = /^\/[A-Za-z0-9/_.~%-]{0,199}$/;
export const APP_VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/;
/** 배포 커밋 앞 7자리, 빌드 환경값이 없으면 빈 문자열. */
export const BUILD_RE = /^(?:[0-9a-f]{7})?$/;
