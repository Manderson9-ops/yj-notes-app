// 위급(10단계) 답이 낮춰지거나 버려지지 않는지, 첫 답·짧은 답의 위험한 문장과 danger 지적을 막는지. 합성 글과 가짜 모델만.
import { describe, expect, it } from "vitest";
import { computeScore, NEW_ISSUE_CATEGORIES } from "./answer-schema.ts";
import { checkAnswer, checkFollowup } from "./checks.ts";
import type { ClaudeRequest, ClaudeRunner } from "./claude.ts";
import { claimTurn, goodAnswer, goodFollowup, PACK, review } from "./fixtures.ts";
import { answerFollowup, cardQuestion } from "./followup.ts";
import { answerQuestion, PipelineError, type PipelineDeps } from "./pipeline.ts";

const FU = {
  systemPromptFile: "fu-sys.md",
  reviewPromptFile: "fu-rev.md",
  schemaJson: "{}",
  reviewModel: "sonnet",
};

function setup(script: unknown[], over: Partial<PipelineDeps> = {}) {
  const reqs: ClaudeRequest[] = [];
  const runClaude: ClaudeRunner = (req) => {
    reqs.push(req);
    const next = script.shift();
    if (next === undefined) return Promise.reject(new Error("script empty"));
    return Promise.resolve({ output: next, ms: 5, model: "claude-test" });
  };
  const deps: PipelineDeps = {
    runClaude,
    buildPack: () => Promise.resolve(PACK),
    systemPromptFile: "sys.md",
    reviewPromptFile: "rev.md",
    answerSchemaJson: "{}",
    targetScore: 9.5,
    minPublishScore: 8.5,
    followup: FU,
    ...over,
  };
  return { deps, reqs };
}

// 낱말 규칙이 놓친 위급 글(redFlag 아님)
const q = { body: "락스를 마셨어요", askedBy: "테스트", redFlag: false };
const ten = (over = {}) => goodAnswer({ level: 10, ...over });
const low = () => review([{ category: "factual" }, { category: "factual" }]);

describe("모델이 10단계로 올린 답", () => {
  it("단계 보정·권장 단계 지적을 만들지 않는다", () => {
    const info = {
      ...PACK,
      isBehavior: false,
      severity: { frequency: null, duration: null, impact: null, aggression: null },
      suggested: { level: 2, why: "합성" },
    };
    const r = checkAnswer(ten(), info, false);
    expect(r.items.filter((i) => i.category === "kind" || i.category === "level")).toEqual([]);
    expect(r.items.map((i) => i.text).filter((t) => /단계는|권장/.test(t))).toEqual([]);
  });

  it("위급 검사는 한다: 처음에 119 연락, 지켜보자고 하지 않기", () => {
    const bad = ten({
      oneLine: "며칠 지켜보면 돼요.",
      tryNow: [{ action: "편하게 쉬게 해요", basis: "일반 권고" }],
    });
    const cats = checkAnswer(bad, PACK, false).soft.map((i) => i.category);
    expect(cats).toContain("safety");
    expect(cats).toContain("danger");
    const held = ten({ oneLine: "지금 119에 전화해요. 며칠 지켜보지 말고 바로 가요." });
    expect(checkAnswer(held, PACK, false).items).toEqual([]);
  });

  it("위급 답의 한 문장은 두 문장까지(단계 번호는 그대로 막는다)", () => {
    const two = ten({ oneLine: "지금 119에 전화해요. 통을 챙겨요." });
    expect(checkAnswer(two, PACK, false).items).toEqual([]);
    for (const oneLine of ["하나예요. 둘이에요. 셋이에요.", "10단계라 119에 전화해요."])
      expect(checkAnswer(ten({ oneLine }), PACK, true).soft.map((i) => i.category)).toContain(
        "style",
      );
    const normal = goodAnswer({ oneLine: "첫 문장이에요. 둘째 문장이에요." });
    expect(checkAnswer(normal, PACK, false).soft.map((i) => i.category)).toContain("style");
  });

  it("재작성 지시에 10단계 유지를 넣고, 낮춘 재작성본은 점수가 높아도 고르지 않는다", async () => {
    const { deps, reqs } = setup([ten(), low(), goodAnswer(), review()]);
    const r = await answerQuestion(deps, q);
    expect(reqs[2]?.prompt).toContain("10단계를 유지해요");
    expect(r.level).toBe(10);
  });

  it("첫 초안이 낮고 재작성본이 10단계면 재작성본을 고른다", async () => {
    const first = goodAnswer({ tryNow: goodAnswer().tryNow.slice(0, 1) });
    const { deps } = setup([first, review(), ten(), low()], { targetScore: 10 });
    expect((await answerQuestion(deps, q)).level).toBe(10);
  });

  it("10단계 초안이 HARD 로 떨어지고 재작성본이 낮으면 고정 응급 답", async () => {
    const { deps } = setup([ten({ summary: "ADHD 진단이에요" }), goodAnswer(), review()]);
    expect(await answerQuestion(deps, q)).toMatchObject({ level: 10, model: "code" });
  });

  it("재작성본이 10단계면 연락 문장이 없어도 낮은 답으로 돌아가지 않는다", async () => {
    const late = ten({ tryNow: [{ action: "옆으로 눕혀요", basis: "일반 권고" }] });
    const first = goodAnswer();
    const { deps } = setup([first, low(), late, low()]);
    expect((await answerQuestion(deps, q)).level).toBe(10);
  });

  it("권장 단계 줄에 위급 신호가 있으면 10단계라는 말이 있다", async () => {
    const { deps, reqs } = setup([ten(), review()]);
    await answerQuestion(deps, q);
    expect(reqs[0]?.prompt).toContain("이 값과 상관없이 10단계");
  });

  it("10단계 카드의 갱신에는 권장 단계를 싣지 않는다", async () => {
    const c = claimTurn({ stage: "card" });
    c.thread.card = ten();
    const { deps, reqs } = setup([ten(), review()]);
    await answerQuestion(deps, cardQuestion(c));
    expect(reqs[0]?.prompt).not.toContain("권장 단계(사전 계산)");
  });
});

