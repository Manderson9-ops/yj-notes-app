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
