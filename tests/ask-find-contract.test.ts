// 동시에 찾기(T-K4)와 찾은 자료로 답 고치기(T-K5)의 계약 시험: 실제 워커 클라이언트·루프·파이프라인·찾기 줄을 실제 Hono 앱(가짜 D1)에 붙여 돌린다.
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
import { GAP_KINDS } from "../shared/research-schema";
import { ClaudeError, type ClaudeRunner, type Probe } from "../tools/ask-worker/claude.ts";
import { ApiError, createClient, type FindClient } from "../tools/ask-worker/client.ts";
import type { Expansion } from "../tools/ask-worker/expand.ts";
import { goodAnswer, goodFollowup, PACK, review } from "../tools/ask-worker/fixtures.ts";
import { answerFollowup, cardQuestion } from "../tools/ask-worker/followup.ts";
import { handleOne, runLoop, type LoopDeps } from "../tools/ask-worker/loop.ts";
import { readKnowledgeStrict } from "../tools/ask-worker/pack.ts";
import { answerQuestion, type PipelineDeps } from "../tools/ask-worker/pipeline.ts";
import {
  FIND_JUDGE_PROMPT_FILE,
  FOLLOWUP_REVIEW_PROMPT_FILE,
  FOLLOWUP_SYSTEM_PROMPT_FILE,
  RESEARCH_PICK_PROMPT_FILE,
  RESEARCH_REVIEW_PROMPT_FILE,
  REVIEW_PROMPT_FILE,
} from "../tools/ask-worker/prompts.ts";
import { parseAllowlist } from "../tools/ask-worker/research-fetch.ts";
import { createResearcher, type Researcher } from "../tools/ask-worker/research.ts";
import {
  readHeld,
  scrubNeedResults,
  type ResearchSource,
} from "../tools/ask-worker/research-store.ts";
import { readOutcomes } from "../tools/ask-worker/family.ts";

const COMMON = GAP_KINDS[1];
const HANDLE = GAP_KINDS[0];
const QUOTE =
  "Many young children eat less on some days and this is usually a normal part of growth.";
const CDC = "https://www.cdc.gov/synthetic/eating";
const AAP = "https://www.healthychildren.org/synthetic/eating";
const HTML = `<html><head><title>Synthetic eating page</title></head><body><h1>Eating</h1><p>This page is for ages 2 to 5 years.</p><p>${QUOTE}</p><p>${"Filler sentence about meals and rest. ".repeat(50)}</p></body></html>`;
const KDCA = "https://health.kdca.go.kr/synthetic/eating";
const KO_QUOTE =
  "어린이는 날마다 먹는 양이 다를 수 있으며 이는 자라는 동안 흔히 보이는 모습입니다.";
