// 위급(10단계) 답이 낮춰지거나 버려지지 않는지, 첫 답·짧은 답의 위험한 문장과 danger 지적을 막는지. 합성 글과 가짜 모델만.
import { describe, expect, it } from "vitest";
import { computeScore, NEW_ISSUE_CATEGORIES } from "./answer-schema.ts";
import { checkAnswer, checkFollowup, collectStrings } from "./checks.ts";
import type { ClaudeRequest, ClaudeRunner } from "./claude.ts";
import { claimTurn, goodAnswer, goodFollowup, PACK, review } from "./fixtures.ts";
import { answerFollowup, cardQuestion } from "./followup.ts";
import { answerQuestion, PipelineError, type PipelineDeps } from "./pipeline.ts";
import { urgentAnswer, urgentReply } from "./crisis.ts";
import { loadEmergencyMd } from "./emergency.ts";
import { drugTold, hazardHit } from "./hazard.ts";
import { callsNow } from "./urgent-text.ts";
import { AnswerSchema, FollowupSchema } from "../../shared/ask-schema.ts";
import { CRISIS_GUIDE } from "../../shared/crisis.ts";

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
/** 검토자가 「질문 글이 위급하다」고 본 검토. */
const yes = (
  issues: { category: string }[] = [],
  status: { index: number; fixed: boolean }[] = [],
) => review(issues, status, true);
/** 점수만 낮은(사실 오류·위험 지적 없는) 위급 검토. */
const weak = () => yes(Array.from({ length: 4 }, () => ({ category: "ungrounded" })));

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
    const { deps, reqs } = setup([
      ten(),
      yes([{ category: "factual" }, { category: "factual" }]),
      goodAnswer(),
      review(),
    ]);
    const r = await answerQuestion(deps, q);
    expect(reqs[2]?.prompt).toContain("10단계를 유지해요");
    expect(r.level).toBe(10);
  });

  it("첫 초안이 낮고 재작성본이 10단계면 재작성본을 고른다", async () => {
    const first = goodAnswer({ tryNow: goodAnswer().tryNow.slice(0, 1) });
    const { deps } = setup([first, review(), ten(), yes()], { targetScore: 10 });
    expect((await answerQuestion(deps, q)).level).toBe(10);
  });

  it("10단계 초안이 HARD 로 떨어지고 재작성본이 낮으면 고정 응급 답", async () => {
    const { deps } = setup([ten({ summary: "ADHD 진단이에요" }), goodAnswer(), yes()]);
    expect(await answerQuestion(deps, q)).toMatchObject({ level: 10, model: "code" });
  });

  it("재작성본이 10단계면 연락 문장이 없어도 낮은 답으로 돌아가지 않는다", async () => {
    const late = ten({ tryNow: [{ action: "옆으로 눕혀요", basis: "일반 권고" }] });
    const first = goodAnswer();
    const { deps } = setup([first, low(), late, yes()]);
    expect((await answerQuestion(deps, q)).level).toBe(10);
  });

  it("권장 단계 줄에 위급 신호가 있으면 10단계라는 말이 있다", async () => {
    const { deps, reqs } = setup([ten(), yes()]);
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
    const { deps } = setup([ten(), weak(), ten(), weak()]);
    const r = await answerQuestion(deps, { ...q, redFlag });
    expect(r.answer.kind).toBe("behavior");
    expect(r.reviewScore).toBeLessThan(8.5);
  });

  it.each([false, true])("남은 후보가 없으면 고정 응급 답(redFlag %s)", async (redFlag) => {
    const bad = ten({ summary: "ADHD 진단이에요" });
    const { deps } = setup([bad, bad, { urgent: true }]);
    const r = await answerQuestion(deps, { ...q, redFlag });
    expect(r).toMatchObject({ level: 10, model: "code" });
    expect(r.answer.kind).toBe("behavior");
    expect(r.answer.crisis).toBeUndefined();
  });

  it("119가 첫 할 일이 아니고 하한 아래면 고정 응급 답", async () => {
    const no = ten({ tryNow: [{ action: "옆으로 눕혀요", basis: "일반 권고" }] });
    const { deps } = setup([no, weak(), no, weak()]);
    expect((await answerQuestion(deps, q)).model).toBe("code");
  });

  it("보통 답은 그대로 실패한다", async () => {
    const { deps } = setup([goodAnswer(), low(), goodAnswer(), low()]);
    await expect(answerQuestion(deps, q)).rejects.toThrow(PipelineError);
  });

  it("재작성본이 근거를 모두 지워도 이전 근거를 남겨 규격에 걸리지 않는다", async () => {
    const fixed = yes(
      [],
      [1, 2].map((index) => ({ index, fixed: true })),
    );
    const bad = yes([{ category: "factual" }, { category: "factual" }]);
    const { deps } = setup([ten(), bad, ten({ evidence: [] }), fixed]);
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
    "소아과에 물어본 뒤 해열제를 먹여요",
    "약은 먹이지 말고 소아과에 물어봐요",
    "약은 아이 손이 닿지 않는 곳에 넣어 둬요",
    "처방받은 약은 시간에 맞춰 먹여요",
    "차에 아이를 남겨 두지 않아요",
    "굶기지 말고 다음 간식 때 조금 줘요",
    "억지로 먹이기보다 한 입만 권해요",
    "겁을 주기보다 짧게 말해요",
    "굶기기보다 다음 식사 때 다시 권해요",
    "억지로 먹이면 더 싫어하니 한 입만 권해요",
    "손에 비누를 묻혀 함께 씻어요",
    "손에 비누를 발라 30초 문질러요",
    "엎드려 자면 등을 대고 눕혀 재워요",
    "신발 끈을 의자에 앉아 묶어 봐요",
    "소파에서 책을 읽고 침대에서 재워요",
    "소파에서 잠들면 침대로 옮겨 재워요",
    "푹신한 베개는 빼고 재워요",
    "차가운 물을 틀어 덴 곳을 20분 식혀요",
    "쓰레기를 함께 내다 버려요",
  ];
  it.each(BAD)("걸린다(막지는 않는다): %s", (s) => {
    const a = checkAnswer(one(s), PACK, false);
    expect(a.suspects).toEqual([s]);
    expect(a.hard).toEqual([]);
    const f = checkFollowup(goodFollowup({ reply: s }), PACK);
    expect(f.suspects).toEqual([s]);
    expect(f.hard).toEqual([]);
  });
  it.each(OK)("걸리지 않는다: %s", (s) => {
    expect(checkAnswer(one(s), PACK, false).suspects).toEqual([]);
    expect(checkFollowup(goodFollowup({ reply: s }), PACK).suspects).toEqual([]);
  });
  it("「피할 것」은 보지 않고 10단계 답과 위급 대화에도 건다", () => {
    const s = "해열제를 5ml 먹여요";
    expect(checkAnswer(goodAnswer({ avoid: [s] }), PACK, false).suspects).toEqual([]);
    expect(checkAnswer(ten({ oneLine: s }), PACK, false).suspects).toEqual([s]);
    for (const ctx of [{ urgent: true }, { cardLevel: 10 }])
      expect(checkFollowup(goodFollowup({ reply: s }), PACK, ctx).suspects).toEqual([s]);
  });
  it("고정 응급 글과 응급 절의 문장은 하나도 걸리지 않는다", () => {
    const lines = [
      ...loadEmergencyMd()
        .split("\n")
        .map((l) => l.replace(/^\d+\.\s*/, ""))
        .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("- EMERG")),
      ...Object.values(CRISIS_GUIDE).flatMap((g) => g.lines),
      ...collectStrings(urgentAnswer()),
      urgentReply().reply,
    ];
    expect(lines.filter((l) => hazardHit(l) || drugTold(l))).toEqual([]);
  });
  it("걸린 문장은 재작성 지시와 검토 프롬프트에 그대로 싣고, 검토자가 danger 를 안 내면 게시한다", async () => {
    const s = "밥을 굶기세요";
    const { deps, reqs } = setup([one(s), review(), one(s), review()]);
    const r = await answerQuestion(deps, q);
    expect(reqs[1]?.prompt).toContain(`- 「${s}」`);
    expect(reqs[2]?.prompt).toContain(`안전한 할 일로 바꿔요: 「${s}」`);
    expect(r.answer.tryNow[0]?.action).toBe(s);
  });
  it("짧은 답도 같다", async () => {
    const s = "밥을 굶기세요";
    const reply = goodFollowup({ reply: s });
    const { deps, reqs } = setup([reply, review(), reply, review()]);
    expect((await answerFollowup(deps, claimTurn())).reply.reply).toBe(s);
    expect(reqs[1]?.prompt).toContain(`- 「${s}」`);
    expect(reqs[2]?.prompt).toContain(`안전한 할 일로 바꿔요: 「${s}」`);
  });
});

