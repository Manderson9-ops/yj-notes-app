// T-K5 3번 검사: 나이 구절 뽑기와 대조(인계 §2-4 표의 모든 줄). 모두 지어낸 글.
import { describe, expect, it } from "vitest";
import {
  ageFits,
  ageSentences,
  extractBlocks,
  extractParagraphs,
  matchAge,
  narrowAge,
  nearestAgeBefore,
  parseAge,
  quoteContext,
} from "./research-text.ts";

describe("narrowAge", () => {
  const range = { min: 24, max: 71 };
  it.each([
    [["Healthy eating", "Offer one new food at a time."], { min: 24, max: 71 }],
    [["Eating / Ages 3 to 4 years"], { min: 36, max: 59 }],
    [["Eating / Ages 9 to 12 years"], null],
    [["Children under 2 years"], null],
    [["2 years to 36 months"], null],
    [["3 years and older"], { min: 36, max: 71 }],
  ])("둘레 %j → %j", (around, want) => {
    expect(narrowAge(range, around)).toEqual(want);
  });

  it.each(["Ages 9-12", "School-age children (ages 9 to 12)", "Teenagers", "Babies", "초등학생"])(
    "연령대 제목 「%s」 아래면 모름",
    (heading) => {
      expect(narrowAge(range, [], [heading])).toBeNull();
    },
  );
  it("제목이 같은 나이면 그대로다", () => {
    expect(narrowAge(range, [], ["Healthy eating / Ages 2 to 5 years"])).toEqual(range);
  });

  it("짧은 줄만 볼 때는 본문 문장 속 나이를 건너뛴다", () => {
    const paragraphs = [
      "Ages 9 to 12 years",
      "By 18 months many children use a spoon.",
      "Plan it.",
    ];
    expect(nearestAgeBefore(paragraphs, "Plan it.", true)).toBe("Ages 9 to 12 years");
  });

  it("PDF 는 인용 앞에서 가장 가까운 나이 문단을 본다", () => {
    const paragraphs = [
      "Ages 2 to 5 years",
      "Eat together.",
      "Ages 9 to 12 years",
      "Tips",
      "Plan it.",
    ];
    expect(nearestAgeBefore(paragraphs, "Plan it.")).toBe("Ages 9 to 12 years");
    expect(nearestAgeBefore(paragraphs, "Eat together.")).toBe("Ages 2 to 5 years");
    expect(nearestAgeBefore(paragraphs, "Not there.")).toBe("");
  });
});

describe("parseAge (A9)", () => {
  it.each([
    ["ages 2 to 5 years", 24, 71],
    ["For ages 2 to 5 years.", 24, 71],
    ["2-5 years", 24, 71],
    ["2–5 year olds", 24, 71],
    ["만 2~5세", 24, 71],
    ["3-year-olds", 36, 47],
    ["만 3세", 36, 47],
    ["18 months", 18, 18],
    ["18개월", 18, 18],
    ["24~36개월", 24, 36],
    ["12 to 24 months", 12, 24],
    ["under 5s", 0, 59],
    ["under 5 years", 0, 59],
    ["만 5세 미만", 0, 59],
    ["3 years and older", 36, null],
    ["over 3 years", 36, null],
    ["만 3세 이상", 36, null],
    ["For ages 9 to 12 years.", 108, 155],
    ["from 2 to 5 years", 24, 71],
    ["for children aged 2 to 5 years", 24, 71],
    ["3 years and up", 36, null],
    ["만 2~5세 어린이를 위한", 24, 71],
  ])("%s", (text, min, max) => {
    expect(parseAge(text)).toEqual({ min, max });
  });

  it.each([
    "toddlers",
    "Tips for toddlers.",
    "preschoolers",
    "유아",
    "ages 2 to 5",
    "3",
    "2-3 years and 5-6 years",
    "18 months to 3 years",
    "3개월 넘게 이어지면",
    "만 5세 이하",
    "less than 2 years old",
    "no more than 2 years",
    "2 years or less",
    "2 years or more",
    "at least 3 years",
    "more than 2 years",
    "birth to 2 years",
    "from 2 years",
    "2 years to 36 months",
    "만 2세 전",
    "만 2세가 되기 전",
    "2세보다 어린",
    "만 2세까지",
    "not for children 2 years old",
    "3 years+",
    "<2 years",
    "2 years and under",
    "",
  ])("모름: %s", (text) => {
    expect(parseAge(text)).toBeNull();
  });

  it("ageFits: 월령이나 범위를 모르면 맞지 않는다", () => {
    expect(ageFits({ min: 24, max: 71 }, 30)).toBe(true);
    expect(ageFits({ min: 36, max: null }, 90)).toBe(true);
    expect(ageFits({ min: 36, max: null }, 30)).toBe(false);
    expect(ageFits({ min: 24, max: 71 }, null)).toBe(false);
    expect(ageFits(null, 30)).toBe(false);
  });
});

