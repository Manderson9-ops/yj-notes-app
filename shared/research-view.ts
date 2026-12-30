// 화면이 읽는 응답 모양(T-G2). 서버·시험도 같은 정의를 쓴다.
import { z } from "zod";
import {
  EVIDENCE_STATES,
  GAP_KINDS,
  NEED_STATUSES,
  RESEARCH_CODES,
  RESEARCH_STATUSES,
  TOPIC_DOMAINS,
} from "./research-consts.ts";

const domainSchema = z.enum(TOPIC_DOMAINS);
const gapKindSchema = z.enum(GAP_KINDS);

// ── 응답 모양(화면·시험이 쓴다) ─────────────────────────────

export const meSchema = z.object({
  deviceTag: z.string().nullable(),
  admin: z.boolean(),
  enabled: z.boolean(),
  /** 관리자 기기이고 켜져 있을 때만 [값, 한글 이름] 목록(주소 넣기의 주제 영역 고르기). 아니면 빈 배열. */
  domains: z.array(z.tuple([z.string(), z.string()])),
});
export type ResearchMe = z.infer<typeof meSchema>;

/** GET /api/ask/:id 의 `find`(동시에 찾기, T-K4). 문구는 서버가 만든다. */
export const findBlockSchema = z.object({
  status: z.enum(["searching", "revising", "found", "none", "deferred", "failed"]),
  line: z.string(),
  missing: z.string().nullable(),
  links: z.array(
    z.object({
      url: z.string(),
      title: z.string(),
      org: z.string(),
      host: z.string(),
      tag: z.string(),
    }),
  ),
  places: z.string().nullable(),
  ask: z.string().nullable(),
  updatedAt: z.string(),
});
export type FindBlock = z.infer<typeof findBlockSchema>;

/** GET /api/ask/:id 의 `revisions`(T-K5): 찾은 자료로 고친 답. 문구는 서버가 만든다. */
export const revisionSchema = z.object({
  version: z.number().int(),
  afterTurnId: z.number().int().nullable(),
  lines: z.array(z.string()),
  changed: z.array(z.string()),
  sources: z.array(
    z.object({
      ref: z.string(),
      tag: z.string(),
      /** 관리자가 뺀 자료이거나 숨긴 확인 전 자료면 null(링크를 그리지 않는다). */
      url: z.string().nullable(),
      quote: z.string().nullable(),
    }),
  ),
});
export type Revision = z.infer<typeof revisionSchema>;

export const researchBlockSchema = z.object({
  request: z
    .object({
      id: z.number().int(),
      status: z.enum(RESEARCH_STATUSES),
      code: z.enum(RESEARCH_CODES).nullable(),
      createdAt: z.string(),
      /** 상태 줄에 그대로 보일 정해진 문구(서버가 만든다: 화면 번들을 줄이려는 것). */
      line: z.string(),
    })
    .nullable(),
  needs: z.array(
    z.object({
      domain: domainSchema,
      gapKind: gapKindSchema,
      status: z.enum(NEED_STATUSES),
      /** 「확보할 자료: 영역 · 빈칸 종류 — 상태」 한 줄 전체(서버가 정해진 목록으로 만든다). */
      label: z.string(),
    }),
  ),
  found: z.array(
    z.object({
      id: z.number().int(),
      title: z.string(),
      org: z.string(),
      url: z.string(),
      host: z.string(),
      state: z.enum(["unconfirmed", "confirmed"]),
      /** 꼬리표 문구(RESEARCH_COPY 의 unconfirmed·confirmed). */
      tag: z.string(),
    }),
  ),
  canReask: z.boolean(),
});
export type ResearchBlock = z.infer<typeof researchBlockSchema>;

export const adminFoundSchema = z.object({
  items: z.array(
    z.object({
      id: z.number().int(),
      researchId: z.number().int(),
      url: z.string(),
      host: z.string(),
      title: z.string(),
      org: z.string(),
      domain: domainSchema,
      domainLabel: z.string(),
      gapKind: gapKindSchema,
      quotes: z.array(z.string()),
      summary: z.string().nullable(),
      status: z.enum(EVIDENCE_STATES),
      fetchedAt: z.string(),
      decidedAt: z.string().nullable(),
      movedAt: z.string().nullable(),
      /** 보류 문구(정식 자료와 어긋나 새 답에 쓰지 않는 자료, T-K5). */
      hold: z.string().optional(),
    }),
  ),
});
export type AdminFound = z.infer<typeof adminFoundSchema>;
