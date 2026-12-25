// T-K1 계약 시험(A5·A6·A7): 실제 앱(가드·가짜 D1) ↔ 워커 루프(가짜 claude). 합성 문장만.
import { beforeEach, describe, expect, it } from "vitest";
import type { ClaudeRunner } from "../tools/ask-worker/claude.ts";
import { createClient } from "../tools/ask-worker/client.ts";
import { EMPTY_EXPANSION, type Expansion } from "../tools/ask-worker/expand.ts";
import { goodAnswer, goodFollowup, PACK, review } from "../tools/ask-worker/fixtures.ts";
import { answerFollowup, cardQuestion } from "../tools/ask-worker/followup.ts";
import { handleOne, type LoopDeps } from "../tools/ask-worker/loop.ts";
import { answerQuestion, type PipelineDeps } from "../tools/ask-worker/pipeline.ts";
import type { Researcher } from "../tools/ask-worker/research.ts";
import { REASK_CHOICES } from "../shared/ask-schema.ts";
import { sessionCall } from "../server/test-utils/ask";
import {
  cookieFrom,
  createHarness,
  ORIGIN,
  TEST_PIN,
  TEST_WORKER_TOKEN,
  type Harness,
} from "../server/test-utils/harness";

const CHOICE = REASK_CHOICES[0];

let h: Harness;
let cookie: string;
beforeEach(async () => {
  h = await createHarness();
  cookie = cookieFrom(await h.login(TEST_PIN));
});

interface Detail {
  status: string;
  redLock: boolean;
  crisis: string[] | null;
  crisisOnly: boolean;
  research: unknown;
  answer?: { level: number | null; answer: { kind: string; crisis?: string[] } };
  history: { level: number | null }[];
  turns: { crisis: string[] | null; cardStatus: string; reply: { crisis?: string[] } | null }[];
}
const call = (method: string, path: string, json?: unknown) =>
  sessionCall(h, cookie, method, path, json);
const detail = async (id: number): Promise<Detail> =>
  await (await call("GET", `/api/ask/${String(id)}`)).json<Detail>();
const create = async (body: string): Promise<number> => {
  const res = await call("POST", "/api/ask", { body, askedBy: "엄마" });
  expect(res.status).toBe(201);
  return (await res.json<{ id: number }>()).id;
};
const turn = (id: number, body: string) =>
  call("POST", `/api/ask/${String(id)}/turn`, { body, askedBy: "엄마" });
const parenting = (id: number) =>
  call("POST", `/api/ask/${String(id)}/reask`, { by: "엄마", choice: "양육 질문으로 답 받기" });

function worker(opts: { model?: Expansion["crisis"]; fail?: boolean } = {}) {
  let calls = 0;
  const offered: string[] = [];
  const logs: { event: string; fields: object }[] = [];
  const runClaude: ClaudeRunner = (req) => {
    calls += 1;
    if (opts.fail) return Promise.reject(new Error("synthetic"));
    if (req.systemPromptFile === "fu.md") {
      const output = goodFollowup({ cardUpdate: { needed: true, reason: "새 내용" } });
      return Promise.resolve({ output, ms: 1, model: "claude-opus-x" });
    }
    const reviewing =
      req.systemPromptFile.endsWith("review.md") || req.systemPromptFile === "fur.md";
    const level = req.prompt.includes("redFlag: 예") ? 10 : 4;
    return Promise.resolve({
      output: reviewing ? review() : goodAnswer({ level }),
      ms: 1,
      model: "claude-opus-x",
    });
  };
  const model = opts.model;
  const pipe: PipelineDeps = {
    runClaude,
    ...(model
      ? {
          expand: () =>
            Promise.resolve({
              ok: true,
              model: "sonnet",
              expansion: { ...EMPTY_EXPANSION, crisis: model },
            }),
        }
      : {}),
    buildPack: () => Promise.resolve(PACK),
    systemPromptFile: "system.md",
    reviewPromptFile: "review.md",
    answerSchemaJson: "{}",
    targetScore: 9,
    minPublishScore: 8,
    followup: { systemPromptFile: "fu.md", reviewPromptFile: "fur.md", schemaJson: "{}" },
  };
  const deps: LoopDeps = {
    client: createClient({
      origin: ORIGIN,
      token: TEST_WORKER_TOKEN,
      fetchFn: ((url: string, init: RequestInit) =>
        h.handle(new Request(url, init))) as unknown as typeof fetch,
    }),
    process: (q, hooks, signal) => answerQuestion(pipe, q, hooks, signal),
    turn: {
      reply: (c, hooks, signal) => answerFollowup(pipe, c, hooks, signal),
      card: (c, hooks, signal) => answerQuestion(pipe, cardQuestion(c), hooks, signal),
    },
    research: {
      offer: () => offered.push("offer"),
      offerReply: () => offered.push("reply"),
      runOne: () => Promise.resolve({ ran: false }),
    } as unknown as Researcher,
    log: (event, fields) => logs.push({ event, fields: fields ?? {} }),
    sleep: () => Promise.resolve(),
    pollMs: 10,
    heartbeatMs: 0,
  };
  return {
    run: async () => {
      h.clock.t += 1000;
      return handleOne(deps, new AbortController().signal);
    },
    calls: () => calls,
    offered,
    logs,
  };
}

