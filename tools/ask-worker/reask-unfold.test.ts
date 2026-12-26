// 글 없이 누른 「다시 답변」의 질문 풀기 글(docs/11 §3-14). 합성 문장만 쓴다.
import { describe, expect, it } from "vitest";
import type { ClaudeRequest } from "./claude.ts";
import type { Expansion } from "./expand.ts";
import { claimTurn, goodFollowup, PACK } from "./fixtures.ts";
import { answerFollowup, cardQuestion, unfoldText } from "./followup.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";

const ORIGIN = "색 이름을 또래만큼 아는지 궁금해요";
const turn = (body: string, over: object = {}) => ({
  by: "엄마",
  body,
  reply: goodFollowup(),
  kind: "followup" as const,
  reaskReason: null,
  ...over,
});
const claim = (body: string, turns: ReturnType<typeof turn>[]) => {
  const base = claimTurn();
  return claimTurn({
    turn: { ...base.turn, body },
    thread: { question: { ...base.thread.question, body: ORIGIN }, turns },
  });
};

describe("풀기 글", () => {
  it("글이 비면 앞 턴 글을 최근 것부터 처음 질문 앞에 둔다", () => {
    const c = claim("", [turn("그림책은 잘 봐요"), turn("집에서도 안 보여요")]);
    expect(unfoldText(c)).toBe(`집에서도 안 보여요\n그림책은 잘 봐요\n(처음 질문) ${ORIGIN}`);
  });
  it("개수와 길이를 제한한다", () => {
    const long = "가".repeat(500);
    const c = claim(" ", [turn("하나"), turn("둘"), turn("셋"), turn(long)]);
    expect(unfoldText(c)).toBe(`${"가".repeat(200)}\n셋\n둘\n(처음 질문) ${ORIGIN}`);
  });
  it("위기로 답한 턴, 위기 낱말이 든 글, 빈 글은 넣지 않는다", () => {
    const c = claim("", [
      turn("위기로 답한 글", { reply: { ...goodFollowup(), crisis: { kinds: ["self"] } } }),
      turn("다 끝내고 죽고 싶어요"),
      turn(""),
    ]);
    expect(unfoldText(c)).toBe(ORIGIN);
  });
  it("글이 있으면 앞 턴을 넣지 않는다", () => {
    const c = claim("간식은 줘도 될까요", [turn("집에서도 안 보여요")]);
    expect(unfoldText(c)).toBe(`간식은 줘도 될까요\n(처음 질문) ${ORIGIN}`);
    expect(cardQuestion(c).expandText).toBeUndefined();
  });
});

describe("두 단계의 풀기 입력", () => {
  it("짧은 답·카드 단계는 같은 글을 풀고, 근거 묶음 글에는 앞 턴을 넣지 않는다", async () => {
    const unfolded: string[] = [];
    const packed: string[] = [];
    const deps = {
      buildPack: (q: string) => {
        packed.push(q);
        return Promise.reject(new Error("여기까지"));
      },
      expand: (q: { body: string }) => {
        unfolded.push(q.body);
        const expansion = { domains: ["language"], topic: "말" } as unknown as Expansion;
        return Promise.resolve({ expansion, model: "none", ok: true });
      },
      followup: {},
      runClaude: () => Promise.resolve({ output: PACK, ms: 0, model: "x" }),
    } as unknown as PipelineDeps;
    const c = claim("", [turn("집에서도 안 보여요")]);
    await expect(answerFollowup(deps, c)).rejects.toThrow("여기까지");
    await expect(answerQuestion(deps, cardQuestion(c))).rejects.toThrow("여기까지");
    const want = `집에서도 안 보여요\n(처음 질문) ${ORIGIN}`;
    expect(unfolded).toEqual([want, want]);
    expect(packed).toEqual([ORIGIN, ORIGIN]);
  });
});

describe("권장 단계 계산", () => {
  const severity = {
    frequency: "자주",
    duration: "몇 달",
    impact: "잠을 못 자요",
    aggression: "친구를 때려요",
  };
  const prompt = async (body: string, turns: ReturnType<typeof turn>[]) => {
    let seen: ClaudeRequest | undefined;
    const deps = {
      buildPack: () => Promise.resolve(PACK),
      expand: () =>
        Promise.resolve({
          expansion: { domains: ["language"], topic: "말", ...severity } as unknown as Expansion,
          model: "none",
          ok: true,
        }),
      runClaude: (req: ClaudeRequest) => {
        seen = req;
        return Promise.reject(new Error("여기까지"));
      },
      systemPromptFile: "sys.md",
      reviewPromptFile: "rev.md",
      answerSchemaJson: "{}",
    } as unknown as PipelineDeps;
    await expect(answerQuestion(deps, cardQuestion(claim(body, turns)))).rejects.toThrow(
      "여기까지",
    );
    return seen?.prompt ?? "";
  };
  const suggested = (level: number) => `권장 단계(사전 계산): ${String(level)}`;

  it("앞 대화를 섞어 푼 빈도·영향·공격성은 쓰지 않는다", async () => {
    const mixed = await prompt("", [turn("집에서도 안 보여요")]);
    const alone = await prompt("", []);
    expect(alone).toContain(suggested(6));
    expect(mixed).toContain(suggested(2));
  });
});