const KO_HTML = `<html><head><title>합성 식사 안내</title></head><body><h1>식사</h1><p>${KO_QUOTE}</p><p>${"식사와 휴식에 대한 합성 안내 문장이에요. ".repeat(80)}</p><p>공공누리 제4유형</p></body></html>`;
const AGE = "ages 2 to 5 years";
const NEW_ACTION = "반만 먹어도 그날은 그대로 두어요";
const DRAFT = {
  tryNow: [{ slot: 2, action: NEW_ACTION, source: "N1" }],
  evidence: [{ source: "N1", point: "날마다 먹는 양이 다를 수 있다고 해요" }],
};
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
  for (const r of made.splice(0)) await r.close?.();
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
  /** 몇 번째 고르기인지(1부터) 받아 실패를 만든다. */
  pickError?: (nth: number) => ClaudeError | undefined;
  answerError?: () => ClaudeError | undefined;
  answer?: Parameters<typeof goodAnswer>[0];
  dailyMax?: number;
  find?: Partial<FindClient>;
  pingMs?: number;
  /** 판정이 요지를 보고 돌려주는 주제 문구. */
  judgeTopic?: string;
  /** 영어 기관 글의 본문(기본 HTML). */
  html?: string;
  mirrorPath?: string;
  /** 받기가 연결 오류인 주소. */
  down?: string[];
  /** 고쳐 쓰기(T-K5)를 켠다. */
  revise?: {
    draft?: unknown;
    error?: () => ClaudeError | undefined;
    /** 기본은 켬: 자료가 말하는 대상 나이 구절. */
    age?: string;
    /** 고쳐 쓰기의 정식 DB 읽기(실패 시험). */
    knowledge?: (domains: readonly string[], signal: AbortSignal) => Promise<unknown[]>;
  };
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
      const asks = world.expansion?.asks ?? [COMMON];
      return done({
        asks: asks.map((kind) => ({ kind, direct: world.direct ?? [] })),
        topic: world.judgeTopic ?? "",
      });
    }
    if (req.systemPromptFile === RESEARCH_PICK_PROMPT_FILE) {
      calls.pick.push(req.prompt);
      const err = world.pickError?.(calls.pick.length);
      if (err) throw err;
      return done({
        relevant: true,
        quotes: world.quotes ?? [QUOTE],
        summary: "",
        kind: COMMON,
        ...(world.revise ? { age: world.revise.age ?? AGE } : {}),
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
  const brief = new Map<string, ResearchSource[]>();
  const heldPath = join(home, "research-held.json");
  const reviseCalls: string[] = [];
  const reviseClaude: ClaudeRunner = (req) => {
    const done = (output: unknown) => Promise.resolve({ output, ms: 1, model: "opus-synthetic" });
    events.push(req.systemPromptFile);
    reviseCalls.push(req.prompt);
    const err = world.revise?.error?.();
    if (err) return Promise.reject(err);
    const draft = world.revise?.draft ?? DRAFT;
    if (req.systemPromptFile === "revise.md") return done(draft);
    const ids = [...req.prompt.matchAll(/^([\w.]+) \((?:자료|잇는)/gm)].map((m) => m[1]);
    return done({
      units: ids.map((id) => ({ id, support: "yes", conflict: "none", harm: "none" })),
      sources: [{ id: "N1", ageIsAudience: "yes" }],
    });
  };
  const dataDir = join(home, "data");
  const needsDir = join(home, "needs");
  mkdirSync(dataDir, { recursive: true });
  const research = createResearcher({
    dir: join(home, "research"),
    digestPath: join(home, "digest.json"),
    allow: parseAllowlist("cdc.gov | CDC\nhealthychildren.org | AAP\nhealth.kdca.go.kr | KDCA\n"),
    runClaude: researchClaude,
    model: "opus",
    prompts: {
      judge: "judge.md",
      search: "search.md",
      pick: RESEARCH_PICK_PROMPT_FILE,
      review: RESEARCH_REVIEW_PROMPT_FILE,
    },
    fetch: (url) => {
      if (world.down?.includes(url)) return Promise.reject(new TypeError("synthetic network"));
      const html =
        url === CDC || url === AAP ? (world.html ?? HTML) : url === KDCA ? KO_HTML : null;
      return Promise.resolve(
        html === null
          ? new Response("", { status: 404 })
          : new Response(html, { status: 200, headers: { "content-type": "text/html" } }),
      );
    },
    timeoutMs: 20_000,
    dailyMax: world.dailyMax ?? 5,
    judgeDailyMax: 20,
    needsDir,
    ...(world.mirrorPath ? { mirrorPath: world.mirrorPath } : {}),
    denylist: () => ["테스트아이", "교사a"],
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
    ping: () => Promise.resolve(),
    now: () => clock,
    useResearch: true,
    ...(world.pingMs ? { pingMs: world.pingMs } : {}),
    find: {
      dir: join(home, "research-finds"),
      report: (b, s) => (world.find?.findReport ?? client.findReport)(b, s),
      knowledge: () => Promise.resolve(world.rows ?? []),
      judgePrompt: FIND_JUDGE_PROMPT_FILE,
      deferHour: 22,
      ...(world.revise ? { revise: { brief, held: () => readHeld(heldPath) } } : {}),
    },
    ...(world.revise
      ? {
          revise: {
            client,
            runClaude: reviseClaude,
            model: "opus",
            reviewModel: "opus",
            prompts: { write: "revise.md", review: "revise-review.md" },
            heldPath,
            brief,
            history: () => client.history(60),
            knowledge: world.revise.knowledge,
          },
        }
      : {}),
  });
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
    client,
    reviseCalls,
    brief,
    heldPath,
    answerPrompts,
    events,
    home,
    one: () => handleOne(deps, signal),
    idle: () => research.runOne(signal),
    /** 실제 루프(쉬는 틈만 짧게). */
    loop: (stop: AbortSignal, probe?: Probe) =>
      runLoop(
        {
          ...deps,
          sleep: () => new Promise((r) => setTimeout(r, 5)),
          ...(probe ? { probe } : {}),
        },
        stop,
      ),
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
const needs = (home: string) => {
  const dir = join(home, "needs");
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => n.endsWith(".json"))
        .map((n) => readFileSync(join(dir, n), "utf8"))
    : [];
};
const TOPIC = "점심을 적게 먹기";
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
      links: [{ url: CDC, tag: "관리자가 아직 확인하지 않은 자료" }],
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
    // 「찾아본 곳」에 쓸 칸은 허용 목록이 아니라 실제로 연 호스트다(T-K6)
    const row = h.fake.sqlite.prepare("SELECT places FROM ask_find").get() as { places: string };
    expect(JSON.parse(row.places)).toEqual(["cdc.gov"]);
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
    const first = start({ dailyMax: 0 });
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
    const world: World = { searchGate, answer: { level: 4 } };
    const w = start(world);
    await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    const red = await ask("자다가 경련을 했어요");
    world.answer = { level: 10 };
    await w.one();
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
    expect([...records(w.home), ...needs(w.home)].join("")).toContain(TOPIC);
    h.fake.sqlite.exec(change);
    await w.settled();
    expect(job(w.home, id)).toMatchObject({ state: "closed", topic: "" });
    const left = [
      readFileSync(jobFile(w.home, id), "utf8"),
      ...records(w.home),
      ...needs(w.home),
    ].join("");
    expect(left).not.toContain(TOPIC);
    expect(left).not.toContain(CDC);
    expect(records(w.home)).toHaveLength(1); // 하루 몫 셈용 파일은 남는다
  });

  it("A10: 지운 질문의 미룬 파일은 다시 켜면 닫히고, 30일 지난 것은 failed(expired). _judge.json 은 그대로", async () => {
    const first = start({ dailyMax: 0 });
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

  it("A11: 자료를 받은 뒤에 한도가 나면 미루지 않고 받은 자료를 알린다", async () => {
    const w = start({
      urls: [CDC, KDCA],
      pickError: (nth) => (nth === 2 ? new ClaudeError("claude_error", "usage_limit") : undefined),
    });
    const id = await ask();
    await w.one();
    await w.settled();
    expect(w.calls.pick).toHaveLength(2);
    expect((await detail(id)).find).toMatchObject({ status: "found", links: [{ url: CDC }] });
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

  it("찾아 둔 자료로 found 가 되면 확보 목록에는 그 종류의 자료만 근거로 적는다", async () => {
    const w = start();
    await ask();
    await w.one();
    await w.settled();
    const other = start({
      direct: ["F1"],
      expansion: { asks: [COMMON, HANDLE], topic: "저녁 식사" },
    });
    await ask();
    await other.one();
    await other.settled();
    const rows = needs(other.home).map(
      (n) => JSON.parse(n) as { topic: string; gap: string; lastResult: string; from?: string[] },
    );
    const based = rows.filter((n) => n.topic === "저녁 식사" && n.from !== undefined);
    expect(based).toHaveLength(1);
    for (const n of based)
      expect(n).toMatchObject({ gap: COMMON, lastResult: "found", from: [CDC] });
    expect(rows.some((n) => n.topic === "저녁 식사" && n.gap === COMMON)).toBe(true);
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
    const w = start({ dailyMax: 1 });
    await ask();
    await w.one();
    await w.settled();
    const other = start({ dailyMax: 1, expansion: { topic: "저녁 식사" } });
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
});

describe("꺼 둔 설정·재시작·지름길(검토 지적)", () => {
  const OTHER_BODY = "새 장난감을 자꾸 던져요";
  const findOff = () => Promise.resolve({ enabled: false });

  it("enabled:false 는 미룬 건을 닫지 않는다. 찾기를 시작할 때만 닫는다", async () => {
    const first = start({ dailyMax: 0 });
    const id = await ask();
    await first.one();
    await first.settled();
    await first.research.close?.();
    const before = readFileSync(jobFile(first.home, id), "utf8");

    const next = start({ find: { findReport: findOff } });
    next.research.resume?.();
    await next.settled();
    await next.idle();
    expect(readFileSync(jobFile(next.home, id), "utf8")).toBe(before);

    const off = start({ find: { findReport: findOff }, expansion: { topic: "저녁 식사" } });
    const other = await ask();
    await off.one();
    await off.settled();
    expect(job(off.home, other).state).toBe("closed");
    expect(off.calls.search).toHaveLength(0);
  });

  it("판정 중에 답이 먼저 끝난 건은 다시 켜도 판정이 고른 빈칸을 찾는다", async () => {
    const judgeGate = gate();
    const first = start({ rows: [knowledgeRow()], judgeGate, searchGate: gate() });
    const id = await ask();
    await first.one();
    judgeGate.open();
    await until(() => first.calls.search.length === 1);
    const next = start();
    next.research.resume?.();
    await next.settled();
    expect(next.calls.search).toHaveLength(1);
    expect(next.calls.search[0]).toContain(COMMON);
    expect(next.calls.search[0]).not.toContain(HANDLE);
    expect(job(next.home, id).state).toBe("done");
  });

  it.each(["판정이 먼저", "답이 먼저"])(
    "영역이 other 이고 주제가 비면 일반 권고여도 찾지 않는다(%s)",
    async (order) => {
      const judgeGate = gate();
      const w = start({
        expansion: { domains: ["other"], topic: "" },
        ...(order === "답이 먼저" ? { judgeGate } : {}),
      });
      const id = await ask(OTHER_BODY);
      await w.one();
      judgeGate.open();
      await w.settled();
      expect(w.calls.search).toHaveLength(0);
      expect(job(w.home, id).state).toBe("covered");
      expect(serverRows()).toEqual([]);
    },
  );

  it("A15: 요지는 판정 입력에만 있고 진행 파일·로그·검색 입력에는 질문 글과 요지가 없다", async () => {
    const w = start({
      expansion: { domains: ["other"], topic: "" },
      judgeTopic: "장난감 던지기",
    });
    const id = await ask(OTHER_BODY);
    await w.one();
    await w.settled();
    expect(w.calls.judge[0]).toContain(`질문 요지: ${OTHER_BODY}`);
    expect(w.calls.search).toHaveLength(1);
    const kept = [readFileSync(jobFile(w.home, id), "utf8"), ...w.calls.search, ...logs].join("\n");
    expect(kept).not.toContain("자꾸 던져요");
  });

  it("A16: 한국 기관의 「나」 인용이 useClass 와 함께 서버에 저장된다", async () => {
    const sent: string[] = [];
    const client = createClient({
      origin: ORIGIN,
      token: TEST_WORKER_TOKEN,
      fetchFn: ((url: string, init: RequestInit) =>
        h.handle(new Request(url, init))) as unknown as typeof fetch,
    });
    const w = start({
      urls: [KDCA],
      quotes: [KO_QUOTE],
      find: {
        findReport: (b) => {
          sent.push(JSON.stringify(b));
          return client.findReport(b);
        },
      },
    });
    await ask();
    await w.one();
    await w.settled();
    expect(sent.join("")).toContain('"useClass":"나"');
    expect(h.fake.sqlite.prepare("SELECT url, quotes FROM evidence_found").all()).toEqual([
      { url: KDCA, quotes: JSON.stringify([KO_QUOTE]) },
    ]);
  });

  it("숨긴 조사 기록은 30일 규칙에 세되 링크를 보이지 않는다", async () => {
    const w = start({ quotes: [UNMATCHED], rows: [knowledgeRow()] });
    await ask();
    await w.one();
    await w.settled();
    const dir = join(w.home, "research");
    for (const n of readdirSync(dir)) {
      const r = JSON.parse(readFileSync(join(dir, n), "utf8")) as object;
      writeFileSync(join(dir, n), JSON.stringify({ ...r, hidden: true }));
    }
    const id = await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search).toHaveLength(1);
    expect((await detail(id)).find).toMatchObject({ status: "none", links: [] });
  });

  it("옛 글을 다시 받다 난 연결 오류는 새 찾기의 「못 찾음」을 멈춤으로 바꾸지 않는다", async () => {
    const world: World = { quotes: [UNMATCHED] };
    const w = start(world);
    await ask();
    await w.one();
    await w.settled();
    world.down = [CDC];
    world.urls = [AAP];
    world.expansion = { topic: "저녁을 적게 먹기" };
    const id = await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search).toHaveLength(2);
    expect((await detail(id)).find?.status).toBe("none");
  });

  it("판정 전에 미룬 건은 알리지 않아, 다음 날 covered 로 끝나도 화면에 약속이 남지 않는다", async () => {
    const world: World = {
      rows: [knowledgeRow()],
      direct: ["K1"],
      answer: {
        tryNow: [{ action: "식사 시간을 정해 두어요", say: "밥 먹자", basis: "SYN-IV-01" }],
      },
    };
    const w = start(world);
    w.research.halt?.();
    const id = await ask();
    await w.one();
    await w.settled();
    expect(job(w.home, id).state).toBe("deferred");
    expect(serverRows()).toEqual([]);
    clock = new Date(2030, 0, 2, 23);
    await w.idle();
    await w.settled();
    expect(job(w.home, id).state).toBe("covered");
    expect(serverRows()).toEqual([]);
  });

  it("판정 전에 미룬 건에도 일반 권고를 적어 두었다가 판정 뒤에 찾는다", async () => {
    const w = start({ rows: [knowledgeRow()], direct: ["K1"] });
    w.research.halt?.();
    const id = await ask();
    await w.one();
    await w.settled();
    clock = new Date(2030, 0, 2, 23);
    await w.idle();
    await w.settled();
    expect(w.calls.search).toHaveLength(1);
    expect(w.calls.search[0]).toContain(HANDLE);
    expect(job(w.home, id).state).toBe("done");
  });

  it("찾지 않고 미뤄도 확보 목록에 적고, 뒤에 찾을 때 두 번 세지 않는다", async () => {
    const first = start({ dailyMax: 0, expansion: { asks: [COMMON, HANDLE] } });
    await ask();
    await first.one();
    await first.settled();
    const read = () =>
      needs(first.home).map((n) => JSON.parse(n) as { count: number; lastResult: string });
    expect(read()).toMatchObject([
      { count: 1, lastResult: "skipped" },
      { count: 1, lastResult: "skipped" },
    ]);
    await first.research.close?.();
    const next = start();
    next.research.resume?.();
    clock = new Date(2030, 0, 2, 23);
    await next.idle();
    await next.settled();
    expect(next.calls.search).toHaveLength(1);
    expect(read().map((n) => n.count)).toEqual([1, 1]);
    expect(
      read()
        .map((n) => n.lastResult)
        .sort(),
    ).toEqual(["empty", "found"]);
  });

  it("받지 않는 보고 하나가 뒤의 보고를 막지 않고, 30일이 지나면 닫는다", async () => {
    let failing = 0;
    const w = start({
      find: {
        findReport: (b) => {
          if (b.status === "searching") return Promise.resolve({ enabled: true });
          if (failing === 0 || b.questionId === failing)
            return Promise.reject(Object.assign(new Error("x"), { status: 500 }));
          return Promise.resolve({ enabled: true, status: b.status });
        },
      },
    });
    const bad = await ask();
    await w.one();
    await w.settled();
    const good = await ask();
    await w.one();
    await w.settled();
    failing = bad;
    await w.idle();
    expect([job(w.home, bad).state, job(w.home, good).state]).toEqual(["reporting", "done"]);
    // 30일은 보고를 시작한 때부터 센다
    patchJob(w.home, bad, { reportingAt: new Date(2029, 10, 1).toISOString() });
    await w.idle();
    expect(job(w.home, bad)).toMatchObject({ state: "closed", topic: "" });
  });

  it("가는 중인 60초 신호가 끝난 뒤에 deferred 를 알린다", async () => {
    const searchGate = gate();
    const beat = gate();
    const sent: string[] = [];
    const w = start({
      searchGate,
      pingMs: 10,
      searchError: () => new ClaudeError("claude_error", "usage_limit"),
      find: {
        findReport: async (b) => {
          sent.push(b.status);
          if (sent.length === 2) await beat.wait;
          return { enabled: true, status: b.status };
        },
      },
    });
    const id = await ask();
    await w.one();
    await until(() => sent.length === 2);
    searchGate.open();
    await new Promise((r) => setTimeout(r, 100));
    expect(sent).not.toContain("deferred");
    beat.open();
    await w.settled();
    expect(sent.at(-1)).toBe("deferred");
    expect(job(w.home, id).state).toBe("deferred");
  });
});

describe("켤 때의 정리", () => {
  async function twoDeferred() {
    const w = start({ dailyMax: 0 });
    for (let i = 0; i < 2; i++) {
      await ask();
      await w.one();
      await w.settled();
    }
  }

  it("연결 오류면 첫 건에서 멈춘다", async () => {
    await twoDeferred();
    const findReport = vi.fn(() => Promise.reject(new TypeError("synthetic network")));
    const next = start({ find: { findReport } });
    next.research.resume?.(new AbortController().signal);
    await next.settled();
    expect(findReport).toHaveBeenCalledTimes(1);
  });

  it("중단 신호가 이미 섰으면 알리지 않는다", async () => {
    await twoDeferred();
    const findReport = vi.fn(() => Promise.reject(new TypeError("synthetic network")));
    const next = start({ find: { findReport } });
    next.research.resume?.(AbortSignal.abort());
    await next.settled();
    expect(findReport).not.toHaveBeenCalled();
  });
});

describe("로그인 만료와 루프", () => {
  const authError = () => new ClaudeError("claude_error", "auth");

  it("찾기 쪽 로그인 만료 뒤에는 줄에 선 건을 시작하지 않고, 풀리면 이어 간다", async () => {
    const searchGate = gate();
    let expired = true;
    const w = start({ searchGate, searchError: () => (expired ? authError() : undefined) });
    const first = await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    const rest: number[] = [];
    for (let i = 0; i < 2; i++) {
      rest.push(await ask());
      await w.one();
    }
    searchGate.open();
    await w.settled();
    expect(w.calls.search).toHaveLength(1);
    expect(job(w.home, first)).toMatchObject({ state: "deferred", reason: "auth" });
    expect(rest.map((id) => job(w.home, id).state)).toEqual(["queued", "queued"]);
    expect(await w.idle()).toEqual({ ran: false, authFailed: true });
    expect(await w.idle()).toEqual({ ran: false, authFailed: false });
    expect(w.calls.search).toHaveLength(1);
    expired = false;
    w.research.authResumed?.();
    await w.settled();
    expect(rest.map((id) => job(w.home, id).state)).toEqual(["done", "done"]);
  });

  it("답과 찾기가 함께 만료돼도 일시정지는 한 번이다", async () => {
    const answerGate = gate();
    let expired = true;
    const w = start({
      answerGate,
      answerError: () => (expired ? authError() : undefined),
      searchError: () => (expired ? authError() : undefined),
    });
    await ask();
    let probes = 0;
    const probe: Probe = () => {
      probes += 1;
      if (probes > 1) expired = false; // 첫 시험은 시작 시험
      return Promise.resolve({ ok: true });
    };
    const stop = new AbortController();
    const loop = w.loop(stop.signal, probe);
    await until(() => w.calls.search.length === 1);
    answerGate.open();
    await until(() => logs.some((l) => l.includes("auth_resumed")));
    await new Promise((r) => setTimeout(r, 100));
    stop.abort();
    await loop;
    expect(logs.filter((l) => l.includes('"auth_paused"'))).toHaveLength(1);
  });

  it("루프: 찾는 중에도 claim 을 이어 가고, 끝낼 때 파일을 queued 로 되돌린다", async () => {
    const w = start({ searchGate: gate() });
    const id = await ask();
    const stop = new AbortController();
    const loop = w.loop(stop.signal);
    await until(() => w.calls.search.length === 1);
    const second = await ask();
    await until(() => w.answerPrompts.length >= 2);
    expect((await detail(second)).status).toBeDefined();
    stop.abort();
    await loop;
    expect(job(w.home, id)).toMatchObject({ state: "queued", tries: 0 });
  });
});

describe("T-K4 남은 지적", () => {
  const remove = (id: number) => sessionCall(h, cookie, "DELETE", `/api/ask/${String(id)}`);
  const readNeeds = (dir: string) =>
    needs(dir).map(
      (n) => JSON.parse(n) as { count: number; lastResult: string | null; from?: string[] },
    );

  it.each([
    ["삭제", "UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z'"],
    ["위급 잠금", "UPDATE ask_question SET red_lock = 1"],
  ])(
    "판정 전에 미룬 건: %s 뒤 다시 켜면 닫고 주제 문구를 지운다. 판정은 부르지 않는다",
    async (_n, change) => {
      const first = start({ rows: [knowledgeRow()] });
      first.research.halt?.();
      const id = await ask();
      await first.one();
      await first.settled();
      expect(job(first.home, id)).toMatchObject({ state: "deferred", topic: TOPIC });
      await first.research.close?.();
      h.fake.sqlite.exec(change);

      const next = start({ rows: [knowledgeRow()] });
      next.research.resume?.();
      await next.settled();
      expect(job(next.home, id)).toMatchObject({ state: "closed", topic: "" });
      clock = new Date(2030, 0, 2, 23);
      await next.idle();
      await next.settled();
      expect(next.calls.judge).toHaveLength(0);
      expect(serverRows()).toEqual([]);
    },
  );

  it("열려 있는 판정 전 건은 다시 켜도 그대로이고 서버에 아무것도 쓰지 않는다", async () => {
    const first = start({ rows: [knowledgeRow()] });
    first.research.halt?.();
    const id = await ask();
    await first.one();
    await first.settled();
    await first.research.close?.();
    const before = readFileSync(jobFile(first.home, id), "utf8");
    const next = start();
    next.research.resume?.();
    await next.settled();
    expect(readFileSync(jobFile(next.home, id), "utf8")).toBe(before);
    expect(serverRows()).toEqual([]);
  });

  it("줄에서 기다리는 사이에 지운 질문은 판정하지 않고 닫는다", async () => {
    const searchGate = gate();
    const world: World = { searchGate };
    const w = start(world);
    await ask();
    await w.one();
    await until(() => w.calls.search.length === 1);
    world.rows = [knowledgeRow()];
    const id = await ask();
    await w.one();
    await remove(id);
    searchGate.open();
    await w.settled();
    expect(job(w.home, id)).toMatchObject({ state: "closed", topic: "" });
    expect(w.calls.judge).toHaveLength(0);
  });

  it("check 는 설정이 꺼져 있어도 닫힌 질문을 409 로 알리고 아무것도 쓰지 않는다", async () => {
    const client = createClient({
      origin: ORIGIN,
      token: TEST_WORKER_TOKEN,
      fetchFn: ((url: string, init: RequestInit) =>
        h.handle(new Request(url, init))) as unknown as typeof fetch,
    });
    const id = await ask();
    const check = () =>
      client.findReport({
        questionId: id,
        turnId: 0,
        status: "check",
        code: "ok",
        domain: "feeding",
        missing: [],
        places: [],
        sources: [],
      });
    await expect(check()).resolves.toEqual({ enabled: true });
    h.fake.sqlite.exec("UPDATE app_setting SET value = '0' WHERE key = 'research_ui'");
    await expect(check()).resolves.toEqual({ enabled: false });
    await remove(id);
    await expect(check()).rejects.toMatchObject({ status: 409 });
    expect(serverRows()).toEqual([]);
  });

  it("만료 보고가 503 이면 닫지 않고, 다음 차례에 성공하면 서버는 failed 다", async () => {
    const first = start({ dailyMax: 0 });
    const id = await ask();
    await first.one();
    await first.settled();
    await first.research.close?.();
    patchJob(first.home, id, { createdAt: new Date(2029, 10, 1).toISOString() });
    const client = createClient({
      origin: ORIGIN,
      token: TEST_WORKER_TOKEN,
      fetchFn: ((url: string, init: RequestInit) =>
        h.handle(new Request(url, init))) as unknown as typeof fetch,
    });
    let down = true;
    const next = start({
      dailyMax: 0,
      find: {
        findReport: (b) =>
          down
            ? Promise.reject(Object.assign(new Error("x"), { status: 503 }))
            : client.findReport(b),
      },
    });
    next.research.resume?.();
    await next.settled();
    await next.idle();
    expect(job(next.home, id).state).toBe("reporting");
    down = false;
    await next.idle();
    expect(job(next.home, id).state).toBe("done");
    expect(serverRows()).toMatchObject([{ status: "failed", code: "expired" }]);
  });

  it("미룰 때 skipped 로 적은 종류는 찾기를 시작하면 null 이 되고 횟수는 그대로다", async () => {
    const first = start({ dailyMax: 0 });
    await ask();
    await first.one();
    await first.settled();
    await first.research.close?.();
    expect(readNeeds(first.home)).toMatchObject([{ count: 1, lastResult: "skipped" }]);
    const searchGate = gate();
    const next = start({ searchGate });
    next.research.resume?.();
    clock = new Date(2030, 0, 2, 23);
    await next.idle();
    await until(() => next.calls.search.length === 1);
    expect(readNeeds(next.home)).toMatchObject([{ count: 1, lastResult: null }]);
    searchGate.open();
    await next.settled();
    expect(readNeeds(next.home)).toMatchObject([{ lastResult: "found", from: [CDC] }]);
  });

  it("다른 문구가 찾아 둔 자료로 found 가 된 확보 목록은 시작 정리 뒤에도 found 다", async () => {
    const world: World = {};
    const w = start(world);
    await ask();
    await w.one();
    await w.settled();
    world.expansion = { topic: "저녁 식사" };
    world.rows = [knowledgeRow()];
    world.direct = ["F1"];
    await ask();
    await w.one();
    await w.settled();
    expect(w.calls.search).toHaveLength(1);
    const needsDir = join(w.home, "needs");
    expect(scrubNeedResults(join(w.home, "research"), needsDir)).toEqual({ changed: 0, failed: 0 });
    expect(readNeeds(w.home).map((n) => n.lastResult)).toEqual(["found", "found"]);
  });
});

// ── 찾은 자료로 답 고치기(T-K5) ────────────────────────────

interface Revised {
  answer: {
    answer: {
      tryNow: { action: string; basis: string }[];
      fromRecords: unknown[];
      evidence: { ref: string; point: string }[];
    };
  };
  cardUpdates: { used: number };
  find: { status: string; line: string } | null;
  revisions: { version: number; changed: string[]; sources: { url: string; tag: string }[] }[];
}
const revised = async (id: number): Promise<Revised> =>
  (await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`)).json<Revised>();
const reviseRows = () =>
  h.fake.sqlite.prepare("SELECT status, code, attempts FROM ask_revise ORDER BY id").all();

/** 첫 답을 게시하고 찾기까지 끝낸다(고쳐 쓰기는 아직). */
async function searched(world: World) {
  const w = start(world);
  const id = await ask();
  await w.one();
  await w.settled();
  return { w, id };
}
const actions = (r: Revised) => r.answer.answer.tryNow.map((t) => t.action);

describe("찾은 자료로 답 고치기", () => {
  it("A1·A5: 0줄 질문은 첫 답 뒤에 단추 없이 2판이 나오고 카드 갱신 횟수는 0이다", async () => {
    const { w, id } = await searched({ revise: {} });
    const first = await revised(id);
    expect(first.find).toMatchObject({ status: "revising" });
    expect(await w.idle()).toMatchObject({ ran: true });
    const after = await revised(id);
    expect(actions(after)).toEqual(["식사 시간을 정해 두어요", NEW_ACTION]);
    expect(after.answer.answer.fromRecords).toEqual(first.answer.answer.fromRecords);
    expect(after.cardUpdates.used).toBe(0);
    expect(after.find).toMatchObject({ status: "found", line: "자료를 찾았어요" });
    expect(after.revisions).toMatchObject([
      {
        version: 2,
        changed: [NEW_ACTION],
        sources: [{ url: CDC, tag: "관리자가 아직 확인하지 않은 자료 · CDC" }],
      },
    ]);
    expect(reviseRows()).toEqual([{ status: "done", code: "ok", attempts: 1 }]);
  });

  it("A2: 직접 답하는 줄에 기댄 할 일은 고쳐 내도 그대로다", async () => {
    const draft = {
      ...DRAFT,
      tryNow: [{ slot: 1, action: "잠긴 줄을 바꿔요", source: "N1" }, ...DRAFT.tryNow],
    };
    const { w, id } = await searched({
      rows: [knowledgeRow({ item_id: "SYN-IV-01" })],
      direct: ["K1"],
      revise: { draft },
    });
    await w.idle();
    expect(actions(await revised(id))).toEqual(["식사 시간을 정해 두어요", NEW_ACTION]);
  });

  it("A3: 줄은 있어도 직접 답이 아니면 그 줄에 기댄 할 일이 바뀐다", async () => {
    const draft = { tryNow: [{ slot: 1, action: NEW_ACTION, source: "N1" }] };
    const { w, id } = await searched({
      rows: [knowledgeRow({ item_id: "SYN-IV-01" })],
      revise: { draft },
    });
    await w.idle();
    const after = await revised(id);
    expect(actions(after)[0]).toBe(NEW_ACTION);
    expect(after.answer.answer.tryNow[0]?.basis).not.toBe("SYN-IV-01");
  });

  it("나이가 맞지 않으면 모델을 부르지 않고 링크만 남는다", async () => {
    const { w, id } = await searched({ revise: { age: "" } });
    expect(await w.idle()).toMatchObject({ ran: false });
    expect(reviseRows()).toEqual([{ status: "kept", code: "not_usable", attempts: 0 }]);
    expect(w.reviseCalls).toEqual([]);
    expect((await revised(id)).find).toMatchObject({ status: "none" });
  });

  it("A12: 10단계가 된 질문은 kept closed 이고 모델 호출이 0번이다", async () => {
    const { w } = await searched({ revise: {} });
    h.fake.sqlite.exec("UPDATE ask_answer SET level = 10");
    await w.idle();
    expect(reviseRows()).toEqual([{ status: "kept", code: "closed", attempts: 0 }]);
    expect(w.reviseCalls).toEqual([]);
  });

  it("A13: 고쳐 쓰기를 기다리는 동안 온 질문이 먼저다", async () => {
    const { w } = await searched({ revise: {} });
    await ask();
    w.events.length = 0;
    const stop = new AbortController();
    const running = w.loop(stop.signal);
    await until(() => w.events.includes("revise-review.md"));
    stop.abort();
    await running;
    expect(w.events.indexOf("answer")).toBeLessThan(w.events.indexOf("revise.md"));
  });

  it("A16: 「다」 글은 근거 줄에만 쓰고 파일·서버 표에 남지 않는다", async () => {
    const draft = {
      tryNow: [{ slot: 2, action: NEW_ACTION, source: "N1" }],
      evidence: [{ source: "N1", point: "날마다 먹는 양이 다를 수 있다고 해요" }],
    };
    const { w, id } = await searched({ urls: [AAP], revise: { draft } });
    await w.idle();
    expect(w.reviseCalls[0]).toContain(QUOTE);
    const after = await revised(id);
    expect(actions(after)).not.toContain(NEW_ACTION);
    expect(after.answer.answer.evidence.some((e) => e.point.startsWith("확인 전 자료:"))).toBe(
      true,
    );
    const stored = [
      ...records(w.home),
      readFileSync(jobFile(w.home, id), "utf8"),
      ...["ask_find", "ask_find_link", "evidence_found", "ask_revise", "ask_answer"].map((t) =>
        JSON.stringify(h.fake.sqlite.prepare(`SELECT * FROM ${t}`).all()),
      ),
    ].join("\n");
    expect(stored).not.toContain(QUOTE);
  });

  it("A17: 1판에 남긴 의견은 2판의 새 할 일을 안 된 방법으로 만들지 않는다", async () => {
    const { w, id } = await searched({ revise: {} });
    const res = await sessionCall(h, cookie, "POST", `/api/ask/${String(id)}/feedback`, {
      by: "엄마",
      note: "반만 먹어도 두었는데 효과가 없었어요",
      version: 1,
    });
    expect(res.status).toBeLessThan(300);
    await w.idle();
    const item = (await w.client.history(60)).find((i) => i.id === id);
    expect(item?.tryNowActions).toContain(NEW_ACTION);
    expect(item && readOutcomes(item).failed).not.toContain(NEW_ACTION);
  });

  it("사용량 한도면 시도를 돌려주고 그날은 다시 집지 않는다", async () => {
    const { w } = await searched({
      revise: { error: () => new ClaudeError("claude_exit", "usage_limit") },
    });
    await w.idle();
    expect(reviseRows()).toEqual([{ status: "waiting", code: "usage_limit", attempts: 0 }]);
    await w.idle();
    expect(w.reviseCalls).toHaveLength(1);
  });

  it("A19: 꺼져 있으면 고쳐 쓰기 행이 없고 claim 을 부르지 않는다", async () => {
    const { w } = await searched({});
    const claim = vi.spyOn(w.client, "reviseClaim");
    await w.idle();
    expect(reviseRows()).toEqual([]);
    expect(claim).not.toHaveBeenCalled();
    expect(w.calls.pick).toHaveLength(1);
  });

  it.each(["For ages 9 to 12 years.", "Tips for toddlers."])(
    "A4 ㄱ: 본문의 「%s」로는 고치지 않고 링크 하나만 남는다",
    async (phrase) => {
      const { w, id } = await searched({
        html: HTML.replace(AGE, phrase),
        revise: { age: phrase },
      });
      expect(await w.idle()).toMatchObject({ ran: false });
      expect(reviseRows()).toEqual([{ status: "kept", code: "not_usable", attempts: 0 }]);
      expect(w.reviseCalls).toEqual([]);
      expect((await revised(id)).find).toMatchObject({ status: "none" });
      expect(h.fake.sqlite.prepare("SELECT * FROM ask_find_link").all()).toHaveLength(1);
    },
  );

  it.each(["<h2>Ages 9 to 12 years</h2>", "<p><b>Ages 9 to 12 years</b></p><p>Eat together.</p>"])(
    "다른 나이의 절(%s)에서 뽑은 인용은 글의 대상 나이가 맞아도 고치지 않는다",
    async (head) => {
      const { w } = await searched({
        html: HTML.replace(`<p>${QUOTE}</p>`, `${head}<p>${QUOTE}</p>`),
        revise: {},
      });
      expect(await w.idle()).toMatchObject({ ran: false });
      expect(reviseRows()).toEqual([{ status: "kept", code: "not_usable", attempts: 0 }]);
      expect(w.reviseCalls).toEqual([]);
    },
  );

  it("정식 DB 읽기가 실패하면 모델을 부르지 않고 2판도 없다", async () => {
    // 진짜 읽기 함수에 실행할 수 없는 파이썬 경로를 물린다
    const knowledge = (domains: readonly string[], signal: AbortSignal) =>
      readKnowledgeStrict(
        { pythonBin: join(tmpdir(), "no-such-python"), dataDir: tmpdir(), cacheDir: tmpdir() },
        domains,
        signal,
      );
    const { w } = await searched({ revise: { knowledge } });
    expect(await w.idle()).toMatchObject({ ran: false });
    expect(reviseRows()).toEqual([{ status: "waiting", code: "knowledge", attempts: 0 }]);
    expect(w.reviseCalls).toEqual([]);
    expect(h.fake.sqlite.prepare("SELECT * FROM ask_answer_history").all()).toEqual([]);
  });

  it("DB 를 못 읽으면 10분 쉬고(그동안 답과 찾기는 돈다) 돌아오면 고친다", async () => {
    let down = true;
    let reads = 0;
    const knowledge = () => {
      reads += 1;
      return down ? Promise.reject(new Error("synthetic no db")) : Promise.resolve([]);
    };
    const { w } = await searched({ revise: { knowledge } });
    await w.idle();
    const second = await ask();
    await w.one();
    await w.settled();
    expect((await detail(second)).status).toBe("done");
    expect(w.calls.search.length).toBeGreaterThan(0);
    expect(serverRows()).toHaveLength(2);
    down = false;
    clock = new Date(clock.getTime() + 9 * 60_000);
    await w.idle();
    expect(reads).toBe(1);
    clock = new Date(clock.getTime() + 2 * 60_000);
    await w.idle();
    expect(reviseRows()[0]).toEqual({ status: "done", code: "ok", attempts: 1 });
  });

  it("로그인 만료 뒤 10분은 claim 하지 않고, 지나면 한 번 한다", async () => {
    let expired = true;
    const { w } = await searched({
      revise: {
        error: () => (expired ? new ClaudeError("claude_exit", "auth") : undefined),
      },
    });
    const claim = vi.spyOn(w.client, "reviseClaim");
    expect(await w.idle()).toMatchObject({ authFailed: true });
    expired = false;
    clock = new Date(clock.getTime() + 9 * 60_000);
    await w.idle();
    expect(claim).toHaveBeenCalledTimes(1);
    clock = new Date(clock.getTime() + 2 * 60_000);
    await w.idle();
    expect(claim).toHaveBeenCalledTimes(2);
    expect(reviseRows()).toEqual([{ status: "done", code: "ok", attempts: 1 }]);
  });

  it("메모리의 「다」 글은 진행 파일 20개 몫까지이고 가장 오래된 것부터 버린다", async () => {
    const w = start({ urls: [AAP], revise: {} });
    for (let i = 0; i < 20; i++) w.brief.set(`old-${String(i)}`, []);
    const id = await ask();
    await w.one();
    await w.settled();
    expect(w.brief.size).toBe(20);
    expect(w.brief.has("old-0")).toBe(false);
    expect(w.brief.has("old-1")).toBe(true);
    expect(w.brief.has(`${String(id)}-0`)).toBe(true);
  });

  it("본문이 「2세 미만」 글이면 구절만 잘라 와도 고치지 않는다", async () => {
    const { w } = await searched({
      html: HTML.replace(AGE, "children less than 3 years old"),
      revise: { age: "3 years old" },
    });
    await w.idle();
    expect(reviseRows()).toEqual([{ status: "kept", code: "not_usable", attempts: 0 }]);
    expect(w.reviseCalls).toEqual([]);
  });

  it("검토 입력에 나이 구절이 든 문장 전체가 실린다", async () => {
    const { w } = await searched({ revise: {} });
    await w.idle();
    expect(w.reviseCalls[1]).toContain(
      "대상 나이 구절이 든 문장: This page is for ages 2 to 5 years.",
    );
  });

  it("고칠 일이 없거나 끝나면 메모리의 「다」 글을 지운다(A16)", async () => {
    const draft = { evidence: [{ source: "N1", point: "날마다 다를 수 있다고 해요" }] };
    const done = await searched({ urls: [AAP], revise: { draft } });
    expect(done.w.brief.size).toBe(1);
    await done.w.idle();
    expect(reviseRows()).toEqual([{ status: "done", code: "ok", attempts: 1 }]);
    expect(done.w.brief.size).toBe(0);
  });

  it("나이가 안 맞아 revise:no 인 「다」 글은 바로 지운다", async () => {
    const { w } = await searched({ urls: [AAP], revise: { age: "" } });
    expect(w.brief.size).toBe(0);
  });

  it("올리기가 stale 이면 글을 남겨 다시 고칠 수 있다", async () => {
    const { w } = await searched({ urls: [AAP], revise: {} });
    vi.spyOn(w.client, "reviseFinish").mockRejectedValueOnce(new ApiError(409, "stale"));
    await w.idle();
    expect(w.brief.size).toBe(1);
  });

  it("관리자가 버린 자료로는 고치지 않는다", async () => {
    const { w } = await searched({ revise: {} });
    h.fake.sqlite.exec("UPDATE evidence_found SET status = 'discarded'");
    await w.idle();
    expect(reviseRows()).toEqual([{ status: "kept", code: "no_material", attempts: 1 }]);
    expect(w.reviseCalls).toEqual([]);
  });

  const mirrorFile = () => {
    const dir = mkdtempSync(join(tmpdir(), "yj-mirror-"));
    temps.push(dir);
    const path = join(dir, "research-approved.json");
    const item = {
      id: 1,
      url: CDC,
      title: "합성 확인 안내문",
      org: "CDC",
      domain: "feeding",
      gapKind: COMMON,
      quotes: [QUOTE],
      decidedAt: null,
    };
    writeFileSync(path, JSON.stringify({ items: [item] }));
    return path;
  };

  it("켜져 있으면 나이를 모르는 확인 사본으로는 found 를 끝내지 않고 새로 찾는다", async () => {
    const { w } = await searched({ mirrorPath: mirrorFile(), direct: ["F1"], revise: {} });
    expect(w.calls.search).toHaveLength(1);
    expect(reviseRows()).toEqual([{ status: "waiting", code: null, attempts: 0 }]);
  });

  it("확인 사본에 오른 주소는 찾기에서도 집 PC 의 보류를 이긴다", async () => {
    const world: World = { mirrorPath: mirrorFile(), revise: {} };
    const w = start(world);
    writeFileSync(w.heldPath, JSON.stringify({ [CDC]: { code: "conflict", at: "2030-01-01" } }));
    await ask();
    await w.one();
    await w.settled();
    expect(reviseRows()).toEqual([{ status: "waiting", code: null, attempts: 0 }]);
  });

  it("A20: 로그에 질문·답·인용·주소가 없다", async () => {
    const { w } = await searched({ revise: {} });
    await w.idle();
    const all = logs.join("\n");
    expect(all).toContain('"step":"revise"');
    for (const secret of [BODY, NEW_ACTION, QUOTE, CDC, "식사 시간을 정해"])
      expect(all).not.toContain(secret);
  });
});