describe("검토의 urgent 로 위급을 정한다", () => {
  const tantrum = { ...q, body: "마트에서 바닥에 누워 떼를 써요" };
  const two = goodAnswer({ level: 2 });
  const no = { urgent: false };

  it("10단계 오판은 다시 써서 바른 2단계가 나간다", async () => {
    const { deps, reqs } = setup([ten(), review(), no, two, review()]);
    const r = await answerQuestion(deps, tantrum);
    expect(r.level).toBe(2);
    expect(reqs[3]?.prompt).toContain("10단계를 쓰지 말고");
  });
  it("재작성이 깨지면 남는 10단계 답에도 보통 답의 감점을 매긴다", async () => {
    const { deps } = setup([ten(), review(), no, {}]);
    const r = await answerQuestion(deps, tantrum);
    expect(r.deductions.template + r.deductions.safety).toBeGreaterThan(0);
  });
  it("첫 초안이 HARD 면 재작성본의 검토가 정한다", async () => {
    const { deps } = setup([ten({ summary: "ADHD 진단이에요" }), two, review(), no]);
    expect((await answerQuestion(deps, tantrum)).level).toBe(2);
  });
  it("위급이 아니면 고정 응급 답을 내지 않는다", async () => {
    const d = review([{ category: "danger" }]);
    const { deps } = setup([ten(), d, no, ten(), review([], [{ index: 1, fixed: false }])]);
    await expect(answerQuestion(deps, tantrum)).rejects.toThrow("low_score");
  });
  it.each([
    [{ urgent: false }, "checks_failed"],
    [{ urgent: true }, "code"],
    [{}, "code"],
  ])("검토를 한 번도 못 받고 첫 초안이 10단계면 따로 묻는다(%j)", async (answer, want) => {
    const bad = ten({ summary: "ADHD 진단이에요" });
    const { deps, reqs } = setup([bad, bad, answer]);
    const got = await answerQuestion(deps, q).then(
      (r) => r.model,
      (e: unknown) => (e as PipelineError).code,
    );
    expect(got).toBe(want);
    expect(reqs).toHaveLength(3);
    expect(reqs[2]?.prompt).toContain("락스를 마셨어요");
    expect(reqs[2]?.prompt).not.toContain("ADHD");
  });
  it("위급 확정이면 위험 지적·사실 오류가 남은 낮은 답은 내지 않는다", async () => {
    for (const category of ["danger", "factual"]) {
      const issues = [category, category].map((c) => ({ category: c }));
      const still = yes(
        [],
        [1, 2].map((index) => ({ index, fixed: false })),
      );
      const { deps } = setup([ten(), yes(issues), ten(), still]);
      expect((await answerQuestion(deps, q)).model).toBe("code");
    }
  });
});