describe("위기 답: 모델 0번, 자료 찾기 없음, 로그에 표시 없음 (A5·A6)", () => {
  it("첫 질문", async () => {
    const id = await create("저 사라지고 싶어요");
    expect((await detail(id)).crisis).toEqual(["self"]);
    const w = worker();
    await w.run();
    expect(w.calls()).toBe(0);
    const d = await detail(id);
    expect(d.answer?.answer).toMatchObject({ kind: "crisis", crisis: ["self"] });
    expect(d.answer?.level).toBeNull();
    expect(d.crisis).toEqual(["self"]);
    expect(d.research).toBeNull();
    expect(w.offered).toEqual([]);
    expect(JSON.stringify(w.logs)).not.toMatch(/crisis|self|level|score/);
    const list = await (await call("GET", "/api/ask")).json<{ items: { level?: number }[] }>();
    expect(list.items[0]).not.toHaveProperty("level");
    // 서버도 자료 찾기를 거절한다
    const res = await call("POST", `/api/ask/${String(id)}/research`);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "crisis" });
    // 가족 결과(history)에도 넣지 않는다
    const hist = await h.handle(
      new Request(`${ORIGIN}/api/worker/ask/history`, {
        headers: { Authorization: `Bearer ${TEST_WORKER_TOKEN}` },
      }),
    );
    expect(await hist.json()).toEqual({ items: [] });
  });

  it("위급 규칙 17뿐인 글은 crisisOnly", async () => {
    const id = await create("죽고 싶어요");
    expect(await detail(id)).toMatchObject({ crisis: ["self"], crisisOnly: true, redLock: true });
    const w = worker();
    await w.run();
    expect(w.calls()).toBe(0);
    expect((await detail(id)).answer?.answer.kind).toBe("crisis");
    // 위급 잠금이면 「양육 질문으로 답 받기」는 지금처럼 422
    const res = await parenting(id);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "redflag_level" });
  });
});

describe("「양육 질문으로 답 받기」 (A7)", () => {
  it("보통 답이 되고, 뒤 카드 갱신은 위기로 돌아가지 않고, 새 후속의 위기 말은 다시 안내한다", async () => {
    const id = await create("남편이 아이를 때려요 밥도 안 먹어요");
    const w = worker();
    await w.run();
    expect((await detail(id)).answer?.answer.kind).toBe("crisis");
    expect((await parenting(id)).status).toBe(200);
    await w.run();
    let d = await detail(id);
    expect(d.answer?.answer).toMatchObject({ kind: "behavior" });
    expect(d.answer?.answer).not.toHaveProperty("crisis");
    expect(d.crisis).toBeNull();
    expect(d.history).toMatchObject([{ level: null }]);

    // 지금 답이 위기가 아니면 409
    const again = await parenting(id);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "not_crisis" });

    expect((await turn(id, "아이를 때릴 것 같아요")).status).toBe(201);
    const before = w.calls();
    w.offered.length = 0;
    await w.run();
    expect(w.calls()).toBe(before);
    d = await detail(id);
    expect(d.turns.at(-1)).toMatchObject({ crisis: ["harm"], reply: { crisis: ["harm"] } });
    expect(d.turns.at(-1)?.cardStatus).toBe("none");
    expect(w.offered).toEqual([]);
  });
});

describe("양육 답 뒤의 평범한 후속 (A7)", () => {
  it("분류가 위기를 내도 짧은 답과 새 카드는 보통 답이다", async () => {
    const id = await create("남편이 아이를 때려요 밥도 안 먹어요");
    const w = worker({ model: ["violence"] });
    await w.run();
    expect((await parenting(id)).status).toBe(200);
    await w.run();
    expect((await turn(id, "간식은 줘도 될까요")).status).toBe(201);
    await w.run();
    await w.run();
    const d = await detail(id);
    expect(d.turns.at(-1)).toMatchObject({ crisis: null, cardStatus: "done" });
    expect(d.turns.at(-1)?.reply?.crisis).toBeUndefined();
    expect(d.answer?.answer).toMatchObject({ kind: "behavior" });
    expect(d.answer?.answer).not.toHaveProperty("crisis");
    expect(d.crisis).toBeNull();
  });
});

