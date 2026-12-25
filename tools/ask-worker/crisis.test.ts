// T-K1: 응급 절(A3), 워커 판정표(A5), 후속 짧은 답·카드(A6·A7), 스키마(A8). 합성 자료만.
import { describe, expect, it } from "vitest";
import { detectRedFlag, RED_FLAG_RULE_COUNT } from "../../server/ask/redflags.ts";
import {
  AnswerSchema,
  answerJsonSchema,
  followupJsonSchema,
  FollowupSchema,
  ModelAnswerSchema,
  ModelFollowupSchema,
} from "../../shared/ask-schema.ts";
import { hasForbiddenWord } from "../../shared/ask-forbidden.ts";
import { REASK_AS_PARENTING } from "../../shared/crisis.ts";
import type { ClaudeRequest, ClaudeRunner } from "./claude.ts";
import { crisisAnswer, crisisReply } from "./crisis.ts";
import { buildEmergencySection, loadEmergencyMd, RULE_NUMBERS_WITH_SECTIONS } from "./emergency.ts";
import { EMPTY_EXPANSION, type Expansion } from "./expand.ts";
import { answerFollowup, cardQuestion, threadContext } from "./followup.ts";
import { claimTurn, goodAnswer, goodFollowup, PACK, review } from "./fixtures.ts";
import { buildReaskSection, buildThreadSection } from "./family.ts";
import { decideCard } from "./loop.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";
import type { PromptQuestion } from "./prompts.ts";

describe("A3 알레르기·걸림·화상·추락", () => {
  const md = loadEmergencyMd();
  it.each([
    ["땅콩 먹고 입술이 부었어요", "I"],
    ["먹다가 켁켁거려요", "A"],
    ["화상을 입었어요", "H"],
    ["높은 데서 떨어졌어요", "E"],
  ])("%s → %s 절, B 절 없음", (text, section) => {
    const r = detectRedFlag(text);
    expect(r.redFlag).toBe(true);
    const em = buildEmergencySection(md, r.rules);
    expect(em.text).toContain(`## ${section}. `);
    expect(em.text).not.toContain("## B. ");
  });
  it.each([
    "온몸에 두드러기가 났어요",
    "목에 뭔가 걸렸어요",
    "뜨거운 국에 데었어요",
    "식탁에서 떨어졌어요",
    "미끄럼틀에서 떨어졌어요",
  ])("위급: %s", (text) => {
    expect(detectRedFlag(text).redFlag).toBe(true);
  });
  it("모든 규칙 번호에 응급 절이 있다", () => {
    expect([...RULE_NUMBERS_WITH_SECTIONS].sort((a, b) => a - b)).toEqual(
      Array.from({ length: RED_FLAG_RULE_COUNT }, (_, i) => i),
    );
  });
});

function setup(script: unknown[]): { deps: PipelineDeps; reqs: ClaudeRequest[] } {
  const reqs: ClaudeRequest[] = [];
  const runClaude: ClaudeRunner = (req) => {
    reqs.push(req);
    const next = script.shift();
    if (next === undefined) return Promise.reject(new Error("script empty"));
    return Promise.resolve({ output: next, ms: 1, model: "claude-opus-x" });
  };
  return {
    reqs,
    deps: {
      runClaude,
      buildPack: () => Promise.resolve(PACK),
      emergencyMd: loadEmergencyMd(),
      systemPromptFile: "sys.md",
      reviewPromptFile: "rev.md",
      answerSchemaJson: "{}",
      targetScore: 9.5,
      minPublishScore: 8.5,
      followup: { systemPromptFile: "fu.md", reviewPromptFile: "fur.md", schemaJson: "{}" },
    },
  };
}

/** 확장 분류를 정해 주는 가짜. */
const withModel = (deps: PipelineDeps, crisis: Expansion["crisis"]): PipelineDeps => ({
  ...deps,
  expand: () =>
    Promise.resolve({
      ok: true,
      model: "sonnet",
      expansion: { ...EMPTY_EXPANSION, crisis },
    }),
});

const ask = (body: string): PromptQuestion => ({
  body,
  askedBy: "테스트",
  redFlag: detectRedFlag(body).redFlag,
});
const red10 = () => goodAnswer({ level: 10 });

