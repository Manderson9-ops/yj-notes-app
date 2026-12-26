// 이정표·홈 「오늘」 응답 모양(docs/05 「발달 이정표」). 서버와 화면이 같이 쓴다. 판정 필드는 없다.
import { z } from "zod";

export const ANSWERS = ["seen", "not_yet", "unsure"] as const;
export const answerSchema = z.enum(ANSWERS);
export type Answer = z.infer<typeof answerSchema>;

export const checkSchema = z.object({
  answer: answerSchema,
  recorder: z.string(),
  updatedAt: z.string(),
});
export type Check = z.infer<typeof checkSchema>;

export const milestoneItemSchema = z.object({
  id: z.string(),
  domain: z.string(),
  ageMonth: z.number().int(),
  text: z.string(),
  source: z.object({ name: z.string(), url: z.string().nullable() }),
  check: checkSchema.nullable(),
  candidates: z.array(z.string()),
});
export type MilestoneItem = z.infer<typeof milestoneItemSchema>;

export const milestonesSchema = z.object({
  ageMonths: z.number().int().nullable(),
  noteDate: z.string().nullable(),
  items: z.array(milestoneItemSchema),
});
export type Milestones = z.infer<typeof milestonesSchema>;

export const checkResultSchema = z.object({ check: checkSchema.nullable() });

export const homeTodaySchema = z.object({
  milestone: milestoneItemSchema.nullable(),
  answeredToday: z.boolean(),
  onThisDay: z.object({ date: z.string(), label: z.string(), firstLine: z.string() }).nullable(),
});
export type HomeToday = z.infer<typeof homeTodaySchema>;
