// 앱 의견(T-FB1) 입력 스키마·열거값·한도. 서버(server/routes/feedback*.ts)와 화면이 같이 쓴다. 정본: docs/05 「앱 의견」.
// 의견 글(body)·기록자(by)는 S1 이다: 오류·로그에 쓰지 않는다.
import { z } from "zod";
import {
  APP_VERSION_RE,
  BUILD_RE,
  CARD_RE,
  FEEDBACK_BODY_MAX,
  FEEDBACK_CONFIRMS,
  FEEDBACK_ITEM_INDEX_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_SCHEMES,
  FEEDBACK_THEMES,
  FEEDBACK_TRAIL_MAX,
  FEEDBACK_VIEWPORT_H_MAX,
  FEEDBACK_VIEWPORT_H_MIN,
  ISO_24_RE,
  ID_RE,
  ROUTE_RE,
  WONT_REASONS,
  WORKER_STATUSES,
  isAnchorIdFormat,
  type FeedbackConfirm,
  type FeedbackKind,
  type FeedbackScheme,
  type FeedbackStatus,
  type FeedbackTheme,
  type WontReason,
} from "./feedback-enums";
import { isKnownAnchor } from "./feedback-anchors";
import { RECORDERS } from "./recorders";

export * from "./feedback-enums";

