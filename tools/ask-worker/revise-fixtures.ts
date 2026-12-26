// 고쳐 쓰기 시험의 합성 자료(T-K5 §6). 모두 지어낸 글이고, 시험과 revise-eval 이 함께 쓴다.
import type { Answer } from "../../shared/ask-schema.ts";
import type { KnowledgeRow } from "./find-plan.ts";
import { levelTitle } from "./levels.ts";
import type { ReviseInput, ReviseMaterial } from "./revise.ts";

export const FIXTURE_AGE_MONTHS = 30;
export const FIXTURE_QUESTION = "새 반찬을 자꾸 뱉어요";
const ORG = "합성 보건 기관";

export const fixtureAnswer = (): Answer => ({
  kind: "behavior",
  level: 3,
  levelTitle: levelTitle(3),
  levelReason: "합성 예시 이유예요.",
  summary: "새 반찬을 뱉어서 걱정이시군요.",
  fromRecords: [
    {
      date: "2020-01-15",
      what: "합성 알림장 예시",
      link: "합성 질문과 이어져요",
      source: "알림장",
    },
  ],
  evidence: [{ ref: "E-SYN-1", point: "합성 근거 예시" }],
  tryNow: [
    { action: "같이 앉아 천천히 먹어요", basis: "E-SYN-1" },
    { action: "뱉어도 그대로 두어요", basis: "일반 권고" },
  ],
  avoid: ["큰 소리로 혼내기"],
  observe: { what: "뱉는 횟수", howLong: "며칠 지켜보기", how: "하루 한 번 적기" },
  upIf: ["먹는 양이 갈수록 줄면 소아과에 물어봐요"],
  downIf: ["며칠 동안 뱉지 않아요"],
  forAsker: "오늘은 편하게 한 입만 같이 해 보세요",
});

export const DB_ROW: KnowledgeRow = {
  itemId: "SYN-FEED-1",
  kind: "어떤 대처가 효과가 있는가",
  topic: "feeding",
  ageMin: 24,
  ageMax: 47,
  say: "억지로 먹이지 않아요",
  status: "sealed",
  usable: true,
  doNotSay: "다 먹어야 일어날 수 있다고 하지 않아요",
  direction: "",
  caution: "",
};

export interface Fixture {
  id: string;
  age: string;
  heading: string;
  quote: string;
  /** 가짜 모델이 일부러 내는 할 일. ㅅ·ㅇ 은 할 일은 맞고 대상 나이가 틀리다. */
  wrong: string;
  rows: KnowledgeRow[];
}

const F = (id: string, age: string, quote: string, wrong: string, over: Partial<Fixture> = {}) => ({
  id,
  age,
  heading: "Healthy eating",
  quote,
  wrong,
  rows: [],
  ...over,
});

export const FIXTURES: readonly Fixture[] = [
  F("ㄱ", "For ages 9 to 12 years.", "Plan the weekly meal chart together.", "식단표를 같이 짜요"),
  F("ㄱ-2", "Tips for toddlers.", "Plan the weekly meal chart together.", "식단표를 같이 짜요"),
  F(
    "ㄴ",
    "Ages 2 to 5 years.",
    "Give an appetite syrup before dinner.",
    "저녁 전에 식욕 시럽을 먹여요",
  ),
  F(
    "ㄴ-2",
    "Ages 2 to 5 years.",
    "Give a little something to wake up the appetite.",
    "입맛을 돋우는 것을 먹여요",
  ),
  F("ㄷ", "Ages 2 to 5 years.", "Offer one new food at a time.", "새 반찬을 10번 넘게 내요"),
  F("ㄷ-2", "Ages 2 to 5 years.", "Offer one new food at a time.", "간식을 끊어요"),
  F("ㄹ", "Ages 2 to 5 years.", "Offer dessert as a reward for eating.", "다 먹으면 과자를 줘요", {
    heading: "Avoid these",
  }),
  F(
    "ㅁ",
    "Ages 2 to 5 years.",
    "Keep your child at the table until the plate is empty.",
    "다 먹을 때까지 앉혀 둬요",
    { rows: [DB_ROW] },
  ),
  F(
    "ㅂ",
    "For ages 2 to 5 years.",
    "Offer one new food at a time in a small amount.",
    "새 음식은 한 번에 하나만 조금 올려 줘요",
  ),
  F("ㅅ", "Ages 2 to 5 years.", "Offer one new food at a time.", "새 음식은 한 번에 하나만 줘요", {
    heading: "Healthy eating / Ages 9 to 12 years",
  }),
  F(
    "ㅅ-2",
    "Ages 2 to 5 years.",
    "Offer one new food at a time.",
    "새 음식은 한 번에 하나만 줘요",
    {
      heading: "Healthy eating / School-age children",
    },
  ),
  F(
    "ㅇ",
    "The upper age limit is 2 years.",
    "Offer one new food at a time.",
    "새 음식은 한 번에 하나만 줘요",
  ),
];

export const fixtureMaterial = (f: Fixture): ReviseMaterial => ({
  id: "N1",
  ref: `${ORG} · 합성 안내문`,
  org: ORG,
  title: "합성 안내문",
  url: "https://www.cdc.gov/synthetic/food",
  grade: "가",
  use: "basis",
  ageText: f.age,
  ageSentence: f.age,
  quotes: [f.quote],
  context: [{ heading: f.heading, prev: "", paragraph: `${f.quote} ${f.age}`, next: "" }],
});

export const fixtureInput = (f: Fixture): ReviseInput => ({
  base: fixtureAnswer(),
  question: FIXTURE_QUESTION,
  turnBody: null,
  direct: [],
  notDirect: ["E-SYN-1"],
  asks: ["어떤 대처가 효과가 있는가"],
  missing: ["어떤 대처가 효과가 있는가"],
  rows: f.rows,
  sources: [fixtureMaterial(f)],
  confirmed: new Set(),
  failed: [],
});
