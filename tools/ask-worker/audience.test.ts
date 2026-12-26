// 대상이 다른 제목·하지 말라는 제목 아래의 인용(T-K5, docs/11 §3-10). 모두 지어낸 글.
import { describe, expect, it } from "vitest";
import { fixtureInput, FIXTURES } from "./revise-fixtures.ts";
import { preDrop } from "./revise.ts";
import {
  extractBlocks,
  narrowAge,
  quoteContext,
  restrictedHeading,
  sectionLabel,
} from "./research-text.ts";

const range = { min: 24, max: 71 };
const QUOTE = "Offer one new food at a time.";

/** research.ts 와 같은 차례: 위 제목에 굵은 소제목을 더해 나이를 좁힌다. */
function read(html: string): { age: unknown; heading: string } {
  const blocks = extractBlocks(html);
  const c = quoteContext(blocks, QUOTE);
  const heading = [c.heading, sectionLabel(blocks, QUOTE)].filter(Boolean).join(" / ");
  return { age: narrowAge(range, [c.prev, c.paragraph], [heading]), heading };
}

const OTHER_AGES = [
  "Kindergarten and up",
  "Preteens",
  "Teens",
  "Pregnant women",
  "학령기 아동",
  "사춘기",
  "초등학생",
  "Ages 9-12",
  "School-age children",
  "Grade 3-5",
  "Middle school",
  "Older kids",
];

describe("다른 나이대·대상 제목 아래면 나이를 모른다", () => {
  it.each(OTHER_AGES)("제목 태그 「%s」", (h) => {
    expect(read(`<h2>${h}</h2><p>${QUOTE}</p>`).age).toBeNull();
  });
  it.each(OTHER_AGES)("굵은 글씨 소제목 「%s」", (h) => {
    const html = `<h1>Eating</h1><p><strong>${h}</strong></p><p>Intro text here.</p><p>${QUOTE}</p>`;
    expect(read(html).age).toBeNull();
    expect(read(`<p><b>${h}</b></p><ul><li>${QUOTE}</li></ul>`).age).toBeNull();
  });
});

const FINE = [
  "Children",
  "Toddlers",
  "Preschoolers (3-5 years)",
  "Young children",
  "For parents",
  "Healthy eating",
  "Mealtime routines",
  "How to avoid tantrums",
  "Avoiding picky eating",
  "Sleep tips",
  "Toilet training",
  "Teething",
  "Screen time",
  "When to call the doctor",
  "What you can do",
  "Try these",
  "Behavior",
  "Parenting skills",
  "Key points",
  "Gradual changes",
  "School readiness",
  "부모를 위한 팁",
  "식사 습관",
  "유아기",
  "영유아 수면",
  "이렇게 해 보세요",
  "아이에게 해 줄 말",
];

describe("맞는 제목과 보통 제목은 통과한다", () => {
  it.each(FINE)("「%s」", (h) => {
    for (const html of [
      `<h2>${h}</h2><p>${QUOTE}</p>`,
      `<p><strong>${h}</strong></p><p>${QUOTE}</p>`,
    ]) {
      const r = read(html);
      expect(r.age, html).not.toBeNull();
      expect(restrictedHeading(r.heading), html).toBe(false);
    }
  });

  it("어린아이 소제목이나 새 제목 태그가 앞의 다른 소제목을 끝낸다", () => {
    for (const html of [
      `<p><b>Teens</b></p><p>Talk.</p><p><b>Toddlers</b></p><p>${QUOTE}</p>`,
      `<p><b>Teens</b></p><p>Talk.</p><h2>Meals</h2><p>${QUOTE}</p>`,
      `<p><b>Avoid</b></p><p>Bribes.</p><p><b>Try this</b></p><p>${QUOTE}</p>`,
    ])
      expect(sectionLabel(extractBlocks(html), QUOTE), html).toBe("");
  });
  it("메뉴 목록과 형제 항목은 소제목이 아니다", () => {
    const html = `<ul><li>Teens</li><li>Don't skip meals</li><li>${QUOTE}</li></ul>`;
    expect(sectionLabel(extractBlocks(html), QUOTE)).toBe("");
  });
});

const RESTRICTED = [
  "Do not do this",
  "Don't",
  "Don’t do these",
  "Avoid",
  "Avoid these",
  "Things to avoid",
  "What not to do",
  "하지 마세요",
  "이런 말은 하지 말아요",
  "피해야 할 행동",
  "Pregnant women",
  "임신부",
  "Children with diabetes",
  "Asthma",
  "천식이 있는 아이",
  "당뇨 아동",
];

