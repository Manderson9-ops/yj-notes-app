// T-K5 3번 검사: 나이 구절 뽑기와 대조(인계 §2-4 표의 모든 줄). 모두 지어낸 글.
import { describe, expect, it } from "vitest";
import {
  ageFits,
  extractBlocks,
  extractParagraphs,
  matchAge,
  parseAge,
  quoteContext,
} from "./research-text.ts";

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
