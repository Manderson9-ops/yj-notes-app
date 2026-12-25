// 동시에 찾기 계약 시험(T-K4 수용 기준): 실제 워커 클라이언트·루프·파이프라인·찾기 줄을 실제 Hono 앱(가짜 D1)에 붙여 돌린다.
// claude·웹은 가짜다(바깥에 나가지 않는다). 합성 자료만(테스트아이). 차례는 promise 로 잡는다.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionCall } from "../server/test-utils/ask";
import {
  cookieFrom,
  createHarness,
  ORIGIN,
  TEST_PIN,
  TEST_WORKER_TOKEN,
  type Harness,
} from "../server/test-utils/harness";
import { GAP_KINDS, type GapKind } from "../shared/research-schema";
import { ClaudeError, type ClaudeRunner } from "../tools/ask-worker/claude.ts";
import { createClient, type FindClient } from "../tools/ask-worker/client.ts";
import { loadConfig } from "../tools/ask-worker/config.ts";
import type { Expansion } from "../tools/ask-worker/expand.ts";
import { goodAnswer, goodFollowup, PACK, review } from "../tools/ask-worker/fixtures.ts";
import { answerFollowup, cardQuestion } from "../tools/ask-worker/followup.ts";
import { handleOne, type LoopDeps } from "../tools/ask-worker/loop.ts";
import { answerQuestion, type PipelineDeps } from "../tools/ask-worker/pipeline.ts";
import {
  FIND_JUDGE_PROMPT_FILE,
  FOLLOWUP_REVIEW_PROMPT_FILE,
  FOLLOWUP_SYSTEM_PROMPT_FILE,
  RESEARCH_PICK_PROMPT_FILE,
  RESEARCH_REVIEW_PROMPT_FILE,
  REVIEW_PROMPT_FILE,
} from "../tools/ask-worker/prompts.ts";
import type { Researcher } from "../tools/ask-worker/research.ts";
import { makeResearcher } from "../tools/ask-worker/worker.ts";

const COMMON = GAP_KINDS[1];
const HANDLE = GAP_KINDS[0];
const QUOTE =
  "Many young children eat less on some days and this is usually a normal part of growth.";
const CDC = "https://www.cdc.gov/synthetic/eating";
const AAP = "https://www.healthychildren.org/synthetic/eating";
const HTML = `<html><head><title>Synthetic eating page</title></head><body><h1>Eating</h1><p>${QUOTE}</p><p>${"Filler sentence about meals and rest. ".repeat(50)}</p></body></html>`;
const UNMATCHED = "this sentence is not on the page at all, synthetic";
const BODY = "테스트아이가 점심을 잘 안 먹고 친구와 장난감 때문에 자주 울어요";

interface Gate {
  wait: Promise<void>;
  open: () => void;
}
function gate(): Gate {
  let open = (): void => undefined;
  const wait = new Promise<void>((r) => {
    open = r;
  });
  return { wait, open };
}
/** 끊기 신호를 지키며 문이 열리기를 기다린다. */
const through = (g: Gate | undefined, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (!g) resolve();
    else {
      signal?.addEventListener("abort", () => {
        reject(new ClaudeError("claude_aborted"));
      });
      void g.wait.then(resolve);
    }
  });

let h: Harness;
let cookie: string;
let home: string;
let logs: string[];
let clock: Date;
const temps: string[] = [];
const made: Researcher[] = [];
beforeEach(async () => {
  h = await createHarness();
  cookie = cookieFrom(await h.login(TEST_PIN));
  h.fake.sqlite.exec("INSERT INTO app_setting (key, value) VALUES ('research_ui', '1')");
  home = mkdtempSync(join(tmpdir(), "yj-find-"));
  temps.push(home);
  logs = [];
  clock = new Date(2030, 0, 1, 12);
});
afterEach(async () => {
  await Promise.all(made.splice(0).map((r) => r.close?.()));
  for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
});

const expansion = (over: Partial<Expansion> = {}): Expansion => ({
  keywords: ["식사"],
  synonyms: [],
  domains: ["feeding"],
  topic: "점심을 적게 먹기",
  isBehaviorQuestion: true,
  frequency: null,
  duration: null,
  impact: null,
  aggression: null,
  crisis: [],
  asks: [COMMON],
  scope: "none",
  ...over,
});

