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

// ── 짚은 곳·화면 상태(T-FB2, docs/05 「짚은 곳·화면 상태」, ADR-0013) ──
/** 의견에 붙는 테마 id. `src/lib/theme.ts` 의 `THEMES` id 와 같아야 한다(단위 시험이 묶는다). */
export const FEEDBACK_THEMES = ["basic", "crayon", "forest"] as const;
export type FeedbackTheme = (typeof FEEDBACK_THEMES)[number];

export const FEEDBACK_SCHEMES = ["light", "dark"] as const;
export type FeedbackScheme = (typeof FEEDBACK_SCHEMES)[number];

/** 화면 아이디(라우트마다 하나, 점 없음). */
export const SCREEN_ID_RE = /^[a-z][a-z0-9-]{0,23}$/;
/** 요소 아이디: 첫 마디는 화면 아이디, 점 1~4개. 정규식만으로 124자 이하가 된다. */
export const ELEMENT_ID_RE = /^[a-z][a-z0-9-]{0,23}(?:\.[a-z0-9-]{1,24}){1,4}$/;
export const FEEDBACK_ANCHOR_ID_MAX = 124;

/** 화면 아이디나 요소 아이디 형식인지(등록표에 있는지는 보지 않는다). */
export function isAnchorIdFormat(id: string): boolean {
  return id.length <= FEEDBACK_ANCHOR_ID_MAX && (SCREEN_ID_RE.test(id) || ELEMENT_ID_RE.test(id));
}

export const FEEDBACK_TRAIL_MAX = 4;
export const FEEDBACK_ITEM_INDEX_MAX = 999;
export const FEEDBACK_VIEWPORT_H_MIN = 1;
export const FEEDBACK_VIEWPORT_H_MAX = 10_000;
/** 서버가 버릴 수 있는 아이디 수: 짚은 아이디 1 + 조상 4. */
export const FEEDBACK_DROPPED_MAX = 5;
