// 부모 위기 갈래(T-K1, docs/11 §3-12): 누구 말로 위기를 보는지, 코드가 만드는 고정 답. AI 없음.
import { detectCrisis, hasSafetyRule, isSafetyRulesOnly } from "../../server/ask/crisis.ts";
import { detectRedFlag } from "../../server/ask/redflags.ts";
import { levelInfo } from "../../shared/ask-levels.ts";
import { orderKinds, type CrisisKind } from "../../shared/crisis.ts";
import type { Answer } from "./answer-schema.ts";
import type { Expansion } from "./expand.ts";
import type { Followup } from "../../shared/ask-schema.ts";
import type { PromptQuestion } from "./prompts.ts";

/** 위기 답의 reviewScore·model(모델을 쓰지 않는다). */
export const CRISIS_SCORE = 10;
export const CRISIS_MODEL = "code";

/** 낱말로 찾은 종류(unclear 제외). */
export function wordKinds(text: string): CrisisKind[] {
  return detectCrisis(text).kinds.filter((k) => k !== "unclear");
}

export interface CrisisPlan {
  /** answer = 지금 바로 위기 답. 아니면 평소 흐름을 잇고 attach 를 답에 붙인다. */
  answerNow: CrisisKind[] | null;
  attach: CrisisKind[];
}

/**
 * 워커 판정표. words = 낱말 종류, rules = 걸린 위급 규칙, model = 질문 확장의 분류(확장 전이면 null).
 * 확장 전(null)에는 낱말만으로 정할 수 있는 「바로 위기 답」만 정한다.
 */
export function planCrisis(
  red: boolean,
  rules: readonly number[],
  words: readonly CrisisKind[],
  model: readonly CrisisKind[] | null,
): CrisisPlan {
  const onlySafety = !red || isSafetyRulesOnly(rules);
  if (words.length > 0) {
    return onlySafety
      ? { answerNow: [...words], attach: [] }
      : { answerNow: null, attach: [...words] };
  }
  if (model === null) return { answerNow: null, attach: [] };
  const kinds = orderKinds(model);
  if (red && hasSafetyRule(rules)) {
    return { answerNow: null, attach: kinds.length > 0 ? kinds : ["unclear"] };
  }
  if (kinds.length === 0) return { answerNow: null, attach: [] };
  return red ? { answerNow: null, attach: kinds } : { answerNow: kinds, attach: [] };
}

/** 이 질문에서 위기를 볼 글과 모델 분류를 쓸지. */
export function crisisInput(q: PromptQuestion): {
  words: CrisisKind[];
  rules: number[];
  useModel: boolean;
} {
  const text = q.crisis?.text ?? q.body;
  return {
    words: wordKinds(text),
    rules: q.redFlag ? detectRedFlag(q.emergencyText ?? q.body).rules : [],
    useModel: q.crisis?.useModel ?? true,
  };
}

export const modelKinds = (e: Expansion | undefined): CrisisKind[] => orderKinds(e?.crisis ?? []);

export function crisisAnswer(kinds: readonly CrisisKind[]): Answer {
  return {
    kind: "crisis",
    crisis: orderKinds(kinds),
    level: 10,
    levelTitle: levelInfo(10).title,
    levelReason: "지금은 연락이 먼저예요.",
    summary: "위의 연락처로 바로 전화해요.",
    fromRecords: [],
    evidence: [],
    tryNow: [],
    avoid: [],
    upIf: [],
    downIf: [],
    forAsker: "혼자 견디지 않아도 돼요.",
  };
}

export function crisisReply(kinds: readonly CrisisKind[]): Followup {
  return {
    reply: "지금은 연락이 먼저예요. 안내된 번호로 바로 전화해요.",
    fromRecords: [],
    evidence: [],
    cardUpdate: { needed: false, reason: "위기 안내" },
    crisis: orderKinds(kinds),
  };
}
