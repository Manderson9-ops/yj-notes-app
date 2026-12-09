// 화면이 읽는 응답 모양(T-G2). 서버·시험도 같은 정의를 쓴다.
import { z } from "zod";
import {
  EVIDENCE_STATES,
  GAP_KINDS,
  NEED_STATUSES,
  RESEARCH_CODES,
  RESEARCH_STATUSES,
  TOPIC_DOMAINS,
} from "./research-consts";

const domainSchema = z.enum(TOPIC_DOMAINS);
const gapKindSchema = z.enum(GAP_KINDS);

// ── 응답 모양(화면·시험이 쓴다) ─────────────────────────────

export const meSchema = z.object({
  deviceTag: z.string().nullable(),
  admin: z.boolean(),
  enabled: z.boolean(),
});
export type ResearchMe = z.infer<typeof meSchema>;

export const researchBlockSchema = z.object({
  request: z
    .object({
      id: z.number().int(),
      status: z.enum(RESEARCH_STATUSES),
      code: z.enum(RESEARCH_CODES).nullable(),
      createdAt: z.string(),
    })
    .nullable(),
  needs: z.array(
    z.object({ domain: domainSchema, gapKind: gapKindSchema, status: z.enum(NEED_STATUSES) }),
  ),
  found: z.array(
    z.object({
      id: z.number().int(),
      title: z.string(),
      org: z.string(),
      url: z.string(),
      host: z.string(),
      state: z.enum(["unconfirmed", "confirmed"]),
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
      gapKind: gapKindSchema,
      quotes: z.array(z.string()),
      summary: z.string().nullable(),
      status: z.enum(EVIDENCE_STATES),
      fetchedAt: z.string(),
      decidedAt: z.string().nullable(),
      movedAt: z.string().nullable(),
    }),
  ),
});
export type AdminFound = z.infer<typeof adminFoundSchema>;