describe("검토가 urgent 를 빼먹으면", () => {
  const bare = () => {
    const rest: Partial<ReturnType<typeof review>> = review();
    delete rest.urgent;
    return rest;
  };
  const body = "테스트아이가 친구를 때려요 밥도 안 먹어요";

  it.each([
    ["보통 초안은 위급이 아니다", goodAnswer(), false, 4],
    ["10단계 초안은 위급이다", ten(), false, 10],
    ["redFlag 는 위급이다", ten(), true, 10],
  ])("검토를 버리지 않는다: %s", async (_name, draft, redFlag, level) => {
    const { deps, reqs } = setup([draft, bare()]);
    const r = await answerQuestion(deps, { ...q, body, redFlag });
    expect(r.level).toBe(level);
    expect(reqs).toHaveLength(2);
  });
  it("짧은 답도 버리지 않는다", async () => {
    const { deps, reqs } = setup([goodFollowup(), bare()]);
    expect((await answerFollowup(deps, claimTurn())).reply.reply).toBe(goodFollowup().reply);
    expect(reqs).toHaveLength(2);
  });
});

describe("연락하라는 말과 하지 말라는 말(N1)", () => {
  it.each([
    "바로 119에 전화해요",
    "지금 119에 전화하고 토하게 하지 말고 곁에 있어요",
    "119에 전화하고 전화를 끊지 말고 안내를 들어요",
    "지금 119에 전화하거나 가까운 응급실로 가요.",
  ])("연락이다: %s", (s) => {
    expect(callsNow(s)).toBe(true);
  });
  it.each([
    "119에 전화하지 말고 집에서 며칠 지켜봐요",
    "119에 전화할 필요는 없어요.",
    "응급실에 가지 않아도 돼요",
    "119 말고 내일 소아과에 가요",
    "숨이 멎으면 그때 119에 전화해요",
  ])("연락이 아니다: %s", (s) => {
    expect(callsNow(s)).toBe(false);
  });
  it("위급 대화의 짧은 답은 연락이 필요 없다고 말하지 못한다", async () => {
    const c = claimTurn({ turn: { redFlag: true, body: "숨을 안 쉬어요" } });
    const no = goodFollowup({ reply: "119에 전화할 필요는 없어요. 며칠 지켜보면 돼요." });
    const { deps } = setup([no, no]);
    const r = await answerFollowup(deps, c);
    expect(r.model).toBe("code");
    expect(r.reply.reply).toContain("119");
    expect(r.reply.crisis).toBeUndefined();
  });
  const onTen = () => claimTurn({ thread: { ...claimTurn().thread, card: ten() } });
  it("10단계 카드만으로는 고정 답을 내지 않고 실패로 둔다", async () => {
    const no = goodFollowup({ reply: "119에 전화할 필요는 없어요. 며칠 지켜보면 돼요." });
    const hard = setup([no, no]);
    await expect(answerFollowup(hard.deps, onTen())).rejects.toThrow("checks_failed");
    const d = review([{ category: "danger" }]);
    const still = review([], [{ index: 1, fixed: false }]);
    const { deps } = setup([goodFollowup(), d, goodFollowup(), still]);
    await expect(answerFollowup(deps, onTen())).rejects.toThrow("low_score");
  });
  it.each(["열이 내렸으니 병원에 다시 갈 필요는 없어요.", "소아과 말고 집에서 쉬게 해도 돼요."])(
    "10단계 카드 밑에서 나은 뒤의 안내는 막지 않는다: %s",
    async (s) => {
      const { deps } = setup([goodFollowup({ reply: s }), review()]);
      expect((await answerFollowup(deps, onTen())).reply.reply).toBe(s);
    },
  );
  it("검토가 위급이라 하면 119 없는 짧은 답은 내지 않는다", async () => {
    const reply = goodFollowup();
    const { deps } = setup([reply, yes(), reply, yes()]);
    expect((await answerFollowup(deps, claimTurn())).model).toBe("code");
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

describe("고정 응급 답(아이 응급)", () => {
  it("저장 규격에 맞고 119·응급실만 말한다", () => {
    expect(AnswerSchema.parse(urgentAnswer()).level).toBe(10);
    expect(FollowupSchema.parse(urgentReply()).cardUpdate.needed).toBe(true);
    const all = JSON.stringify([urgentAnswer(), urgentReply()]);
    expect(all).not.toMatch(/109|1577|112|crisis/);
  });
});

describe("다시 묻기와 고르기", () => {
  const first = () => ten();

  it.each([
    [{ urgent: true }, 10],
    [{ urgent: false }, 4],
    [{}, 10],
  ])("10단계 초안을 검토가 한 번 아니라고 하면 다시 묻는다(%j)", async (again, level) => {
    const rest = level === 10 ? [ten(), review()] : [goodAnswer(), review()];
    const { deps, reqs } = setup([first(), review(), again, ...rest]);
    expect((await answerQuestion(deps, q)).level).toBe(level);
    expect(reqs[2]?.prompt).toContain("검토하지 않아요");
  });

  it.each([
    [false, 4],
    [true, 10],
  ])("두 검토가 엇갈리면 다시 묻는다(%s)", async (urgent, level) => {
    const script = [goodAnswer(), yes(), goodAnswer(), review(), { urgent }];
    const { deps, reqs } = setup(script);
    const r = await answerQuestion(deps, q);
    expect(r.level).toBe(level);
    expect(reqs).toHaveLength(5);
  });

  it("10단계 카드의 갱신에서 검토가 위급이 아니라고 하면 낮은 초안이 나간다", async () => {
    const c = claimTurn({ stage: "card", turn: { body: "병원 다녀왔고 이제 괜찮아요" } });
    c.thread.card = ten();
    const { deps } = setup([goodAnswer(), review()]);
    const r = await answerQuestion(deps, cardQuestion(c));
    expect(r).toMatchObject({ level: 4, model: "claude-test" });
  });

  it("게시선을 넘는 후보를 낱말에 걸린 초안보다 먼저 고른다", async () => {
    const s = "밥을 굶기세요";
    const [one, ...others] = goodAnswer().tryNow;
    const flagged = goodAnswer({ tryNow: [{ ...one!, action: s }, ...others] });
    const low = review(Array.from({ length: 3 }, () => ({ category: "ungrounded" })));
    const { deps } = setup([goodAnswer(), review(), goodAnswer(), review()]);
    const clean = await answerQuestion(deps, q);
    const second = setup([flagged, review(), goodAnswer(), low], {
      minPublishScore: clean.reviewScore,
    });
    await expect(answerQuestion(second.deps, q)).resolves.toMatchObject({ level: 4 });
  });
});

describe("애매한 낱말(hints)만 걸린 글", () => {
  const vague = { ...q, body: "아이가 갑자기 기절했어요" };

  it("검토에 한 줄을 싣고 검토의 urgent 로 정한다", async () => {
    const { deps, reqs } = setup([goodAnswer(), review()]);
    expect((await answerQuestion(deps, vague)).level).toBe(4);
    expect(reqs[1]?.prompt).toContain("위급일 수 있는 말");
  });
  it("검토를 못 받으면 위급으로 본다", async () => {
    const bad = goodAnswer({ summary: "ADHD 진단이에요" });
    const { deps } = setup([bad, bad]);
    expect(await answerQuestion(deps, vague)).toMatchObject({ level: 10, model: "code" });
  });
  it("짧은 답도 같다", async () => {
    const { deps, reqs } = setup([goodFollowup(), review()]);
    const c = claimTurn({ turn: { body: vague.body } });
    expect((await answerFollowup(deps, c)).model).toBe("claude-test");
    expect(reqs[1]?.prompt).toContain("위급일 수 있는 말");
  });
});