const knowledgeRow = (over: Record<string, unknown> = {}) => ({
  item_id: "SYN-K-1",
  kind: "흔한 모습",
  topic: "feeding",
  age_min: 12,
  age_max: 60,
  say: "합성 지식 줄이에요. 이 나이에 먹는 양은 날마다 달라요.",
  status: "정식 DB",
  ...over,
});

interface World {
  expansion?: Partial<Expansion>;
  rows?: unknown[];
  /** 판정이 직접 답한다고 고르는 번호. */
  direct?: string[];
  urls?: string[];
  quotes?: string[];
  answerGate?: Gate;
  searchGate?: Gate;
  judgeGate?: Gate;
  searchError?: () => ClaudeError | undefined;
  answerError?: () => ClaudeError | undefined;
  answer?: Parameters<typeof goodAnswer>[0];
  env?: string;
  find?: Partial<FindClient>;
  pingMs?: number;
}

function start(world: World = {}) {
  const calls = { judge: [] as string[], search: [] as string[], pick: [] as string[] };
  const answerPrompts: string[] = [];
  const events: string[] = [];
  const researchClaude: ClaudeRunner = async (req, signal) => {
    const done = (output: unknown) => ({ output, ms: 1, model: "opus-synthetic" });
    if (req.systemPromptFile === FIND_JUDGE_PROMPT_FILE) {
      calls.judge.push(req.prompt);
      events.push("judge");
      await through(world.judgeGate, signal);
      const asks = (world.expansion?.asks ?? [COMMON]) as GapKind[];
      return done({
        asks: asks.map((kind) => ({ kind, direct: world.direct ?? [] })),
        topic: "",
      });
    }
    if (req.systemPromptFile === RESEARCH_PICK_PROMPT_FILE) {
      calls.pick.push(req.prompt);
      return done({
        relevant: true,
        quotes: world.quotes ?? [QUOTE],
        summary: "",
        kind: COMMON,
      });
    }
    if (req.systemPromptFile === RESEARCH_REVIEW_PROMPT_FILE) return done({ pass: true });
    calls.search.push(req.prompt);
    events.push("search");
    await through(world.searchGate, signal);
    const err = world.searchError?.();
    if (err) throw err;
    return done({ candidates: (world.urls ?? [CDC]).map((url) => ({ title: "t", url })) });
  };
  const answerClaude: ClaudeRunner = async (req) => {
    const done = (output: unknown) => ({ output, ms: 1, model: "claude-opus-synthetic" });
    if (
      req.systemPromptFile === REVIEW_PROMPT_FILE ||
      req.systemPromptFile === FOLLOWUP_REVIEW_PROMPT_FILE
    )
      return done(review());
    answerPrompts.push(req.prompt);
    await through(world.answerGate);
    const err = world.answerError?.();
    if (err) throw err;
    events.push("answer");
    if (req.systemPromptFile === FOLLOWUP_SYSTEM_PROMPT_FILE) return done(goodFollowup());
    return done(goodAnswer(world.answer));
  };

  const client = createClient({
    origin: ORIGIN,
    token: TEST_WORKER_TOKEN,
    fetchFn: ((url: string, init: RequestInit) =>
      h.handle(new Request(url, init))) as unknown as typeof fetch,
  });
  const file = join(home, "worker.env");
  const dataDir = join(home, "data");
  mkdirSync(join(dataDir, ".guard"), { recursive: true });
  writeFileSync(join(dataDir, ".guard", "denylist.txt"), "테스트아이\n교사a\n");
  writeFileSync(
    file,
    `ASK_RESEARCH=1\nASK_RESEARCH_USE=1\nASK_RESEARCH_PARALLEL=1\nDATA_DIR=${dataDir}\n${world.env ?? ""}`,
  );
  const cfg = loadConfig({ file, env: { USERPROFILE: home }, requireToken: false });
  mkdirSync(cfg.home, { recursive: true });
  writeFileSync(cfg.researchAllowlist, "cdc.gov | CDC\nhealthychildren.org | AAP\n");
  const research = makeResearcher(cfg, {
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
    ping: () => Promise.resolve(),
    client,
    find: { findReport: world.find?.findReport ?? ((b, s) => client.findReport(b, s)) },
    knowledge: () => Promise.resolve(world.rows ?? []),
    runClaude: researchClaude,
    fetch: (url) =>
      Promise.resolve(
        url === CDC || url === AAP
          ? new Response(HTML, { status: 200, headers: { "content-type": "text/html" } })
          : new Response("", { status: 404 }),
      ),
    now: () => clock,
    ...(world.pingMs ? { pingMs: world.pingMs } : {}),
  });
  if (!research) throw new Error("no researcher");
  made.push(research);

  const pipe: PipelineDeps = {
    runClaude: answerClaude,
    buildPack: () => Promise.resolve(PACK),
    expand: () =>
      Promise.resolve({
        ok: true,
        model: "sonnet-synthetic",
        ms: 1,
        expansion: expansion(world.expansion),
      }),
    systemPromptFile: "system.md",
    reviewPromptFile: REVIEW_PROMPT_FILE,
    answerSchemaJson: "{}",
    targetScore: 9.5,
    minPublishScore: 8.5,
    followup: {
      systemPromptFile: FOLLOWUP_SYSTEM_PROMPT_FILE,
      reviewPromptFile: FOLLOWUP_REVIEW_PROMPT_FILE,
      schemaJson: "{}",
    },
  };
  const deps: LoopDeps = {
    client,
    research,
    process: (q, hooks, signal) => answerQuestion(pipe, q, hooks, signal),
    turn: {
      reply: (c, hooks, signal) => answerFollowup(pipe, c, hooks, signal),
      card: (c, hooks, signal) => answerQuestion(pipe, cardQuestion(c), hooks, signal),
    },
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
    sleep: () => Promise.resolve(),
    pollMs: 10,
    heartbeatMs: 0,
  };
  const signal = new AbortController().signal;
  return {
    research,
    calls,
    answerPrompts,
    events,
    home: cfg.home,
    one: () => handleOne(deps, signal),
    idle: () => research.runOne(signal),
    settled: () => research.settled?.() ?? Promise.resolve(),
  };
}