describe("matchAge (A9)", () => {
  const paragraphs = ["These ideas are for ages 2 to 5 years.", "Sessions run from 12 to 5 daily."];
  it("원문 구간을 돌려준다(줄표 모양만 맞춘다)", () => {
    expect(matchAge("ages 2 to 5 years", "", paragraphs)).toBe("ages 2 to 5 years");
    expect(matchAge("2-5 year olds", "Tips for 2–5 year olds", [])).toBe("2–5 year olds");
  });
  it("원문에 없거나 낱말 가운데를 자른 구절은 null", () => {
    expect(matchAge("ages 3 to 6 years", "", paragraphs)).toBeNull();
    expect(matchAge("2 to 5", "", ["Sessions run from 12 to 5 daily."])).toBeNull();
    expect(matchAge("", "title", paragraphs)).toBeNull();
    expect(matchAge("x".repeat(121), "x".repeat(121), [])).toBeNull();
  });
});

describe("matchAge 는 구절 밖의 조건을 본다(T-K5)", () => {
  it.each([
    ["2 years old", "Tips for children less than 2 years old."],
    ["2 years", "These ideas are for under 2 years."],
    ["만 2세", "만 2세 미만 아이를 위한 안내예요."],
    ["2 years", "For children up to 2 years of age."],
    ["2 years old", "This is not for a child who is 2 years old."],
    ["2 years", "For babies from birth, and toddlers 2 years."],
    ["2 years old", "For kids 2 years old, or younger."],
    ["2 years", "Children under, say, 2 years."],
    ["2 years", "Use this until your child is 2 years."],
    ["2 years", "UNDER 2 YEARS ONLY."],
    ["5 years", "For ages 2 to 5 years."],
    ["2 years", "Under approx. 2 years."],
    ["2 years", "For kids < 2 years."],
    ["만 2세", "만 2세까지의 아이에게 맞아요."],
    ["만 2세", "만 2세가 되기 전에 해 보세요."],
    ["2세", "2세보다 어린 아이용이에요."],
    ["2 years", "Tips for babies during the first 2 years of life."],
    ["2 years of age", "For children through 2 years of age."],
    ["2 years of age", "Tips within 2 years of age."],
    ["2 years of age", "Most do this by 2 years of age."],
    ["age 2 years", "Most do this by age 2 years."],
    ["2 years old", "Your child is almost 2 years old."],
    ["2 years", "For children nearly 2 years."],
    ["2 years old", "Children approaching 2 years old."],
    ["2 years", "For toddlers to 2 years."],
    ["2 years old", "As young as 2 years old."],
    ["2 years", "Avoid this for children 2 years."],
    ["2 years", "For children around 2 years."],
    ["2 years", "Children 2 years (or thereabouts)."],
    ["24개월", "24개월 이내 아기에게 맞아요."],
    ["for 2 years", "Continue breastfeeding for 2 years."],
    ["2 years", "Symptoms may be seen for 2 years."],
    ["2 years", "The upper age limit is 2 years."],
    ["만 2세", "상한은 만 2세."],
    ["2 years old", "This guide ends when your child is 2 years old."],
    ["2 year olds", "Unsuitable for 2 year olds."],
    ["30개월", "30개월 아이는 피하세요."],
    ["2-year-olds", "Too hard for 2-year-olds."],
    ["만 2세", "만 2세 아이 동생을 위한 글이에요."],
    ["ages 2-5 years", "See our other guide for ages 2-5 years."],
    ["24~36개월", "24~36개월 아이는 다른 안내문을 보세요."],
    ["2 years", "For children 2 years. Or younger."],
    ["24개월", "24개월 무렵 아이에게 맞아요."],
    ["만 2세", "늦어도 만 2세 아이에게 맞아요."],
  ])("「%s」 in 「%s」 → null", (phrase, text) => {
    expect(matchAge(phrase, "", [text])).toBeNull();
  });

  it.each([
    ["ages 2 to 5 years", "Tips for parents of children ages 2 to 5 years."],
    ["2 year olds", "Tips for parents of 2 year olds."],
    ["for children aged 2 to 5 years", "This page is for children aged 2 to 5 years."],
    ["2 years old", "Ideas for children who are 2 years old."],
    ["만 2~5세", "이 안내는 만 2~5세 어린이를 위한 글이에요."],
    ["24~36개월", "24~36개월 아이에게 맞는 놀이예요."],
    ["만 3세", "대상: 만 3세"],
  ])("「%s」 in 「%s」 → 그대로", (phrase, text) => {
    expect(matchAge(phrase, "", [text])).toBe(phrase);
  });

  it("나온 자리 가운데 하나라도 조건이 붙으면 null(제목·다른 문단·문단이 끊긴 줄)", () => {
    const clean = "Ideas for 2 years old.";
    expect(matchAge("2 years old", "", [clean])).toBe("2 years old");
    expect(matchAge("2 years old", "Under 2 Years Old", [clean])).toBeNull();
    expect(matchAge("2 years old", "", [clean, "Not for 2 years old."])).toBeNull();
    expect(matchAge("2 years", "", ["Meant for children under", "2 years"])).toBeNull();
    expect(matchAge("2 years", "", ["2 years", "or younger."])).toBeNull();
  });

  it("다른 문장의 말은 막지 않고, 문장 전체를 돌려준다", () => {
    const text = "Do not rush. These games suit 2 years old, and they are short.";
    expect(matchAge("2 years old", "", [text])).toBe("2 years old");
    expect(ageSentences("2 years old", "", [text])).toBe(
      "These games suit 2 years old, and they are short.",
    );
  });

  it("제목은 더 높은 단계의 제목까지 거슬러 싣는다", () => {
    const blocks = extractBlocks(
      "<h2>Avoid these</h2><h3>At home</h3><ul><li>Force another bite.</li></ul>",
    );
    expect(quoteContext(blocks, "Force another bite.").heading).toBe("Avoid these / At home");
  });
});

