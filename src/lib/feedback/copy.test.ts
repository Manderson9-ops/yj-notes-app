import { describe, expect, it } from "vitest";
import { hasForbiddenWord } from "../../../shared/ask-forbidden";
import { LABELS } from "./labels";
import { COPY, allFeedbackCopy, statusWord } from "./copy";

describe("앱 의견 문구", () => {
  it("판정 어휘가 0건이에요(A6)", () => {
    const all = [...allFeedbackCopy(), ...Object.values(LABELS)];
    expect(all.length).toBeGreaterThan(40);
    expect(all.filter((t) => hasForbiddenWord(t))).toEqual([]);
  });
  it("기간 약속과 고쳐 달라는 말이 없어요", () => {
    const all = [...allFeedbackCopy(), ...Object.values(LABELS)].join("\n");
    expect(all).not.toMatch(/곧|며칠 안에|고쳐 주세요/);
  });
  it("상태 낱말은 문서와 같아요", () => {
    expect(statusWord("new")).toBe("받았어요");
    expect(statusWord("queued")).toBe("받았어요");
    expect(statusWord("doing")).toBe("고치는 중");
    expect(statusWord("done")).toBe("고쳤어요");
    expect(statusWord("wont")).toBe("이번엔 안 해요");
    expect(COPY.btnName).toBe("앱 의견");
  });
});