/** 제어 문자(줄바꿈 포함)와 보이지 않는 방향·폭 문자. U+200C·U+200D(이모지 결합)는 허용한다. */
const BODY_FORBIDDEN_RE = /[\p{Cc}\u061C\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export const FeedbackKindSchema = z.enum(FEEDBACK_KINDS);
export const RecorderSchema = z.enum(RECORDERS);

export const DeviceIdSchema = z.string().min(1).max(64);

const cutRoute = (s: string): string => {
  const i = s.search(/[?#]/);
  return i < 0 ? s : s.slice(0, i);
};

const AnchorIdSchema = z.string().refine(isAnchorIdFormat);

/** 짚은 곳·화면 상태(T-FB2). 모든 칸이 정규식·열거값·범위 숫자다. 등록표에 있는지는 `sanitizeContext` 가 본다. */
export const FeedbackContextSchema = z.strictObject({
  anchorId: AnchorIdSchema.optional(),
  trail: z.array(AnchorIdSchema).max(FEEDBACK_TRAIL_MAX),
  itemIndex: z.number().int().min(0).max(FEEDBACK_ITEM_INDEX_MAX).optional(),
  theme: z.enum(FEEDBACK_THEMES),
  scheme: z.enum(FEEDBACK_SCHEMES),
  contrast: z.boolean(),
  largeText: z.boolean(),
  viewportH: z.number().int().min(FEEDBACK_VIEWPORT_H_MIN).max(FEEDBACK_VIEWPORT_H_MAX),
});
export type FeedbackContextInput = z.infer<typeof FeedbackContextSchema>;

/** 저장·응답에 쓰는 짚은 곳 값. 아이디는 모두 등록표에 있는 것뿐이다. */
export interface FeedbackContextRecord {
  anchorId: string | null;
  trail: string[];
  itemIndex: number | null;
  theme: FeedbackTheme;
  scheme: FeedbackScheme;
  contrast: boolean;
  largeText: boolean;
  viewportH: number;
  /** 등록표에 없어 버린 아이디 수(짚은 아이디 + 조상). */
  dropped: number;
}

/** 형식이 맞는 `context` 에서 등록표에 없는 아이디를 버린다(`retired` 는 아는 것). 버린 값은 남기지 않고 개수만 센다. */
export function sanitizeContext(c: FeedbackContextInput): FeedbackContextRecord {
  const anchorKnown = c.anchorId !== undefined && isKnownAnchor(c.anchorId);
  const trail = c.trail.filter((id) => isKnownAnchor(id));
  const dropped =
    (c.anchorId !== undefined && !anchorKnown ? 1 : 0) + (c.trail.length - trail.length);
  return {
    anchorId: anchorKnown ? (c.anchorId ?? null) : null,
    trail,
    // 짚은 아이디를 버렸으면 몇 번째라는 값도 뜻이 없다.
    itemIndex: c.anchorId !== undefined && !anchorKnown ? null : (c.itemIndex ?? null),
    theme: c.theme,
    scheme: c.scheme,
    contrast: c.contrast,
    largeText: c.largeText,
    viewportH: c.viewportH,
    dropped,
  };
}

export const FeedbackCreateSchema = z.strictObject({
  kind: FeedbackKindSchema,
  body: z
    .string()
    .trim()
    .min(1)
    .max(FEEDBACK_BODY_MAX)
    .refine((s) => !BODY_FORBIDDEN_RE.test(s)),
  by: RecorderSchema,
  deviceId: DeviceIdSchema,
  route: z.string().max(2000).transform(cutRoute).pipe(z.string().regex(ROUTE_RE)),
  appVersion: z.string().regex(APP_VERSION_RE),
  build: z.string().regex(BUILD_RE),
  viewportW: z.number().int().min(1).max(10_000),
  context: FeedbackContextSchema.optional(),
});
export type FeedbackCreate = z.infer<typeof FeedbackCreateSchema>;

export const FeedbackConfirmSchema = z.strictObject({ confirm: z.enum(FEEDBACK_CONFIRMS) });

export const FeedbackListQuerySchema = z.object({ by: RecorderSchema });

export const FeedbackNoticeQuerySchema = z.object({
  device: DeviceIdSchema,
  by: RecorderSchema.optional(),
});

export const WorkerFeedbackStatusSchema = z
  .strictObject({
    status: z.enum(WORKER_STATUSES),
    wont_reason: z.enum(WONT_REASONS).optional(),
    card: z.string().max(32).regex(CARD_RE).optional(),
  })
  .refine((v) => (v.status === "wont") === (v.wont_reason !== undefined), {
    path: ["wont_reason"],
  });
export type WorkerFeedbackStatusInput = z.infer<typeof WorkerFeedbackStatusSchema>;

/** 워커 커서 쿼리: 두 값을 함께 주거나 함께 뺀다. 어긋나면 400. */
export const WorkerFeedbackCursorSchema = z
  .object({
    after_at: z.string().regex(ISO_24_RE).optional(),
    after_id: z.string().regex(ID_RE).optional(),
  })
  .refine((v) => (v.after_at === undefined) === (v.after_id === undefined));

export const FEEDBACK_ID_RE = ID_RE;

export interface FeedbackListItem {
  id: number;
  kind: FeedbackKind;
  body: string;
  status: FeedbackStatus;
  wontReason: WontReason | null;
  reopenCount: number;
  confirm: FeedbackConfirm | null;
  createdAt: string;
  updatedAt: string;
  /** 짚은 곳 아이디(T-FB2). 화면 상태 행이 없거나 화면 전체면 null. */
  anchorId: string | null;
}

export interface FeedbackNoticeItem {
  id: number;
  kind: FeedbackKind;
  body: string;
  updatedAt: string;
}

export interface WorkerFeedbackItem {
  id: number;
  kind: FeedbackKind;
  body: string;
  route: string;
  appVersion: string;
  build: string;
  viewportW: number;
  status: FeedbackStatus;
  wontReason: WontReason | null;
  card: string | null;
  reopenCount: number;
  confirm: FeedbackConfirm | null;
  createdAt: string;
  updatedAt: string;
  familyAt: string;
  /** 화면 상태 행이 없는 의견(옛 화면이 보낸 것)이면 null. */
  context: FeedbackContextRecord | null;
}

export interface WorkerFeedbackPage {
  items: WorkerFeedbackItem[];
  next: { afterAt: string; afterId: number } | null;
  more: boolean;
}
