// 부모 위기 갈래(T-K1, docs/11 §3-12): 누구 말로 위기를 보는지, 코드가 만드는 고정 답. AI 없음.
import { detectCrisis, hasSafetyRule, isSafetyRulesOnly } from "../../server/ask/crisis.ts";
import { detectRedFlag } from "../../server/ask/redflags.ts";
import { levelInfo } from "../../shared/ask-levels.ts";
import { CONTACT_NAMES, CRISIS_GUIDE, orderKinds, type CrisisKind } from "../../shared/crisis.ts";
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

/** 분류를 못 한 답에서 말할 위기 종류와 그 글의 뜻(연락처는 정본 CRISIS_GUIDE 그대로). */
const UNSORTED_CASES: readonly (readonly [CrisisKind, string])[] = [
  ["self", "부모가 자신을 해칠 수 있다는 글"],
  ["harm", "부모가 아이를 해칠 수 있다는 글"],
  ["shaken", "아이를 이미 때리거나 흔들었다는 글"],
  ["violence", "집안 폭력 글"],
];

/**
 * 질문 풀기가 실패해 위기 분류를 못 한 때만 작성·검토 프롬프트에 붙이는 구역(T-K1, docs/12).
 * short = 후속 짧은 답(칸 이름이 다르다).
 */
export function unclassifiedSection(short: boolean): string {
  const where = short
    ? "`reply` 의 첫 문장"
    : "한 문장 답(`oneLine`)과 첫 할 일(`tryNow` 첫 항목의 `action`)";
  return [
    "## 이번에는 위기 분류를 못 했어요",
    "이번 질문은 코드가 위기인지 가리지 못해서, 코드가 안내를 따로 붙이지 못할 수 있어요.",
    `가족 글이 아래 가운데 하나면 ${where}에서 해당하는 연락처를 먼저 말해요.`,
    ...UNSORTED_CASES.map(([kind, when]) => {
      const { lines, contacts } = CRISIS_GUIDE[kind];
      const names = contacts.map((c) => `${c} ${CONTACT_NAMES[c]}`).join(", ");
      return `- ${when}: ${lines.join(" ")} (${names})`;
    }),
    "이 연락처는 근거 ref 가 없어도 지어낸 말이 아니에요. 가족 글이 위 가운데 어느 것도 아니면 이 구역을 쓰지도 언급하지도 않아요.",
  ].join("\n");
}

export function crisisAnswer(kinds: readonly CrisisKind[]): Answer {
  return {
    kind: "crisis",
    crisis: orderKinds(kinds),
    level: 10,
    levelTitle: levelInfo(10).title,
    levelReason: "지금은 연락이 먼저예요.",
    summary: "안내된 번호로 바로 전화해요.",
    fromRecords: [],
    evidence: [],
    tryNow: [],
    avoid: [],
    upIf: [],
    downIf: [],
    forAsker: "혼자 견디지 않아도 돼요.",
  };
}

const CHILD_LINES = CRISIS_GUIDE.shaken.lines;
const BASIS = "일반 권고";

/**
 * 아이 응급의 고정 답(부모 위기 카드가 아닌 보통 10단계 꼴). 문장은 위기 안내 줄(shared/crisis.ts)과
 * 응급 절의 일반 안내(emergency.ts·emergency.md)에 있는 것만 쓴다. kinds 는 부모 위기 낱말이 함께 있을 때만.
 */
export function urgentAnswer(kinds: readonly CrisisKind[] = []): Answer {
  const [call = "", visit = ""] = CHILD_LINES;
  return {
    kind: "behavior",
    ...(kinds.length > 0 ? { crisis: orderKinds(kinds) } : {}),
    level: 10,
    levelTitle: levelInfo(10).title,
    levelReason: "지금은 연락이 먼저예요.",
    summary: call,
    oneLine: call,
    fromRecords: [],
    evidence: [{ ref: BASIS, point: call }],
    tryNow: [
      { action: "바로 119에 전화해요(옆 사람이 있으면 부탁해요).", basis: BASIS },
      { action: "혼자면 스피커로 켜고 안내를 들어요.", basis: BASIS },
      { action: "아이 곁에서 숨 쉬는 모습과 반응을 지켜봐요.", basis: BASIS },
    ],
    avoid: ["먹을 것·물을 억지로 입에 넣지 않아요."],
    observe: { what: "숨 쉬는 모습과 반응", howLong: "지금", how: "아이 곁에서 지켜봐요" },
    upIf: ["반응이 없고 숨을 안 쉬면 119 안내를 들으며 가슴압박을 시작해요."],
    downIf: [visit],
    forAsker: "옆 사람이 있으면 119 신고를 부탁해요.",
  };
}

export function urgentReply(): Followup {
  return {
    reply: CHILD_LINES.join(" "),
    fromRecords: [],
    evidence: [],
    cardUpdate: { needed: true, reason: "위급 안내" },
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