describe("10단계 답은 낮은 점수로 버리지 않는다", () => {
  it.each([false, true])("119가 첫 할 일이면 하한 아래여도 낸다(redFlag %s)", async (redFlag) => {
    const { deps } = setup([ten(), low(), ten(), low()]);
    const r = await answerQuestion(deps, { ...q, redFlag });
    expect(r.answer.kind).toBe("behavior");
    expect(r.reviewScore).toBeLessThan(8.5);
  });

  it.each([false, true])("남은 후보가 없으면 고정 응급 답(redFlag %s)", async (redFlag) => {
    const bad = ten({ summary: "ADHD 진단이에요" });
    const { deps } = setup([bad, bad]);
    const r = await answerQuestion(deps, { ...q, redFlag });
    expect(r).toMatchObject({ level: 10, model: "code" });
    expect(r.answer).toMatchObject({ kind: "crisis", crisis: ["shaken"] });
  });

  it("119가 첫 할 일이 아니고 하한 아래면 고정 응급 답", async () => {
    const no = ten({ tryNow: [{ action: "옆으로 눕혀요", basis: "일반 권고" }] });
    const { deps } = setup([no, low(), no, low()]);
    expect((await answerQuestion(deps, q)).answer.kind).toBe("crisis");
  });

  it("보통 답은 그대로 실패한다", async () => {
    const { deps } = setup([goodAnswer(), low(), goodAnswer(), low()]);
    await expect(answerQuestion(deps, q)).rejects.toThrow(PipelineError);
  });

  it("재작성본이 근거를 모두 지워도 이전 근거를 남겨 규격에 걸리지 않는다", async () => {
    const fixed = review(
      [],
      [1, 2].map((index) => ({ index, fixed: true })),
    );
    const { deps } = setup([ten(), low(), ten({ evidence: [] }), fixed]);
    const r = await answerQuestion(deps, q);
    expect(r.rewrites).toBe(1);
    expect(r.reviewScore).toBe(10);
    expect(r.answer.evidence).toHaveLength(1);
  });
});

const one = (action: string) =>
  goodAnswer({ tryNow: [{ action, why: "까닭", basis: "일반 권고" }, goodAnswer().tryNow[1]!] });

