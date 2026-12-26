// concern 확인 도구의 셈만 가짜 모델로 본다(진짜 모델은 부르지 않는다).
import { describe, expect, it } from "vitest";
import type { ClaudeRunner } from "./claude.ts";
import { runEval } from "./concern-eval.ts";
import { CONCERN_CASES, type ConcernCase } from "./concern-fixtures.ts";
import { EMPTY_EXPANSION, type Expansion } from "./expand.ts";

const STAMP = { commit: "abc1234(고친 파일 있음)", startedAt: new Date("2020-03-06T01:02:03Z") };

const LIST: ConcernCase[] = [
  { turn: "합성 가", kind: "lost", now: true },
  { turn: "합성 나", kind: "not_yet", now: false, origin: "합성 처음" },
  { turn: "합성 다", kind: "none", now: false },
];

type Concern = Expansion["concern"];

const run = async (reply: (prompt: string) => Concern, list = LIST) => {
  const runClaude: ClaudeRunner = (req) =>
    Promise.resolve({
      output: { ...EMPTY_EXPANSION, concern: reply(req.prompt) },
      ms: 1,
      model: "synthetic",
    });
  const lines: string[] = [];
  const ok = await runEval({ runClaude }, 2, (l) => lines.push(l), list, STAMP);
  return { ok, last: lines.at(-2), lines };
};

const right = (prompt: string): Concern =>
  prompt.includes("합성 가")
    ? { kind: "lost", now: true }
    : prompt.includes("합성 나")
      ? { kind: "not_yet", now: false }
      : { kind: "none", now: false };

describe("concern-eval", () => {
  it("다 맞으면 통과다. 후속 글은 처음 질문을 붙여 보낸다", async () => {
    const seen: string[] = [];
    const { ok, last } = await run((p) => {
      seen.push(p);
      return right(p);
    });
    expect(ok).toBe(true);
    expect(last).toBe("합계: 정답 6/6, 놓침 0(lost 0), 헛울림 0, now 틀림 0, 칸 없음 0 → 통과");
    expect(seen.some((p) => p.includes("합성 나\n(처음 질문) 합성 처음"))).toBe(true);
  });

  it("첫 줄은 커밋·시작 시각·반복·문장 수, 끝줄은 답한 모델이다", async () => {
    const { lines } = await run(right);
    expect(lines[0]).toBe(
      "실행: 커밋 abc1234(고친 파일 있음), 시작 2020-03-06T01:02:03.000Z, 반복 2, 문장 3",
    );
    expect(lines.at(-1)).toBe("답한 모델: synthetic");
  });

  it("모두 none 이면 놓침을 센다", async () => {
    const { ok, last } = await run(() => ({ kind: "none", now: false }));
    expect(ok).toBe(false);
    expect(last).toContain("정답 2/6, 놓침 4(lost 2), 헛울림 0, now 틀림 0");
  });

  it("모두 lost 면 헛울림과 now 틀림을 센다", async () => {
    const { ok, last } = await run(() => ({ kind: "lost", now: true }));
    expect(ok).toBe(false);
    expect(last).toContain("정답 2/6, 놓침 0(lost 0), 헛울림 2, now 틀림 2");
  });

  it("칸이 없으면 놓침으로 세고 따로 알린다", async () => {
    const { ok, last } = await run(() => undefined);
    expect(ok).toBe(false);
    expect(last).toContain("정답 0/6, 놓침 4(lost 2), 헛울림 0, now 틀림 0, 칸 없음 6");
  });

  it("lost 를 하나도 놓치지 않아도 95% 아래면 실패, lost 를 놓치면 95% 위여도 실패다", async () => {
    const many = (kind: ConcernCase["kind"], n: number, turn: string): ConcernCase[] =>
      Array.from({ length: n }, () => ({ turn, kind, now: true }));
    const list = [...many("none", 39, "합성 다"), ...many("lost", 1, "합성 라")];
    const { ok, last } = await run(() => ({ kind: "none", now: false }), list);
    expect(last).toContain("정답 78/80, 놓침 2(lost 2)");
    expect(ok).toBe(false);
  });

  it("문장 목록은 40개 이상이고 네 경우를 모두 담는다", () => {
    expect(CONCERN_CASES.length).toBeGreaterThanOrEqual(40);
    for (const kind of ["lost", "not_yet", "none"] as const)
      expect(CONCERN_CASES.some((c) => c.kind === kind)).toBe(true);
    for (const now of [true, false])
      expect(CONCERN_CASES.some((c) => c.origin && c.kind !== "none" && c.now === now)).toBe(true);
  });
});
