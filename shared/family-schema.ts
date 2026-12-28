// 이정표 답·가족 반응 저장 요청의 모양(docs/05). 서버와 개발용 목업이 같이 쓴다.
import { z } from "zod";
import { answerSchema } from "../src/lib/milestoneSchemas.ts";
import { REACTION_NOTE_MAX } from "../src/lib/notesSchemas.ts";
import { cleanNote } from "./note-text.ts";
import { RECORDERS } from "./recorders.ts";

/** 저장 요청에 싣는 누름(둘 다 있어야 순서를 본다). */
const pressShape = {
  device: z
    .string()
    .regex(/^[A-Za-z0-9-]{8,40}$/)
    .optional(),
  pressedAt: z.number().int().positive().optional(),
};
/** 화면이 본 반응의 updatedAt(본 반응이 없으면 빈 글). 없으면 못 본 메모를 따지지 않는다. */
const seen = z.string().max(40).optional();
const recorder = z.enum(RECORDERS);

export const checkBodySchema = z.object({
  answer: answerSchema.nullable(),
  recorder,
  ...pressShape,
});

export const reactionBodySchema = z.object({
  recorder,
  note: z
    .string()
    .transform(cleanNote)
    // 글자 수는 DB 의 length() 처럼 코드 포인트로 센다(이모지 1자).
    .refine((s) => Array.from(s).length <= REACTION_NOTE_MAX)
    .nullable()
    // 생략하면 저장된 메모를 그대로 둔다(null 은 지움).
    .optional(),
  seen,
  ...pressShape,
});

/** 주소의 값은 글이라 숫자로 바꿔 같은 모양으로 본다. */
export const reactionDeleteSchema = z.object({
  recorder,
  device: pressShape.device,
  pressedAt: z.coerce.number().pipe(pressShape.pressedAt.unwrap()).optional(),
  seen,
});