describe("로그: 보통 답과 위기 답의 칸이 같다", () => {
  const keys = (w: ReturnType<typeof worker>, event: string) =>
    w.logs.filter((l) => l.event === event).map((l) => Object.keys(l.fields).sort());
  it("answered·turn_answered", async () => {
    const run = async (first: string, follow: string) => {
      const id = await create(first);
      const w = worker();
      await w.run();
      expect((await turn(id, follow)).status).toBe(201);
      await w.run();
      const out = [keys(w, "answered"), keys(w, "turn_answered")];
      await w.run(); // 남은 카드 갱신까지 비운다
      return out;
    };
    const normal = await run("합성 질문 밥을 안 먹어요", "간식은 줘도 될까요");
    const crisis = await run("저 사라지고 싶어요", "죽어버리고 싶어요");
    expect(crisis).toEqual(normal);
    expect(normal).toEqual([[["id", "ms"]], [["ms", "turnId"]]]);
  });
});

describe("애매한 말: 답은 그대로 만들고 연락처 한 줄만 남는다", () => {
  it("첫 질문과 후속: 저장하는 답에는 표시가 없고, 잠금·자료 찾기 거절이 없다", async () => {
    const id = await create("아빠가 말려도 저를 때려요");
    expect(await detail(id)).toMatchObject({ crisis: ["unclear"], redLock: false });
    const w = worker();
    await w.run();
    let d = await detail(id);
    expect(w.calls()).toBeGreaterThan(0);
    expect(d.answer?.answer).toMatchObject({ kind: "behavior" });
    expect(d.answer?.answer).not.toHaveProperty("crisis");
    expect(d).toMatchObject({ crisis: ["unclear"], crisisOnly: false, redLock: false });
    expect(w.offered).toEqual(["offer"]);
    const res = await call("POST", `/api/ask/${String(id)}/research`);
    expect(await res.json()).not.toMatchObject({ code: "crisis" });

    expect((await turn(id, "아기를 안고 살살 흔들었어요")).status).toBe(201);
    expect((await detail(id)).turns.at(-1)).toMatchObject({ crisis: ["unclear"] });
    await w.run();
    d = await detail(id);
    expect(d.turns.at(-1)).toMatchObject({ crisis: ["unclear"] });
    expect(d.turns.at(-1)?.reply?.crisis).toBeUndefined();
  });

  it("모델 분류가 뚜렷한 종류를 내면 그것을 따른다", async () => {
    const id = await create("아빠가 말려도 저를 때려요");
    await worker({ model: ["violence"] }).run();
    expect(await detail(id)).toMatchObject({
      crisis: ["violence"],
      answer: { answer: { kind: "crisis", crisis: ["violence"] } },
    });
  });
});

describe("답이 실패해도 서버가 crisis 를 준다 (A9)", () => {
  it("status=failed", async () => {
    const id = await create("아이를 때릴 것 같아요 아이가 경련을 해요");
    const w = worker({ fail: true });
    for (let i = 0; i < 5 && (await detail(id)).status !== "failed"; i++) await w.run();
    expect(await detail(id)).toMatchObject({ status: "failed", crisis: ["harm"] });
  });
});

describe("레이트리밋 (위기 글은 위급이 아니어도 건너뛴다)", () => {
  it("10건 뒤에도 뚜렷한 위기 글은 받고, 애매한 글은 보통 한도를 받는다", async () => {
    for (let i = 0; i < 10; i++) await create(`합성 질문 ${String(i)}`);
    const post = (body: string) => call("POST", "/api/ask", { body, askedBy: "엄마" });
    expect((await post("합성")).status).toBe(429);
    expect((await post("아기를 안고 살살 흔들었어요")).status).toBe(429);
    await create("아이를 때릴 것 같아요");
  });

  const fill = async (): Promise<number> => {
    const id = await create("합성 질문 밥을 안 먹어요");
    await worker().run();
    for (let i = 0; i < 9; i++) await create(`합성 질문 ${String(i)}`);
    return id;
  };
  it("후속(/turn)의 위기 글도 건너뛴다", async () => {
    const id = await fill();
    expect((await turn(id, "합성")).status).toBe(429);
    expect((await turn(id, "아기를 안고 살살 흔들었어요")).status).toBe(429);
    expect((await turn(id, "아이를 때릴 것 같아요")).status).toBe(201);
  });
  it("다시 답변(/reask)의 위기 자유 글도 건너뛴다", async () => {
    const id = await fill();
    const reask = (text: string) =>
      call("POST", `/api/ask/${String(id)}/reask`, { by: "엄마", choice: CHOICE, text });
    expect((await reask("합성")).status).toBe(429);
    expect((await reask("아이를 때릴 것 같아요")).status).toBe(200);
  });
});