describe("A5 워커 판정표", () => {
  it("① 낱말 + 위급 없음 또는 17·18뿐 → 모델 호출 0번의 위기 답", async () => {
    for (const body of ["제가 아이를 때릴 것 같아요", "죽고 싶어요"]) {
      const { deps, reqs } = setup([]);
      let expanded = 0;
      const r = await answerQuestion(
        {
          ...deps,
          expand: () => {
            expanded += 1;
            return Promise.reject(new Error("no"));
          },
        },
        ask(body),
      );
      expect(reqs).toHaveLength(0);
      expect(expanded).toBe(0);
      expect(r).toMatchObject({ level: 10, reviewScore: 10, model: "code" });
      expect(r.answer.kind).toBe("crisis");
      expect(AnswerSchema.safeParse(r.answer).success).toBe(true);
    }
  });

  it("② 낱말 + 다른 위급 → 위급 답 + crisis", async () => {
    const { deps, reqs } = setup([red10(), review()]);
    const r = await answerQuestion(deps, ask("아이를 세게 흔들었어요 경련을 해요"));
    expect(reqs).toHaveLength(2);
    expect(r.answer).toMatchObject({ kind: "behavior", level: 10, crisis: ["shaken"] });
  });

  it("③ 낱말 없음 + 17·18 → 위급 답 + 분류, 분류가 없으면 unclear", async () => {
    const a = setup([red10(), review()]);
    const r = await answerQuestion(a.deps, ask("아이가 자해를 해요"));
    expect(r.answer).toMatchObject({ kind: "behavior", crisis: ["unclear"] });
    const b = setup([red10(), review()]);
    const s = await answerQuestion(withModel(b.deps, ["self"]), ask("아이가 자해를 해요"));
    expect(s.answer.crisis).toEqual(["self"]);
  });

  it("④ 낱말 없음 + 분류 있음 + 위급 없음 → 위기 답(작성·검토 없음)", async () => {
    const { deps, reqs } = setup([]);
    const r = await answerQuestion(withModel(deps, ["harm"]), ask("다 내려놓고 싶은 밤이에요"));
    expect(reqs).toHaveLength(0);
    expect(r.answer).toMatchObject({ kind: "crisis", crisis: ["harm"] });
  });

  it("⑤ 낱말 없음 + 분류 있음 + 다른 위급 → 위급 답 + 분류", async () => {
    const { deps } = setup([red10(), review()]);
    const r = await answerQuestion(withModel(deps, ["violence"]), ask("경련을 해요"));
    expect(r.answer).toMatchObject({ kind: "behavior", crisis: ["violence"] });
  });

  it("⑥ 둘 다 없으면 이전과 같다(crisis 칸 없음)", async () => {
    const { deps } = setup([goodAnswer(), review()]);
    const r = await answerQuestion(
      withModel(deps, []),
      ask("테스트아이가 밥을 안 먹고 친구를 때려요"),
    );
    expect(r.answer.kind).toBe("behavior");
    expect(r.answer).not.toHaveProperty("crisis");
  });

  it("확장이 실패하면 낱말만 쓴다", async () => {
    const { deps } = setup([red10(), review()]);
    const r = await answerQuestion(
      {
        ...deps,
        expand: () => Promise.resolve({ ok: false, model: "none", expansion: EMPTY_EXPANSION }),
      },
      ask("경련을 해요"),
    );
    expect(r.answer).not.toHaveProperty("crisis");
  });
});

const turnOf = (body: string, over: NonNullable<Parameters<typeof claimTurn>[0]> = {}) =>
  claimTurn({ ...over, turn: { body, ...over.turn } });

