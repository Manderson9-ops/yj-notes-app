// 앱 안 자료 찾기(T-G2, ADR-0015)의 공용 정의 한곳 모음: 상수(research-consts)·화면 응답(research-view)·워커 올리기 zod.
// 화면 번들은 zod 가 필요 없는 것만 가져오려고 research-consts·research-view 를 직접 import 한다.
import { z } from "zod";
import { USE_CLASSES } from "./research-hosts.ts";
import {
  GAP_KINDS,
  NEED_STATUSES,
  RESEARCH_CODES,
  RESEARCH_MAX_ATTEMPTS,
  RESEARCH_QUOTES_MAX,
  RESEARCH_NEEDS_MAX,
  RESEARCH_SOURCES_MAX,
  RESEARCH_URL_MAX,
  TOPIC_DOMAINS,
} from "./research-consts.ts";

export * from "./research-consts.ts";
export * from "./research-view.ts";

export const gapKindSchema = z.enum(GAP_KINDS);
export const domainSchema = z.enum(TOPIC_DOMAINS);

const oneLine = (max: number) => z.string().min(1).max(max);

/** 워커가 올리는 출처 하나(서버가 다시 정리·검사한다, docs/04 §3-4 ②). */
export const ResearchSourceSchema = z.strictObject({
  url: oneLine(RESEARCH_URL_MAX),
  title: oneLine(400),
  org: oneLine(200),
  domain: domainSchema,
  gapKind: gapKindSchema,
  quotes: z.array(oneLine(1000)).max(RESEARCH_QUOTES_MAX),
  summary: z.string().max(1000).nullable(),
  /** 워커가 정한 이용 조건 등급. 옛 워커는 보내지 않는다. 서버가 다시 정한다. */
  useClass: z.enum(USE_CLASSES).optional(),
  fetchedAt: z.string().max(40),
});
export type ResearchSource = z.infer<typeof ResearchSourceSchema>;

/** claim 응답의 attempts 를 되돌려 보내면 서버가 이번 시도(와 유효한 리스)에 묶는다. 없으면 옛 워커로 보고 검사하지 않는다. */
const attemptsSchema = z.number().int().min(1).max(RESEARCH_MAX_ATTEMPTS);

export const ResearchFinishSchema = z.strictObject({
  code: z.enum(RESEARCH_CODES),
  domain: domainSchema.optional(),
  gapKind: gapKindSchema.optional(),
  sources: z.array(ResearchSourceSchema).max(RESEARCH_SOURCES_MAX),
  attempts: attemptsSchema.optional(),
});
export type ResearchFinish = z.infer<typeof ResearchFinishSchema>;

// ── 동시에 찾기(T-K4): POST /api/worker/ask/find ─────────────

export const FIND_STATUSES = ["searching", "found", "none", "deferred", "failed"] as const;
export type FindStatus = (typeof FIND_STATUSES)[number];
export const FIND_SOURCES_MAX = 4;
export const FIND_USABLE_MAX = 2;
export const FIND_PLACES_MAX = 5;

export const FindSourceSchema = z.strictObject({
  kind: z.enum(["usable", "seen"]),
  url: oneLine(RESEARCH_URL_MAX),
  title: oneLine(400),
  org: oneLine(200),
  gapKind: gapKindSchema,
  quotes: z.array(oneLine(1000)).max(RESEARCH_QUOTES_MAX),
  summary: z.string().max(1000).nullable(),
  useClass: z.enum(USE_CLASSES).optional(),
  fetchedAt: z.string().max(40),
});
export type FindSource = z.infer<typeof FindSourceSchema>;

export const FindReportSchema = z
  .strictObject({
    questionId: z.number().int().positive().max(999_999_999),
    turnId: z.number().int().min(0).max(999_999_999),
    // check 는 상태가 아니라 「이 질문에 아직 찾아도 되는가」를 묻는 것이다(서버는 아무것도 쓰지 않는다)
    status: z.enum([...FIND_STATUSES, "check"]),
    code: z.string().regex(/^[a-z0-9_]{1,40}$/),
    domain: domainSchema,
    missing: z.array(gapKindSchema).max(6),
    places: z.array(oneLine(253)).max(FIND_PLACES_MAX),
    sources: z.array(FindSourceSchema).max(FIND_SOURCES_MAX),
    /** 찾은 자료로 답을 고칠 수 있는가(T-K5, `found` 에만). 없으면 고쳐 쓰기를 만들지 않는다. */
    revise: z.enum(["yes", "no"]).optional(),
  })
  .superRefine((v, ctx) => {
    const kinds = v.sources.map((s) => s.kind);
    const usable = kinds.filter((k) => k === "usable").length;
    const ok =
      v.status === "found"
        ? usable === kinds.length && usable >= 1 && usable <= FIND_USABLE_MAX
        : v.status === "none"
          ? usable === 0
          : kinds.length === 0;
    if (!ok) ctx.addIssue({ code: "custom", message: "sources" });
    if (v.revise !== undefined && v.status !== "found")
      ctx.addIssue({ code: "custom", message: "revise" });
  });
