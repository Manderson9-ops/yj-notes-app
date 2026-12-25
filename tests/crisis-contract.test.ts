// T-K1 계약 시험(A5·A6·A7): 실제 앱(가드·가짜 D1) ↔ 워커 루프(가짜 claude). 합성 문장만.
import { beforeEach, describe, expect, it } from "vitest";
import type { ClaudeRunner } from "../tools/ask-worker/claude.ts";
import { createClient } from "../tools/ask-worker/client.ts";
import { goodAnswer, PACK, review } from "../tools/ask-worker/fixtures.ts";
import { answerFollowup, cardQuestion } from "../tools/ask-worker/followup.ts";
import { handleOne, type LoopDeps } from "../tools/ask-worker/loop.ts";
import { answerQuestion, type PipelineDeps } from "../tools/ask-worker/pipeline.ts";
import type { Researcher } from "../tools/ask-worker/research.ts";
import { sessionCall } from "../server/test-utils/ask";
import {
  cookieFrom,
  createHarness,
  ORIGIN,
  TEST_PIN,
  TEST_WORKER_TOKEN,
  type Harness,
} from "../server/test-utils/harness";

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

function worker() {
  let calls = 0;
  const offered: string[] = [];
  const logs: { event: string; fields: object }[] = [];
  const runClaude: ClaudeRunner = (req) => {
    calls += 1;
    const reviewing = req.systemPromptFile === "review.md";
    const level = req.prompt.includes("redFlag: 예") ? 10 : 4;
    return Promise.resolve({
      output: reviewing ? review() : goodAnswer({ level }),
      ms: 1,
      model: "claude-opus-x",
    });
  };
  const pipe: PipelineDeps = {
    runClaude,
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

describe("레이트리밋 (위기 글은 위급이 아니어도 건너뛴다)", () => {
  it("10건 뒤에도 위기 글은 받는다", async () => {
    for (let i = 0; i < 10; i++) await create(`합성 질문 ${String(i)}`);
    expect((await call("POST", "/api/ask", { body: "합성", askedBy: "엄마" })).status).toBe(429);
    await create("아이를 때릴 것 같아요");
  });
});
