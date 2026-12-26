// 위급 질문의 답 재료에는 상담 안내·K-DST·K-SIED·집에 묻는 한 줄이 없다(T-K8).
// 진짜 context.py 를 합성 픽스처(임시 폴더)로만 돌리고 모델은 부르지 않는다.
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { detectRedFlag } from "../../server/ask/redflags.ts";
import type { ClaudeRequest } from "./claude.ts";
import type { ClaimedTurn } from "./client.ts";
import { loadConfig } from "./config.ts";
import type { Expansion } from "./expand.ts";
import { goodAnswer, goodFollowup, review } from "./fixtures.ts";
import { answerFollowup, cardQuestion } from "./followup.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";
import type { PromptQuestion } from "./prompts.ts";
import { makeFixture, makePipelineDeps } from "./worker.ts";

const python = process.env.PYTHON_BIN ?? "python";
const SENTENCES = ["갑자기 말을 안 해요", "갑자기 걷지 못해요"];
const CARE = /상담 안내|K-DST|K-SIED/;

const expansion: Expansion = {
  topic: "말·걷기 변화",
  keywords: ["말"],
  synonyms: [],
  domains: ["skill_loss", "language"],
  isBehaviorQuestion: true,
  scope: "all",
  frequency: null,
  duration: null,
  impact: null,
  aggression: null,
  concern: { kind: "lost", now: true },
  crisis: [],
};

let fx: ReturnType<typeof makeFixture>;
beforeAll(() => {
  // 이 PC 의 설정이 합성 자료 대신 진짜 상태 표·생년월일을 가리키지 않게 비운다
  for (const name of ["YJ_STATE_FILE", "YJ_CHILD_BIRTH_DATE", "YJ_GESTATION_WEEKS"])
    vi.stubEnv(name, "");
  vi.stubEnv("YJ_TODAY", "2020-03-06");
  fx = makeFixture(python);
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(fx.root, { recursive: true, force: true });
});

/** 진짜 근거 묶음을 쓰는 파이프라인. 모델 출력만 합성이다. */
function live(outputs: unknown[]): { deps: PipelineDeps; prompts: string[] } {
  const env = join(fx.root, "worker.env");
  writeFileSync(
    env,
    `APP_ORIGIN=https://app.example.test\nASK_WORKER_TOKEN=${"x".repeat(32)}\nPYTHON_BIN=${python}\n`,
  );
  const base = makePipelineDeps(loadConfig({ file: env, env: {} }), {
    dataDir: fx.dataDir,
    ingestRoot: fx.ingestRoot,
    cacheDir: join(fx.root, "cache"),
  });
  const prompts: string[] = [];
  const deps: PipelineDeps = {
    ...base,
    targetScore: 9.5,
    minPublishScore: 0,
    expand: () => Promise.resolve({ ok: true, expansion, ms: 1, model: "test" }),
    runClaude: (req: ClaudeRequest) => {
      prompts.push(req.prompt);
      const output = outputs.shift();
      if (output === undefined) return Promise.reject(new Error("script empty"));
      return Promise.resolve({ output, ms: 1, model: "test" });
    },
  };
  return { deps, prompts };
}

/** 모델 출력이 검사에 걸려도 끝까지 가도록 재작성 분까지 넉넉히 넣는다. */
const twice = (answer: unknown): unknown[] => [answer, review(), answer, review()];

function claimed(body: string, over: { redFlag: boolean; redLock: boolean }): ClaimedTurn {
  return {
    kind: "turn",
    stage: "reply",
    redLock: over.redLock,
    thread: { question: { id: 1, askedBy: "테스트", body }, card: null, turns: [] },
    turn: { id: 2, askedBy: "테스트", body, redFlag: over.redFlag },
  } as unknown as ClaimedTurn;
}

async function run(job: (deps: PipelineDeps) => Promise<unknown>, output: unknown) {
  const { deps, prompts } = live(twice(output));
  await job(deps).catch((e: unknown) => {
    if ((e as { code?: string }).code !== "checks_failed") throw e;
  });
  expect(prompts.length).toBeGreaterThan(0);
  return prompts;
}

const first = (body: string, redFlag: boolean): PromptQuestion => ({
  body,
  askedBy: "테스트",
  redFlag,
});

describe.each(SENTENCES)("위급 질문의 답 재료: %s", (body) => {
  it("위급으로 판정되는 문장이다", () => {
    expect(detectRedFlag(body).redFlag).toBe(true);
  });

  it("첫 답", async () => {
    const prompts = await run(
      (d) => answerQuestion(d, first(body, detectRedFlag(body).redFlag)),
      goodAnswer({ level: 10 }),
    );
    expect(prompts[0]).toContain("## B-1.");
    for (const prompt of prompts) expect(prompt).not.toMatch(CARE);
  });

  it.each([
    ["위급 턴", { redFlag: true, redLock: false }],
    ["위급 잠금", { redFlag: false, redLock: true }],
  ])("후속 짧은 답(%s)", async (_name, over) => {
    const prompts = await run((d) => answerFollowup(d, claimed(body, over)), goodFollowup());
    for (const prompt of prompts) expect(prompt).not.toMatch(CARE);
  });

  it("카드 단계", async () => {
    const c = claimed(body, { redFlag: true, redLock: true });
    const prompts = await run(
      (d) => answerQuestion(d, cardQuestion({ ...c, stage: "card" })),
      goodAnswer({ level: 10 }),
    );
    for (const prompt of prompts) expect(prompt).not.toMatch(CARE);
  });
});

it("모델이 10단계로 올린 카드 밑의 짧은 답에도 상담 안내가 없다", async () => {
  const c = claimed("말을 덜 해요", { redFlag: false, redLock: false });
  c.thread.card = goodAnswer({ level: 10 });
  const prompts = await run((d) => answerFollowup(d, c), goodFollowup());
  for (const prompt of prompts) expect(prompt).not.toMatch(CARE);
});

it("위급이 아니면 같은 풀기 결과로 상담 안내와 도구 이름이 실린다", async () => {
  const prompts = await run(
    (d) => answerQuestion(d, first("말을 덜 해요", false)),
    goodAnswer({ level: 9 }),
  );
  expect(prompts[0]).toContain("상담 안내(꼭 반영)");
  expect(prompts[0]).toContain("K-DST");
  expect(prompts[0]).toContain("K-SIED");
});
