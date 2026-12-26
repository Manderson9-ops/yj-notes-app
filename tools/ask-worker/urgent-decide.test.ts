import { describe, expect, it } from "vitest";
import { decideUrgent } from "./urgent-decide.ts";

const T = true;
const F = false;
const _ = undefined;

describe("위급 판정 표", () => {
  // redFlag, 힌트, 첫 초안 10단계, 검토 1, 검토 2, 다시 물은 답 → 결과
  it.each([
    [T, F, F, F, F, _, T],
    [T, F, T, _, _, _, T],
    [F, F, F, _, _, _, F],
    [F, F, T, _, _, _, "ask"],
    [F, F, T, _, _, T, T],
    [F, F, T, _, _, F, F],
    [F, T, F, _, _, _, T],
    [F, T, T, _, _, _, T],
    [F, T, F, F, _, _, F],
    [F, T, F, T, _, _, T],
    [F, F, F, F, _, _, F],
    [F, F, F, T, _, _, T],
    [F, F, T, T, _, _, T],
    [F, F, T, F, _, _, "ask"],
    [F, T, T, F, _, _, "ask"],
    [F, F, T, F, _, T, T],
    [F, F, T, F, _, F, F],
    [F, F, F, T, F, _, "ask"],
    [F, F, F, F, T, _, "ask"],
    [F, F, T, T, F, T, T],
    [F, F, T, T, F, F, F],
    [F, F, F, F, F, _, F],
    [F, F, T, F, F, _, F],
    [F, F, F, T, T, _, T],
  ])("%s %s %s %s %s %s → %s", (redFlag, hint, firstTen, one, two, asked, want) => {
    const reviews = [one, two].filter((v) => v !== undefined);
    expect(decideUrgent({ redFlag, hint, firstTen, reviews, asked })).toBe(want);
  });
});
