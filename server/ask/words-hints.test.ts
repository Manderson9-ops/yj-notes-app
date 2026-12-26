// 뜻이 갈리기 쉬운 규칙은 hints 로만 낸다. 놀이 예외가 삼킴을 건너뛰지 않는다. 합성 문장만.
import { describe, expect, it } from "vitest";
import { detectCrisis } from "./crisis.ts";
import { detectRedFlag } from "./redflags.ts";

describe("hints: 위급을 확정하지 않는다", () => {
  it.each([
    ["아이가 갑자기 기절했어요", 27],
    ["손가락이 잘렸어요", 30],
    ["4층 창문에서 추락했어요", 31],
    ["콘센트를 만지다 감전됐어요", 35],
  ] as const)("%s → %i", (text, rule) => {
    const r = detectRedFlag(text);
    expect(r.hints).toContain(rule);
    expect(r.rules).not.toContain(rule);
    expect(r.redFlag).toBe(false);
  });
});

describe("놀이 예외와 작은 헛울림", () => {
  it("장난감을 갖고 놀다 삼킨 것은 본다", () => {
    expect(detectRedFlag("장난감 갖고 놀다 락스를 마셨어요").rules).toContain(29);
  });

  it.each(["하루에 약 한 통 먹었어요 처방대로", "술을 마신 아빠를 싫어해요"])(
    "위급이 아니다: %s",
    (text) => {
      expect(detectRedFlag(text).redFlag).toBe(false);
    },
  );

  it.each([
    "살 의미 없는 장난감을 사 달래요",
    "울면 입을 막는 시늉을 해요",
    "아이 코를 막았어요 약 먹일 때",
  ])("위기가 아니다: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual([]);
  });
});
