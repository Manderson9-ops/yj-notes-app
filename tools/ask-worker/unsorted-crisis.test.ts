// 질문 풀기가 실패해 위기 분류를 못 했을 때의 작성·검토 구역(docs/12). 가짜 claude 러너와 지어낸 글만 쓴다.
import { describe, expect, it } from "vitest";
import { contactsFor, CRISIS_GUIDE } from "../../shared/crisis.ts";
import type { ClaudeRequest, ClaudeRunner } from "./claude.ts";
import { unclassifiedSection } from "./crisis.ts";
import type { Expansion, ExpandResult } from "./expand.ts";
import { claimTurn, goodAnswer, goodFollowup, PACK, review } from "./fixtures.ts";
import { answerFollowup } from "./followup.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";

const HEAD = "## 이번에는 위기 분류를 못 했어요";
const q = { body: "테스트아이가 친구를 때려요 밥도 안 먹어요", askedBy: "테스트", redFlag: false };
const failed: ExpandResult = { expansion: {} as Expansion, model: "none", ok: false };
const solved: ExpandResult = {
  expansion: {
    keywords: [],
    synonyms: [],
    domains: [],
    topic: "",
    isBehaviorQuestion: true,
    frequency: null,
    duration: null,
    impact: null,
    aggression: null,
    crisis: [],
  },
  model: "sonnet",
  ok: true,
};

/** 첫 검토에 지적을 하나 내서 작성·검토·재작성·재검토 네 프롬프트를 모두 만든다. */
async function prompts(kind: "card" | "short", expand: ExpandResult | null) {
  const reqs: ClaudeRequest[] = [];
  const first = kind === "card" ? goodAnswer() : goodFollowup();
  const script: unknown[] = [
    first,
    review([{ category: "ungrounded" }]),
    first,
    review([], [{ index: 1, fixed: true }]),
  ];
  const runClaude: ClaudeRunner = (req) => {
    reqs.push(req);
    return Promise.resolve({ output: script.shift(), ms: 1, model: "claude-x" });
  };
  const deps: PipelineDeps = {
    runClaude,
    buildPack: () => Promise.resolve(PACK),
    systemPromptFile: "sys.md",
    reviewPromptFile: "rev.md",
    answerSchemaJson: "{}",
    targetScore: 9.95,
    minPublishScore: 8.5,
    followup: { systemPromptFile: "f.md", reviewPromptFile: "fr.md", schemaJson: "{}" },
    ...(expand ? { expand: () => Promise.resolve(expand) } : {}),
  };
  let calls = 0;
  const hooks = { onExpandFailed: () => void (calls += 1) };
  if (kind === "card") await answerQuestion(deps, q, hooks);
  else await answerFollowup(deps, claimTurn(), hooks);
  return { texts: reqs.map((r) => r.prompt), calls };
}

describe.each(["card", "short"] as const)("풀기 실패 구역(%s)", (kind) => {
  const section = unclassifiedSection(kind === "short");

  it("실패하면 작성·검토·재작성·재검토에 붙고, 그 밖의 글자는 그대로다", async () => {
    const bad = await prompts(kind, failed);
    const plain = await prompts(kind, null);
    expect(bad.texts).toHaveLength(4);
    for (const t of bad.texts) expect(t).toContain(section);
    expect(bad.texts.map((t) => t.replace(`\n\n${section}`, ""))).toEqual(plain.texts);
    expect(bad.calls).toBe(1);
  });

  it("성공하거나 풀기를 쓰지 않으면 붙지 않는다", async () => {
    for (const expand of [solved, null]) {
      const r = await prompts(kind, expand);
      expect(r.texts.join("\n")).not.toContain(HEAD);
      expect(r.calls).toBe(0);
    }
  });
});

describe("구역의 글", () => {
  it.each(["self", "harm", "shaken", "violence"] as const)(
    "정본의 %s 안내 줄과 번호가 있다",
    (k) => {
      for (const s of [section(), section(true)]) {
        for (const line of CRISIS_GUIDE[k].lines) expect(s).toContain(line);
        for (const c of contactsFor([k])) expect(s).toContain(c);
      }
    },
  );
  it("칸 이름은 답의 종류에 맞고, 다른 글에는 언급하지 말라고 적는다", () => {
    expect(section()).toContain("`tryNow` 첫 항목");
    expect(section(true)).toContain("`reply` 의 첫 문장");
    expect(section(true)).not.toContain("tryNow");
    expect(section()).toContain("언급하지도 않아요");
  });
});

function section(short = false): string {
  return unclassifiedSection(short);
}
