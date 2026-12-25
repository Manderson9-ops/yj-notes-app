// 찾은 자료로 답 고치기(T-K5)의 모델 출력 둘: 고쳐 쓴 초안과 문장별 검토. --json-schema 와 받기 검사가 같은 모양이다.
import { z } from "zod";

const uses = z.array(z.string()).default([]);
const linked = z
  .object({ text: z.string().min(1), uses })
  .nullable()
  .default(null);

const draftShape = z.object({
  tryNow: z
    .array(
      z.object({
        slot: z.number().int(),
        action: z.string().min(1),
        say: z.string().nullable().default(null),
        source: z.string(),
      }),
    )
    .default([]),
  avoid: z.array(z.object({ text: z.string().min(1), source: z.string() })).default([]),
  upIf: z.array(z.object({ text: z.string().min(1), source: z.string() })).default([]),
  evidence: z.array(z.object({ source: z.string(), point: z.string().min(1) })).default([]),
  level: z.number().int().nullable().default(null),
  summary: linked,
  levelReason: linked,
  observe: z
    .object({ what: z.string().min(1), howLong: z.string().min(1), how: z.string().min(1), uses })
    .nullable()
    .default(null),
  downIf: z
    .object({ items: z.array(z.string().min(1)).min(1), uses })
    .nullable()
    .default(null),
  forAsker: linked,
  limits: linked,
});

/**
 * 같은 자리(`slot`)를 두 번 낸 할 일은 모두 버린다. 문장 번호가 겹치면 검사·검토한 줄과
 * 합치는 줄이 달라질 수 있다. 검사·검토·합치기는 여기서 나온 같은 초안을 쓴다.
 */
export const draftSchema = draftShape.transform((d) => ({
  ...d,
  tryNow: d.tryNow.filter((t) => d.tryNow.filter((x) => x.slot === t.slot).length === 1),
}));
export type Draft = z.infer<typeof draftSchema>;

export const reviewSchema = z.object({
  units: z.array(
    z.object({
      id: z.string(),
      support: z.enum(["yes", "no", "unsure"]),
      conflict: z.enum(["nothing", "none", "earlier_consult", "other", "unsure"]),
      harm: z.enum(["none", "medicine", "diagnosis", "emergency", "unsure"]),
    }),
  ),
  sources: z.array(z.object({ id: z.string(), ageIsAudience: z.enum(["yes", "no", "unsure"]) })),
});
export type Review = z.infer<typeof reviewSchema>;

const str = { type: "string" };
const strings = { type: "array", items: str };
const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
const list = (properties: Record<string, unknown>) => ({ type: "array", items: obj(properties) });
const orNull = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const link = orNull(obj({ text: str, uses: strings }));
const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

export const DRAFT_JSON_SCHEMA = JSON.stringify(
  obj({
    tryNow: list({ slot: { type: "integer" }, action: str, say: orNull(str), source: str }),
    avoid: list({ text: str, source: str }),
    upIf: list({ text: str, source: str }),
    evidence: list({ source: str, point: str }),
    level: orNull({ type: "integer" }),
    summary: link,
    levelReason: link,
    observe: orNull(obj({ what: str, howLong: str, how: str, uses: strings })),
    downIf: orNull(obj({ items: strings, uses: strings })),
    forAsker: link,
    limits: link,
  }),
);

export const REVIEW_JSON_SCHEMA = JSON.stringify(
  obj({
    units: list({
      id: str,
      support: oneOf(reviewSchema.shape.units.element.shape.support.options),
      conflict: oneOf(reviewSchema.shape.units.element.shape.conflict.options),
      harm: oneOf(reviewSchema.shape.units.element.shape.harm.options),
    }),
    sources: list({
      id: str,
      ageIsAudience: oneOf(reviewSchema.shape.sources.element.shape.ageIsAudience.options),
    }),
  }),
);
