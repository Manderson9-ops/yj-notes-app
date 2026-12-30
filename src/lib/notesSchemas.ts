// 알림장·홈 API 응답 스키마 (docs/05). 서버(server/routes)·mock·화면이 같은 정의를 쓴다.
// Shared by the server routes, the mock API and the UI. Depends on zod only.
import { z } from "zod";

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const dateString = z.string().regex(DATE_RE);

export const NOTES_QUERY_MAX = 40;
export const NOTES_LIMIT_DEFAULT = 20;
export const NOTES_LIMIT_MAX = 50;

/** GET /notes 쿼리. 빈 문자열은 "없음" 으로 본다. */
export const notesQuerySchema = z.object({
  q: z.string().trim().max(NOTES_QUERY_MAX).optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  class: z.string().max(40).optional(),
  cursor: dateString.optional(),
  limit: z.coerce.number().int().min(1).max(NOTES_LIMIT_MAX).default(NOTES_LIMIT_DEFAULT),
});

/** 일치 발췌: text 안의 [start, end) 구간(UTF-16 코드 단위)이 검색어와 일치한다. */
export const noteHitSchema = z.object({
  source: z.enum(["body", "comment"]),
  text: z.string(),
  ranges: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])),
  /** 발췌 앞/뒤가 잘렸으면 true (화면이 … 를 붙인다) */
  cutStart: z.boolean(),
  cutEnd: z.boolean(),
});
export type NoteHit = z.infer<typeof noteHitSchema>;

export const noteListItemSchema = z.object({
  date: dateString,
  class: z.string(),
  ageMonths: z.number().int(),
  nReports: z.number().int(),
  nComments: z.number().int(),
  firstLine: z.string(),
  hit: noteHitSchema.optional(),
});
export type NoteListItem = z.infer<typeof noteListItemSchema>;

export const notesListSchema = z.object({
  items: z.array(noteListItemSchema),
  nextCursor: dateString.nullable(),
});
export type NotesList = z.infer<typeof notesListSchema>;

export const noteCommentSchema = z.object({
  id: z.number().int(),
  who: z.enum(["parent", "teacher"]),
  postedAt: z.string(),
  body: z.string(),
});
export type NoteComment = z.infer<typeof noteCommentSchema>;

export const noteReportSchema = z.object({
  reportId: z.number().int(),
  authorRole: z.string(),
  direction: z.enum(["to_home", "to_center"]),
  weather: z.string().nullable(),
  postedAt: z.string(),
  body: z.string(),
  comments: z.array(noteCommentSchema),
});
export type NoteReport = z.infer<typeof noteReportSchema>;

export const REACTION_NOTE_MAX = 200;

/** 이 날 글에서 낱말이 비슷해 고른 이정표 후보(확인이 아니다). */
export const noteMilestoneSchema = z.object({
  id: z.string(),
  text: z.string(),
  ageMonth: z.number().int(),
});
export type NoteMilestone = z.infer<typeof noteMilestoneSchema>;

export const noteReactionSchema = z.object({
  recorder: z.string(),
  note: z.string().nullable(),
  updatedAt: z.string(),
});
export type NoteReaction = z.infer<typeof noteReactionSchema>;

export const noteDaySchema = z.object({
  date: dateString,
  class: z.string(),
  ageMonths: z.number().int(),
  items: z.array(noteReportSchema),
  /** 바로 이전(더 오래된) 알림장 날짜. 없으면 null */
  prev: dateString.nullable(),
  /** 바로 다음(더 최근) 알림장 날짜. 없으면 null */
  next: dateString.nullable(),
  /** T-U1. 옛 서버 응답에는 없다. */
  milestones: z.array(noteMilestoneSchema).default([]),
  reactions: z.array(noteReactionSchema).default([]),
});
export type NoteDay = z.infer<typeof noteDaySchema>;

export const overviewSchema = z.object({
  noteDays: z.number().int(),
  reports: z.number().int(),
  comments: z.number().int(),
  range: z.object({ from: dateString, to: dateString }).nullable(),
  /** R1-6: 가장 최근 적재 실행 상태. running=갱신 중, failed=마지막 갱신 실패. */
  ingestState: z.enum(["idle", "running", "failed"]),
  /** T-S1: 알림장 자동 업데이트 상태(서버 판정). 없으면 none. */
  sync: z
    .object({
      state: z.enum(["none", "ok", "running", "failed", "missed", "stuck"]),
      lastOkAt: z.string().nullable(),
      lastAttemptAt: z.string().nullable(),
      lastAttemptReceivedAt: z.string().nullable().default(null),
      newReports: z.number().int(),
      lastNoteDate: z.string().nullable(),
      code: z.string().nullable(),
    })
    .default({
      state: "none",
      lastOkAt: null,
      lastAttemptAt: null,
      lastAttemptReceivedAt: null,
      newReports: 0,
      lastNoteDate: null,
      code: null,
    }),
  /** R1-3: 마지막 전체 잠금(ISO, UTC). 없으면 null. */
  security: z.object({
    lastGlobalLockAt: z.string().nullable(),
    /** R2-1: 최근 7일 PIN 실패 횟수. */
    failures7d: z.number().int(),
  }),
  lastIngest: z
    .object({ at: z.string(), status: z.enum(["ok", "failed", "running"]), commit: z.string() })
    .nullable(),
  /** T-Q 물어보기: 답 기다리는 질문 수, 집 PC 워커 상태(2분 안에 신호가 있으면 online), 최근 7일 답 걸린 시간 중앙값(ms). */
  ask: z.object({
    pending: z.number().int(),
    worker: z.object({ online: z.boolean(), seenAt: z.string().nullable() }),
    medianTotalMs7d: z.number().int().nullable(),
    /** 위급 후속의 카드를 끝내 만들지 못한 턴 수(삭제 안 된 질문). 0보다 크면 홈에 경고 한 줄. 옛 서버 응답에는 없다. */
    redUnhandled: z.number().int().default(0),
    /** 최근 7일 가족 의견 수(표 · 메모). */
    feedback7d: z
      .object({ up: z.number().int(), down: z.number().int(), notes: z.number().int() })
      .optional(),
  }),
  /** T-FB1: 앱 의견 중 status="new" 수 / 그중 kind="broken" 수(숫자만). 옛 서버 응답에는 없다. */
  feedback: z
    .object({ new: z.number().int(), broken: z.number().int() })
    .default({ new: 0, broken: 0 }),
  milestones: z.object({ observed: z.number().int(), unobserved: z.number().int() }),
  recentNotes: z.array(
    z.object({
      date: dateString,
      ageMonths: z.number().int(),
      firstLine: z.string(),
      nComments: z.number().int(),
    }),
  ),
  recentLogs: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      typeLabel: z.string(),
      occurredOn: dateString,
      recorder: z.string(),
      note: z.string().nullable(),
    }),
  ),
});
export type Overview = z.infer<typeof overviewSchema>;
