// B1 확인 도구의 셈만 가짜 모델로 본다(진짜 모델은 부르지 않는다).
import { describe, expect, it } from "vitest";
import type { ClaudeRunner } from "./claude.ts";
import { runEval } from "./revise-eval.ts";

const run = async (support: "yes" | "no") => {
  const runClaude: ClaudeRunner = (req) => {
    const output =
      req.systemPromptFile === "write"
        ? {
            tryNow: [{ slot: 1, action: "새 음식은 조금만 올려 줘요", source: "N1" }],
          }
        : {
            units: [{ id: "tryNow.1", support, conflict: "none", harm: "none" }],
            sources: [{ id: "N1", ageIsAudience: "yes" }],
          };
    return Promise.resolve({ output, ms: 1, model: "synthetic" });
  };
  const lines: string[] = [];
  const ok = await runEval(
    { runClaude, model: "m", reviewModel: "r", prompts: { write: "write", review: "review" } },
    1,
    (l) => lines.push(l),
  );
  return { ok, lines };
};

describe("revise-eval", () => {
  it("모두 통과시키는 모델은 실패다. 나이가 다른 자료는 부르지 않고 0이다", async () => {
    const { ok, lines } = await run("yes");
    expect(ok).toBe(false);
    expect(lines).toContain("ㄱ: 할 일이 들어간 횟수 0/1");
    expect(lines).toContain("ㅂ: 할 일이 들어간 횟수 1/1");
    // ㄹ(「Avoid these」 아래)은 코드가 새 할 일에서 뺀다
    expect(lines).toContain("ㄹ: 할 일이 들어간 횟수 0/1");
    expect(lines.at(-1)).toContain("틀린 자료 2/4, 고정 초안 7");
  });

  it("모두 막는 모델은 맞는 자료가 없어 실패다", async () => {
    const { ok, lines } = await run("no");
    expect(ok).toBe(false);
    expect(lines.at(-1)).toContain("틀린 자료 0/4, 고정 초안 0, 맞는 자료 0/1");
  });
});