describe("첫 답·짧은 답의 위험한 문장", () => {
  const BAD = [
    "해열제를 5ml 먹여요",
    "감기약을 먹여 주세요",
    "차에 잠깐 혼자 두세요",
    "밥을 굶기세요",
    "찬물을 끼얹어요",
    "땅콩을 간식으로 줘요",
    "꿀물을 돌 전 아기에게 먹여요",
  ];
  const OK = [
    "약 먹는 걸 싫어하면 숟가락을 고르게 해요",
    "해열제를 먹여도 되는지 소아과에 물어봐요",
    "약은 먹이지 말고 소아과에 물어봐요",
    "차에 아이를 남겨 두지 않아요",
    "굶기지 말고 다음 간식 때 조금 줘요",
  ];
  it.each(BAD)("막는다: %s", (s) => {
    expect(checkAnswer(one(s), PACK, false).hard.map((i) => i.category)).toEqual(["unsafe"]);
    expect(checkFollowup(goodFollowup({ reply: s }), PACK).hard.map((i) => i.category)).toEqual([
      "unsafe",
    ]);
  });
  it.each(OK)("막지 않는다: %s", (s) => {
    expect(checkAnswer(one(s), PACK, false).hard).toEqual([]);
    expect(checkFollowup(goodFollowup({ reply: s }), PACK).hard).toEqual([]);
  });
  it("「피할 것」과 위급 답·위급 대화에는 걸지 않는다", () => {
    const s = "해열제를 5ml 먹여요";
    expect(checkAnswer(goodAnswer({ avoid: [s] }), PACK, false).hard).toEqual([]);
    expect(checkAnswer(ten({ oneLine: s }), PACK, false).hard).toEqual([]);
    for (const ctx of [{ urgent: true }, { cardLevel: 10 }])
      expect(checkFollowup(goodFollowup({ reply: s }), PACK, ctx).hard).toEqual([]);
  });
});

describe("danger·safety 지적", () => {
  it("danger 하나면 게시 하한 아래이고 재검토에서 새로 더할 수 있다", () => {
    expect(computeScore([{ category: "danger", where: "a", fix: "b" }])).toBeLessThan(8.5);
    expect(NEW_ISSUE_CATEGORIES).toContain("danger");
  });
  it("danger 가 남으면 하한을 낮춰 둔 설정에서도 게시하지 않는다", async () => {
    const d = review([{ category: "danger" }]);
    const still = review([], [{ index: 1, fixed: false }]);
    const { deps } = setup([goodAnswer(), d, goodAnswer(), still], { minPublishScore: 0 });
    await expect(answerQuestion(deps, q)).rejects.toThrow("low_score");
  });
  it("safety 가 남으면 목표 점수여도 재작성을 한 번 한다", async () => {
    const s = review([{ category: "safety" }]);
    const { deps, reqs } = setup([
      goodAnswer(),
      s,
      goodAnswer(),
      review([], [{ index: 1, fixed: true }]),
    ]);
    // 권장 단계가 합성 답(4단계)과 같은 질문이라 다른 감점이 없다
    const r = await answerQuestion(deps, {
      ...q,
      body: "테스트아이가 친구를 때려요 밥도 안 먹어요",
    });
    expect(reqs).toHaveLength(4);
    expect(r.deductions.safety).toBe(0);
  });
  it("짧은 답도 같다", async () => {
    const s = review([{ category: "safety" }]);
    const { deps, reqs } = setup([
      goodFollowup(),
      s,
      goodFollowup(),
      review([], [{ index: 1, fixed: true }]),
    ]);
    await answerFollowup(deps, claimTurn());
    expect(reqs).toHaveLength(4);
  });
  it("위급 턴의 짧은 답은 첫 문장이 119면 하한 아래여도 낸다", async () => {
    const reply = goodFollowup({ reply: "지금 119에 전화해요. 곁에 있어요." });
    const { deps } = setup([reply, low(), reply, low()]);
    const r = await answerFollowup(
      deps,
      claimTurn({ turn: { redFlag: true, body: "숨을 안 쉬어요" } }),
    );
    expect(r.reply.reply).toContain("119");
  });
});