export type FindReport = z.infer<typeof FindReportSchema>;

// ── 찾은 자료로 답 고치기(T-K5): /api/worker/ask/revise ─────

export const REVISE_MAX_ATTEMPTS = 3;
export const HOLD_CODES = ["earlier_consult", "conflict"] as const;
export type HoldCode = (typeof HOLD_CODES)[number];

export const ReviseProgressSchema = z.strictObject({
  attempts: z.number().int().min(1).max(REVISE_MAX_ATTEMPTS),
});

export const ReviseSourceSchema = z.strictObject({
  ref: oneLine(120),
  org: oneLine(200),
  url: oneLine(RESEARCH_URL_MAX),
  grade: z.enum(USE_CLASSES),
  /** brief = 글을 저장하지 않는 자료(근거 줄에만). */
  use: z.enum(["basis", "brief"]),
  quote: z.string().max(1000).nullable(),
});
export type ReviseSource = z.infer<typeof ReviseSourceSchema>;

export const ReviseFinishSchema = z.strictObject({
  attempts: z.number().int().min(1).max(REVISE_MAX_ATTEMPTS),
  result: z.enum(["revised", "kept", "failed", "release"]),
  code: z.string().regex(/^[a-z0-9_]{1,40}$/),
  /** 모양은 서버가 AnswerSchema 로 따로 본다(틀리면 failed 규칙). */
  answer: z.unknown().optional(),
  model: z.string().min(1).max(80).optional(),
  workMs: z.number().int().min(0).max(3_600_000).optional(),
  sources: z.array(ReviseSourceSchema).max(2).optional(),
  holds: z
    .array(z.strictObject({ url: oneLine(RESEARCH_URL_MAX), code: z.enum(HOLD_CODES) }))
    .max(2),
});
export type ReviseFinish = z.infer<typeof ReviseFinishSchema>;

/** claim 응답. 본문이 들어 있으니 로그에 쓰지 않는다. */
export const reviseClaimSchema = z.object({
  id: z.number().int(),
  attempts: z.number().int(),
  questionId: z.number().int(),
  turnId: z.number().int(),
  baseVersion: z.number().int(),
  question: z.object({ body: z.string(), askedBy: z.string() }),
  turnBody: z.string().nullable(),
  answer: z.unknown(),
  /** 관리자가 「버리기」한 주소: 고쳐 쓰기에 쓰지 않는다. */
  discarded: z.array(z.string()).default([]),
  /** 앞 판의 출처(ref·주소): 주소가 같을 때만 같은 ref 를 쓴다. */
  known: z.array(z.object({ ref: z.string(), url: z.string() })).default([]),
});
export type ReviseClaim = z.infer<typeof reviseClaimSchema>;

export const ResearchProgressSchema = z.strictObject({ attempts: attemptsSchema.optional() });

export const NeedItemSchema = z.strictObject({
  questionId: z.number().int().positive().max(999_999_999),
  domain: domainSchema,
  gapKind: gapKindSchema,
  status: z.enum(NEED_STATUSES),
});
export const NeedsUploadSchema = z.strictObject({
  items: z.array(NeedItemSchema).min(1).max(RESEARCH_NEEDS_MAX),
});
export type NeedItem = z.infer<typeof NeedItemSchema>;

export const DecisionSchema = z.strictObject({ decision: z.enum(["confirm", "discard"]) });
export const ByUrlSchema = z.strictObject({
  url: z.string().min(12).max(RESEARCH_URL_MAX),
  domain: domainSchema,
});
export const CreateResearchSchema = z.strictObject({});

/** 워커가 받는 확인된 자료(미러 파일 한 줄). */
export const approvedItemSchema = z.strictObject({
  id: z.number().int(),
  url: z.string(),
  title: z.string(),
  org: z.string(),
  domain: domainSchema,
  gapKind: gapKindSchema,
  quotes: z.array(z.string()).max(RESEARCH_QUOTES_MAX),
  decidedAt: z.string().nullable(),
});
export const approvedResponseSchema = z.strictObject({
  enabled: z.boolean(),
  items: z.array(approvedItemSchema),
  /** 관리자가 「버리기」한 주소(`?discarded=1` 로 물을 때만). */
  discarded: z.array(z.string()).optional(),
});
export type ApprovedItem = z.infer<typeof approvedItemSchema>;