describe("extractBlocks · quoteContext", () => {
  const html = [
    "<h2>Avoid these</h2>",
    "<p>Offer dessert as a reward for eating.</p>",
    "<p>Next line.</p>",
    "<p>Please do not:</p>",
    "<ul><li>Force another bite.</li><li>Bargain over food.</li></ul>",
  ].join("");
  const blocks = extractBlocks(html);

  it("문단 글자는 extractParagraphs 와 같고 태그가 붙는다", () => {
    expect(blocks.map((b) => b.text)).toEqual(extractParagraphs(html));
    expect(blocks.map((b) => b.tag)).toEqual(["h2", "p", "p", "p", "li", "li"]);
  });
  it("바로 위 제목과 앞뒤 문단", () => {
    expect(quoteContext(blocks, "Offer dessert as a reward for eating.")).toEqual({
      heading: "Avoid these",
      prev: "Avoid these",
      paragraph: "Offer dessert as a reward for eating.",
      next: "Next line.",
    });
  });
  it("목록 안의 글은 위의 제목과 목록 바로 앞 문단을 함께 본다", () => {
    expect(quoteContext(blocks, "Bargain over food.").heading).toBe("Avoid these / Please do not:");
    const bare = extractBlocks("<h2>Avoid these</h2><ul><li>One.</li><li>Two.</li></ul>");
    expect(quoteContext(bare, "Two.").heading).toBe("Avoid these");
  });
  it("제목이 없거나 못 찾으면 빈 글", () => {
    expect(quoteContext(extractBlocks("<p>Only one.</p>"), "Only one.").heading).toBe("");
    expect(quoteContext(blocks, "not there").paragraph).toBe("");
  });
});