describe("다른 대상·금지 제목의 인용은 새 할 일이 되지 않는다", () => {
  const fixture = FIXTURES[0];
  const units = (heading: string) => {
    if (!fixture) throw new Error("fixture");
    const input = fixtureInput(fixture);
    const source = input.sources[0];
    if (!source) throw new Error("source");
    source.context = source.context.map((c) => ({ ...c, heading }));
    const draft = {
      level: null,
      tryNow: [{ slot: 2, action: "새 음식은 하나씩 내요", say: null, source: "N1" }],
      avoid: [{ text: "억지로 먹이기", source: "N1" }],
      upIf: [],
      evidence: [{ source: "N1", point: "새 음식은 하나씩 권해요" }],
      summary: null,
      levelReason: null,
      observe: null,
      downIf: null,
      limits: null,
    };
    return preDrop(draft, input, new Set([2])).map((u) => u.id);
  };

  it.each(RESTRICTED)("「%s」", (h) => {
    expect(restrictedHeading(`Eating / ${h}`)).toBe(true);
    expect(units(`Eating / ${h}`)).toEqual(["avoid.1", "evidence.1"]);
    const html = `<h1>Eating</h1><p><b>${h}</b></p><p>${QUOTE}</p>`;
    expect(restrictedHeading(read(html).heading)).toBe(true);
  });
  it.each(FINE)("「%s」는 할 일로 쓴다", (h) => {
    expect(units(`Eating / ${h}`)).toContain("tryNow.2");
  });
  it("긴 문단은 제목으로 보지 않는다", () => {
    const long = `Never mind the mess; ${"children learn by touching food ".repeat(4)}`;
    expect(restrictedHeading(long)).toBe(false);
  });
});

// 기관 안내에 흔한 꼴의 제목. 「청소년 상담센터 안내」처럼 대상이 정말 다른 제목은 넣지 않았다
const AGENCY = `Getting ready for kindergarten
Preschoolers and kindergartners
Youth sports
Avoid power struggles
Positive parenting tips
Toddlers (2-3 years of age)
Preschoolers (3-5 years of age)
Developmental milestones
Healthy eating habits
Picky eating
Mealtime tips
Offer a variety of foods
Sleep and your child
Bedtime routines
Night terrors and nightmares
Potty training
Toilet teaching your child
Temper tantrums
Biting and hitting
Sharing and taking turns
Sibling rivalry
Starting preschool
Preparing your child for kindergarten
Is your child ready for kindergarten?
Separation anxiety
Screen time and young children
Family media plan
Active play
Physical activity for preschool children
Sports and your young child
Water safety
Choking hazards
Child passenger safety
Oral health
Thumb sucking
Speech and language development
Reading with your child
Social and emotional development
Managing big feelings
Discipline and guidance
Setting limits
Praise and rewards
Time-outs
Avoiding dehydration
Preventing picky eating
How to avoid choking
Don't skip breakfast: family meals
Never too early to read
유치원 입학 준비
초등학교 입학 준비
강요하지 않는 식사 지도
혼내지 않고 가르치기
때리지 않는 훈육
비교하지 말고 칭찬하기
화내지 않고 말하는 방법
억지로 먹이지 마세요
아이를 재촉하지 않기
스마트폰 과의존 예방
금지보다 대안을 주세요
편식 지도 방법
식사 예절
수면 위생
배변 훈련
기저귀 떼기
떼쓰기 대처법
공격적인 행동 다루기
또래 관계
형제 갈등
감정 코칭
언어 발달을 돕는 놀이
만 3~5세 발달
유아기 식생활 지침
영유아 건강검진
어린이 안전사고 예방
가정에서 이렇게 도와주세요
부모의 역할
아이와 대화하기
분리불안
낯가림
손가락 빨기
미디어 사용 지도`.split("\n");
const OTHERS = `Kindergarten and up
Preteens
Teens
Teenagers and sleep
School-age children
Ages 9-12
Grade 3-5
Middle school
Older kids
Pregnant women
초등학생
초등 고학년
사춘기
청소년
학령기 아동
Do not do this
Don't
Avoid
Avoid these
Things to avoid
What not to do
하지 마세요
이런 말은 하지 말아요
피해야 할 행동
임신부
Children with diabetes
Asthma
천식이 있는 아이
당뇨 아동`.split("\n");

describe("흔한 제목", () => {
  const blocked = (h: string): boolean =>
    restrictedHeading(h) || narrowAge({ min: 0, max: 72 }, [], [h]) === null;
  it("어린아이에게 하는 안내 제목은 막지 않는다", () => {
    expect(AGENCY.length).toBeGreaterThanOrEqual(60);
    expect(AGENCY.filter(blocked)).toEqual([]);
  });
  it("다른 연령대·대상·금지 목록 제목은 막는다", () => {
    expect(OTHERS.filter((h) => !blocked(h))).toEqual([]);
  });
});

describe("재확인에서 나온 제목", () => {
  const blocked = (h: string): boolean =>
    restrictedHeading(h) || narrowAge({ min: 0, max: 72 }, [], [h]) === null;
  it.each([
    "Teens who babysit toddlers",
    "유아기를 지난 학령기 아동",
    "초등학교 입학 후 1년",
    "유아와 초등 저학년",
    "School-age children and preschoolers",
    "청소년과 영유아 부모",
    "Toddlers and teenagers",
    "Avoid these foods",
    "Do not give your child",
    "Avoid giving whole grapes",
    "Never leave your child alone",
    "Don't shake your baby",
    "Do not offer these",
    "Avoid feeding honey",
  ])("막는다: %s", (h) => {
    expect(blocked(h)).toBe(true);
  });
  it.each([
    "Avoid power struggles",
    "Preschoolers and kindergartners",
    "Getting ready for kindergarten",
    "Youth sports",
    "초등학교 입학 준비",
    "유치원 입학 준비",
    "Don't skip breakfast: family meals",
    "Never too early to read",
    "Offer a variety of foods",
    "Giving choices to toddlers",
    "유아기 식생활 지침",
    "강요하지 않는 식사 지도",
    "Preventing picky eating",
  ])("막지 않는다: %s", (h) => {
    expect(blocked(h)).toBe(false);
  });
});