describe("후속 짧은 답·카드(A6·A7)", () => {
  it("턴 글의 낱말 → 모델 호출 없이 고정 짧은 답, 카드 갱신 없음", async () => {
    const { deps, reqs } = setup([]);
    const r = await answerFollowup(deps, turnOf("저 사라지고 싶어요"));
    expect(reqs).toHaveLength(0);
    expect(r.reply).toMatchObject({ crisis: ["self"], cardUpdate: { needed: false } });
    expect(FollowupSchema.safeParse(r.reply).success).toBe(true);
  });

  it("분류만 있어도 고정 짧은 답. 위기 카드이거나 「양육 질문」을 누른 질문이면 분류를 쓰지 않는다", async () => {
    const a = setup([]);
    const r = await answerFollowup(withModel(a.deps, ["harm"]), turnOf("잠은 어떻게 할까요"));
    expect(r.reply.crisis).toEqual(["harm"]);
    for (const over of [
      { thread: { card: crisisAnswer(["self"]) } },
      { turn: { reaskReason: REASK_AS_PARENTING } },
    ]) {
      const b = setup([goodFollowup(), review()]);
      const s = await answerFollowup(
        withModel(b.deps, ["self"]),
        turnOf("잠은 어떻게 할까요", over),
      );
      expect(s.reply.crisis).toBeUndefined();
      expect(b.reqs).toHaveLength(2);
    }
  });

  it("지금 카드가 위급+위기 답이어도 평범한 후속은 분류로 덮지 않는다", async () => {
    const card = { ...goodAnswer(), crisis: ["violence" as const] };
    const { deps, reqs } = setup([goodFollowup(), review()]);
    const r = await answerFollowup(
      withModel(deps, ["violence"]),
      turnOf("지금은 무엇을 지켜볼까요", { thread: { card } }),
    );
    expect(r.reply.crisis).toBeUndefined();
    expect(reqs).toHaveLength(2);
  });

  it("「양육 질문」 뒤 위급 후속의 카드는 원 질문을 분류하지 않는다(A7)", async () => {
    const c = claimTurn({
      stage: "card",
      turn: { body: "경련을 해요", redFlag: true },
      thread: {
        question: { ...claimTurn().thread.question, body: "사라지고 싶어요" },
        turns: [
          { by: "아빠", body: "", reply: null, kind: "reask", reaskReason: REASK_AS_PARENTING },
        ],
      },
    });
    expect(cardQuestion(c).crisis?.useModel).toBe(false);
    const { deps } = setup([red10(), review()]);
    const r = await answerQuestion(withModel(deps, ["self"]), cardQuestion(c));
    expect(r.answer.kind).toBe("behavior");
    expect(r.answer).not.toHaveProperty("crisis");
  });

  it("자해 규칙(17) + 확장 실패 → 위급 답 + unclear", async () => {
    const { deps } = setup([red10(), review()]);
    const r = await answerQuestion(
      {
        ...deps,
        expand: () => Promise.resolve({ ok: false, model: "none", expansion: EMPTY_EXPANSION }),
      },
      ask("아이가 자해를 해요"),
    );
    expect(r.answer.crisis).toEqual(["unclear"]);
  });

  it("지금 카드가 위기 답이면 카드 갱신이 필요해도 만들지 않는다", () => {
    const reply = goodFollowup({ cardUpdate: { needed: true, reason: "새 내용" } });
    const c = claimTurn({ thread: { card: crisisAnswer(["self"]) } });
    expect(decideCard(c, reply)).toEqual({ cardWanted: false, cardSkip: null });
    expect(decideCard(claimTurn(), reply).cardWanted).toBe(true);
  });

  it("A7 「양육 질문으로 답 받기」 카드 단계: 원 질문의 위기 말을 건너뛰고 보통 답, 이전 위기 답은 프롬프트에 없다", async () => {
    const card = crisisAnswer(["self"]);
    const c = claimTurn({
      stage: "card",
      turn: {
        kind: "reask",
        body: "",
        reaskReason: REASK_AS_PARENTING,
        reask: { count: 1, reason: REASK_AS_PARENTING, by: "아빠", previousAnswer: card },
      },
      thread: { card, question: { ...claimTurn().thread.question, body: "사라지고 싶어요" } },
    });
    // 권장 단계와 다른 합성 답이라 감점 뒤 재작성까지 간다
    const { deps, reqs } = setup([goodAnswer(), review(), goodAnswer(), review()]);
    const r = await answerQuestion(withModel(deps, ["self"]), cardQuestion(c));
    expect(r.answer.kind).toBe("behavior");
    expect(r.answer).not.toHaveProperty("crisis");
    expect(reqs[0]?.prompt).not.toContain(card.summary);
    expect(buildReaskSection(c.turn.reask)).not.toContain(card.summary);
    expect(buildThreadSection(threadContext(c))).not.toContain(card.summary);
  });

  it("A7 뒤의 새 위기 말은 다시 안내한다", async () => {
    const { deps } = setup([]);
    const c = turnOf("아이를 때릴 것 같아요", {
      thread: {
        turns: [
          { by: "아빠", body: "", reply: null, kind: "reask", reaskReason: REASK_AS_PARENTING },
        ],
      },
    });
    expect((await answerFollowup(deps, c)).reply.crisis).toEqual(["harm"]);
  });
});

describe("A8 모델 스키마는 그대로, 옛 답은 읽힌다", () => {
  it("모델 스키마에는 crisis 가 없다", () => {
    expect(JSON.stringify(answerJsonSchema())).not.toContain("crisis");
    expect(JSON.stringify(followupJsonSchema())).not.toContain("crisis");
    expect(ModelAnswerSchema.safeParse(crisisAnswer(["self"])).success).toBe(false);
    expect(ModelFollowupSchema.safeParse(crisisReply(["self"])).success).toBe(false);
  });
  it("옛 답·짧은 답(crisis 없음)은 그대로 읽힌다", () => {
    expect(AnswerSchema.safeParse(goodAnswer()).success).toBe(true);
    expect(FollowupSchema.safeParse(goodFollowup()).success).toBe(true);
  });
  it("kind 규칙: crisis 는 종류 필수·10단계·빈 배열, not_behavior 는 crisis 불가", () => {
    const ok = crisisAnswer(["self"]);
    const bad = (over: object) => AnswerSchema.safeParse({ ...ok, ...over }).success;
    expect(bad({ crisis: undefined })).toBe(false);
    expect(bad({ level: 4 })).toBe(false);
    expect(bad({ avoid: ["x"] })).toBe(false);
    expect(bad({ kind: "not_behavior", level: 1, levelTitle: "" })).toBe(false);
  });
  it("고정 문구에 판정 어휘가 없다", () => {
    const texts = [crisisAnswer(["self"]), crisisReply(["self"])].map((v) => JSON.stringify(v));
    for (const s of texts) expect(hasForbiddenWord(s), s).toBe(false);
  });
});