const ask = async (body = BODY): Promise<number> => {
  h.clock.t += 1000;
  const res = await sessionCall(h, cookie, "POST", "/api/ask", { body, askedBy: "엄마" });
  expect(res.status).toBe(201);
  return (await res.json<{ id: number }>()).id;
};
interface Detail {
  status: string;
  answer?: { answer: unknown };
  find: {
    status: string;
    line: string;
    links: { url: string; tag: string }[];
    ask: string | null;
  } | null;
}
const detail = async (id: number): Promise<Detail> =>
  (await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`)).json<Detail>();
const serverRows = () =>
  h.fake.sqlite
    .prepare("SELECT question_id, turn_id, status, code FROM ask_find ORDER BY id")
    .all() as unknown as { question_id: number; status: string; code: string }[];
const findDir = (home: string) => join(home, "research-finds");
const jobFile = (home: string, id: number, turn = 0) =>
  join(findDir(home), `${String(id)}-${String(turn)}.json`);
const job = (home: string, id: number) =>
  JSON.parse(readFileSync(jobFile(home, id), "utf8")) as {
    state: string;
    topic: string;
    tries: number;
    reason: string | null;
    outcome: unknown;
    createdAt: string;
  };
const patchJob = (home: string, id: number, over: Record<string, unknown>) => {
  writeFileSync(jobFile(home, id), JSON.stringify({ ...job(home, id), ...over }));
};
const records = (home: string) => {
  const dir = join(home, "research");
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => n.endsWith(".json"))
        .map((n) => readFileSync(join(dir, n), "utf8"))
    : [];
};
const until = (check: () => unknown) =>
  vi.waitFor(
    () => {
      expect(check()).toBeTruthy();
    },
    { timeout: 10_000, interval: 5 },
  );

describe("동시에 시작한다", () => {
  it("A1·A5: 자료 0줄이면 첫 답 작성이 끝나기 전에 찾기가 시작되고, 찾으면 답은 그대로 두고 링크를 보인다", async () => {
    const answerGate = gate();
    const searchGate = gate();
    const w = start({ answerGate, searchGate });
    const id = await ask();
    const turn = w.one();
    await until(() => serverRows()[0]?.status === "searching" && w.calls.search.length === 1);
    expect(w.answerPrompts).toHaveLength(1);
    expect(w.calls.judge).toHaveLength(0);
    answerGate.open();
    await turn;
    const before = await detail(id);
    expect(before).toMatchObject({
      status: "done",
      find: { status: "searching", line: "아는 것부터 답하고, 없는 자료는 찾고 있어요" },
    });
    searchGate.open();
    await w.settled();
    const after = await detail(id);
    expect(after.find).toMatchObject({
      status: "found",
      line: "자료를 찾았어요",
      links: [{ url: CDC, tag: "확인 전" }],
    });
    expect(after.answer?.answer).toEqual(before.answer?.answer);
  });

  it("A2: 줄은 있으나 직접 답하지 않으면 첫 답 전에 판정하고 찾는다. 판정 입력에는 say 가 있고 한계 줄은 없다", async () => {
    const answerGate = gate();
    const w = start({ answerGate, rows: [knowledgeRow()] });
    await ask();
    const turn = w.one();
    await until(() => w.calls.search.length === 1);
    expect(w.events).toEqual(["judge", "search"]);
    expect(w.calls.judge[0]).toContain("합성 지식 줄이에요.");
    expect(w.calls.judge[0]).not.toMatch(/한계|limits/);
    answerGate.open();
    await turn;
    await w.settled();
  });

  it("A3: 모두 직접 답하고 답이 자료에 기대면 찾지 않는다", async () => {
    const w = start({
      rows: [knowledgeRow()],
      direct: ["K1"],
      answer: {
        tryNow: [{ action: "식사 시간을 정해 두어요", say: "밥 먹자", basis: "SYN-IV-01" }],
      },
    });
    const id = await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search).toHaveLength(0);
    expect(serverRows()).toEqual([]);
    expect(job(w.home, id).state).toBe("covered");
  });

  it.each(["판정이 먼저", "답이 먼저"])(
    "A3: 모두 직접 답해도 답이 일반 권고면 한 번 찾는다(%s)",
    async (order) => {
      const judgeGate = gate();
      const w = start({
        rows: [knowledgeRow()],
        direct: ["K1"],
        ...(order === "답이 먼저" ? { judgeGate } : {}),
      });
      await ask();
      await w.one();
      judgeGate.open();
      await w.settled();
      expect(w.calls.search).toHaveLength(1);
      expect(w.calls.search[0]).toContain(HANDLE);
    },
  );

  it("A4: 못 찾으면 열어 본 글과 물어볼 곳", async () => {
    const w = start({ quotes: [UNMATCHED] });
    const id = await ask();
    await w.one();
    await w.settled();
    expect((await detail(id)).find).toMatchObject({
      status: "none",
      line: "이 기관들에서 찾았지만 바로 쓸 자료가 없었어요",
      links: [{ url: CDC, tag: "열어 본 글" }],
      ask: "영유아 검진을 받는 소아청소년과나 가까운 육아종합지원센터에 물어봐요",
    });
  });
});

describe("찾지 않는 질문", () => {
  it.each([
    ["위급 낱말", "자다가 경련을 했어요", {}],
    ["부모 위기(모델 분류)", "요즘 너무 지쳐요", { crisis: ["self" as const] }],
  ])("A6: %s 는 판정·찾기 0, 진행 파일 0", async (_n, body, over) => {
    const w = start({ expansion: over, answer: { level: 10 } });
    await ask(body);
    await w.one();
    await w.settled();
    expect([w.calls.judge.length, w.calls.search.length]).toEqual([0, 0]);
    expect(existsSync(findDir(w.home))).toBe(false);
    expect(serverRows()).toEqual([]);
  });

  it("A18: 병명·약 전부(all)면 찾지 않고 정한 줄을 넣는다. 일부(part)면 답하고 찾는다", async () => {
    const all = start({ expansion: { scope: "all" } });
    await ask();
    await all.one();
    await all.settled();
    expect(all.calls.search).toHaveLength(0);
    expect(all.answerPrompts[0]).toContain("이 질문은 병명·약·결과지 해석을 물어요.");
    const part = start({ expansion: { scope: "part" } });
    await ask();
    await part.one();
    await part.settled();
    expect(part.answerPrompts[0]).toContain("묻는 부분은 답하지 않고");
    expect(part.calls.search).toHaveLength(1);
  });
});

describe("미룸·재시작·중단", () => {
  it("A7: 하루 몫이 차면 적어 두고, 다음 날 정한 시각 뒤에 한 건 찾아 목록에 알린다", async () => {
    const first = start({ env: "ASK_RESEARCH_DAILY_MAX=0\n" });
    const id = await ask();
    await first.one();
    await first.settled();
    expect(job(first.home, id)).toMatchObject({ state: "deferred", reason: "daily_max" });
    expect((await detail(id)).find?.line).toBe(
      "오늘은 더 찾지 못해요. 적어 두었다가 찾으면 알려 드릴게요",
    );
    await first.research.close?.();

    const next = start();
    next.research.resume?.();
    clock = new Date(2030, 0, 2, 10);
    await next.idle();
    await next.settled();
    expect(next.calls.search).toHaveLength(0);
    clock = new Date(2030, 0, 2, 23);
    await next.idle();
    await next.settled();
    expect(next.calls.search).toHaveLength(1);
    expect(next.calls.judge).toHaveLength(0);
    expect(serverRows()).toMatchObject([{ status: "found", code: "later" }]);
    const list = await (
      await sessionCall(h, cookie, "GET", "/api/ask")
    ).json<{
      items: { note?: string }[];
    }>();
    expect(list.items[0]?.note).toBe("자료를 찾았어요");
  });

  it("A8: 찾다가 꺼지면 다시 한 번 찾는다. 서버 행은 하나, 끊긴 조사 기록은 error", async () => {
    const first = start({ searchGate: gate() });
    const id = await ask();
    await first.one();
    await until(() => first.calls.search.length === 1);
    // 끄는 절차 없이 새로 켠다(강제 종료)
    const next = start();
    next.research.resume?.();
    await next.settled();
    expect(next.calls.search).toHaveLength(1);
    expect(serverRows()).toHaveLength(1);
    expect(serverRows()[0]?.status).toBe("found");
    expect(job(next.home, id).tries).toBe(1);
    const results = records(next.home).map((r) => (JSON.parse(r) as { result: string }).result);
    expect(results.sort()).toEqual(["error", "found"]);
  });

  it("A8: 세 번 끊기면 failed", async () => {
    const first = start({ searchGate: gate() });
    const id = await ask();
    await first.one();
    await until(() => first.calls.search.length === 1);
    patchJob(first.home, id, { tries: 2 });
    const next = start();
    next.research.resume?.();
    await next.settled();
    await next.idle();
    expect(next.calls.search).toHaveLength(0);
    expect(serverRows()).toMatchObject([{ status: "failed" }]);
    expect((await detail(id)).find?.line).toBe("자료를 찾다가 멈췄어요");
  });

  it("A9: 찾는 중에 온 위급 질문은 찾기가 끝나기 전에 답을 받는다", async () => {
    const searchGate = gate();
    const w = start({ searchGate, answer: { level: 4 } });
    await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    const red = await ask("자다가 경련을 했어요");
    const urgent = start({ answer: { level: 10 } });
    await urgent.one();
    expect((await detail(red)).status).toBe("done");
    expect(serverRows()[0]?.status).toBe("searching");
    searchGate.open();
    await w.settled();
  });

  it.each([
    ["위급 후속", "UPDATE ask_question SET red_lock = 1"],
    ["삭제", "UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z'"],
  ])("A10: 찾는 중 %s 면 다음 신호에서 끊고 주제 문구를 비운다", async (_n, change) => {
    const w = start({ searchGate: gate(), pingMs: 10 });
    const id = await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    h.fake.sqlite.exec(change);
    await w.settled();
    expect(job(w.home, id)).toMatchObject({ state: "closed", topic: "" });
  });

  it("A10: 지운 질문의 미룬 파일은 다시 켜면 닫히고, 30일 지난 것은 failed(expired). _judge.json 은 그대로", async () => {
    const first = start({ env: "ASK_RESEARCH_DAILY_MAX=0\n" });
    const gone = await ask();
    await first.one();
    await first.settled();
    const old = await ask();
    await first.one();
    await first.settled();
    await first.research.close?.();
    await sessionCall(h, cookie, "DELETE", `/api/ask/${String(gone)}`);
    patchJob(first.home, old, { createdAt: new Date(2029, 10, 1).toISOString() });
    const counter = join(findDir(first.home), "_judge.json");
    writeFileSync(counter, '{"day":"2030-01-01","count":1}');

    const next = start();
    next.research.resume?.();
    await next.settled();
    expect(job(next.home, gone)).toMatchObject({ state: "closed", topic: "" });
    expect(job(next.home, old)).toMatchObject({ state: "done", topic: "" });
    expect(serverRows().find((r) => r.question_id === old)).toMatchObject({
      status: "failed",
      code: "expired",
    });
    expect(existsSync(counter)).toBe(true);
  });

  it("A11: 찾기에서 사용량 한도가 나도 첫 답은 올라간다", async () => {
    const answerGate = gate();
    const w = start({
      answerGate,
      searchError: () => new ClaudeError("claude_error", "usage_limit"),
    });
    const id = await ask();
    const turn = w.one();
    await until(() => serverRows()[0]?.status === "deferred");
    answerGate.open();
    await turn;
    expect((await detail(id)).status).toBe("done");
    expect(job(w.home, id).state).toBe("deferred");
  });

  it("A11: 답에서 한도가 나면 도는 찾기를 끊고 미룬다", async () => {
    const answerGate = gate();
    const w = start({
      answerGate,
      searchGate: gate(),
      answerError: () => new ClaudeError("claude_error", "usage_limit"),
    });
    const id = await ask();
    const turn = w.one();
    await until(() => w.calls.search.length === 1);
    answerGate.open();
    await turn;
    await w.settled();
    expect(job(w.home, id)).toMatchObject({ state: "deferred", reason: "usage" });
    expect(serverRows()[0]?.status).toBe("deferred");
  });

  it("A12: 진행 파일을 되읽지 못하면 미뤘다고 알리지 않는다", async () => {
    const searchGate = gate();
    const sent: string[] = [];
    const w = start({
      searchGate,
      searchError: () => new ClaudeError("claude_error", "usage_limit"),
      find: {
        findReport: (b) => {
          sent.push(`${b.status}:${b.code}`);
          return Promise.resolve({ enabled: true, status: b.status });
        },
      },
    });
    const id = await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    rmSync(jobFile(w.home, id));
    mkdirSync(jobFile(w.home, id));
    searchGate.open();
    await w.settled();
    expect(sent).toEqual(["searching:ok", "failed:store"]);
  });

  it.each([503, 401, 429])(
    "A12: 끝 보고가 %i 이면 본문을 두었다가 다음에 같은 것을 보낸다",
    async (status) => {
      const bodies: string[] = [];
      let down = true;
      const w = start({
        find: {
          findReport: (b) => {
            if (b.status === "searching") return Promise.resolve({ enabled: true });
            bodies.push(JSON.stringify(b));
            return down
              ? Promise.reject(Object.assign(new Error("x"), { status }))
              : Promise.resolve({ enabled: true, status: b.status });
          },
        },
      });
      const id = await ask();
      await w.one();
      await w.settled();
      expect(job(w.home, id).state).toBe("reporting");
      expect(job(w.home, id).outcome).not.toBeNull();
      down = false;
      await w.idle();
      expect(job(w.home, id).state).toBe("done");
      expect(bodies[1]).toBe(bodies[0]);
    },
  );

  it.each([404, 409, 422])("A12: %i 는 닫는다", async (status) => {
    const w = start({
      find: { findReport: () => Promise.reject(Object.assign(new Error("x"), { status })) },
    });
    const id = await ask();
    await w.one();
    await w.settled();
    expect(job(w.home, id)).toMatchObject({ state: "closed", topic: "" });
  });
});

describe("한 번만, 다시 쓰기", () => {
  it("A13: 첫 답이 실패해 다시 집어도 찾기는 한 번, 빈칸 둘은 한 번에 찾고 기록 하나", async () => {
    let fail = true;
    const w = start({
      expansion: { asks: [COMMON, HANDLE] },
      answerError: () => {
        const e = fail ? new ClaudeError("claude_exit") : undefined;
        fail = false;
        return e;
      },
    });
    const id = await ask();
    await w.one();
    await w.settled();
    await w.one();
    await w.settled();
    expect((await detail(id)).status).toBe("done");
    expect(w.calls.search).toHaveLength(1);
    expect(w.calls.search[0]).toContain(`${COMMON}, ${HANDLE}`);
    expect(records(w.home)).toHaveLength(1);
  });

  it("A14·A15: 같은 문구면 다시 찾지 않고 옛 링크를 보인다. 요지·로그에 질문 글과 주소가 없다", async () => {
    const w = start();
    await ask();
    await w.one();
    await w.settled();
    const again = await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search).toHaveLength(1);
    // 판정이 옛 문장을 직접 답으로 보지 않았으니 「못 찾음」과 옛 링크
    expect((await detail(again)).find).toMatchObject({ status: "none", links: [{ url: CDC }] });
    const text = logs.join("\n");
    expect(text).not.toContain("점심");
    expect(text).not.toContain("cdc.gov");
  });

  it("A14: 문구가 달라도 이미 받은 글에서 새 문장이 나오면 찾기를 부르지 않는다", async () => {
    const w = start({ quotes: [UNMATCHED] });
    await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search[0]).not.toContain("이미 본 주소");
    const other = start({ expansion: { topic: "저녁을 적게 먹기" } });
    const id = await ask();
    await other.one();
    await other.settled();
    expect(other.calls.search).toHaveLength(0);
    expect((await detail(id)).find).toMatchObject({ status: "found", links: [{ url: CDC }] });
  });

  it("A14: 옛 글에서 안 나오면 새로 찾는다. 이미 본 주소는 찾기 입력에만 있고 다시 열지 않는다", async () => {
    const w = start({ quotes: [UNMATCHED] });
    await ask();
    await w.one();
    await w.settled();
    const other = start({ quotes: [UNMATCHED], expansion: { topic: "저녁을 적게 먹기" } });
    await ask();
    await other.one();
    await other.settled();
    expect(other.calls.search[0]).toContain("이미 본 주소");
    expect(other.calls.search[0]).toContain(CDC);
    expect(other.calls.pick).toHaveLength(1);
    expect(other.calls.pick.join("")).not.toContain("이미 본 주소");
    for (const r of records(other.home))
      expect((JSON.parse(r) as { queries: string[] }).queries.join("")).not.toContain(CDC);
  });

  it("A14: 판정이 받아 둔 문장을 직접 답으로 보면 찾기 없이 found", async () => {
    const w = start();
    await ask();
    await w.one();
    await w.settled();
    const other = start({ direct: ["F1"] });
    const id = await ask();
    await other.one();
    await other.settled();
    expect(other.calls.search).toHaveLength(0);
    expect((await detail(id)).find).toMatchObject({ status: "found", links: [{ url: CDC }] });
  });

  it("A13: 오늘 몫 5건을 다 썼으면 찾지 않고 미룬다", async () => {
    const w = start({ env: "ASK_RESEARCH_DAILY_MAX=1\n" });
    await ask();
    await w.one();
    await w.settled();
    const other = start({ env: "ASK_RESEARCH_DAILY_MAX=1\n", expansion: { topic: "저녁 식사" } });
    const id = await ask();
    await other.one();
    await other.settled();
    expect(other.calls.search).toHaveLength(0);
    expect(job(other.home, id).state).toBe("deferred");
  });

  it("A16: 「다」 글은 진행 파일·조사 기록·서버에 인용을 남기지 않고 링크만 보인다", async () => {
    const w = start({ urls: [AAP] });
    const id = await ask();
    await w.one();
    await w.settled();
    expect((await detail(id)).find?.links).toMatchObject([{ url: AAP }]);
    const stored = [
      readFileSync(jobFile(w.home, id), "utf8"),
      ...records(w.home),
      JSON.stringify(h.fake.sqlite.prepare("SELECT quotes FROM evidence_found").all()),
    ].join("\n");
    expect(stored).not.toContain(QUOTE.slice(0, 30));
  });

  it("A19: ASK_RESEARCH_PARALLEL 이 정확히 1 이 아니면 새 길을 쓰지 않는다", () => {
    for (const v of ["true", "0", ""]) {
      const w = start({ env: `ASK_RESEARCH_PARALLEL=${v}\n` });
      expect(w.research.parallel ?? false).toBe(false);
    }
  });
});
