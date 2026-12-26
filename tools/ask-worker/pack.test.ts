// 태어난 주수가 설정에서 context.py 의 환경변수까지 닿는가(T-K2 A11). python 은 띄우지 않고 spawn 을 대신한다.
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "./client.ts";
import { loadConfig } from "./config.ts";
import { buildPack } from "./pack.ts";
import { makeLivePipeline, makePipelineDeps } from "./worker.ts";

const spawned = vi.hoisted(() => [] as NodeJS.ProcessEnv[]);
const sent = vi.hoisted(() => [] as string[]);
const reply = vi.hoisted((): { extra: Record<string, unknown> } => ({ extra: {} }));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: (_bin: string, _args: string[], opts: { env: NodeJS.ProcessEnv }) => {
    spawned.push(opts.env);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: () => true,
    });
    child.stdin.on("data", (b: Buffer) => sent.push(b.toString("utf8")));
    setImmediate(() => {
      child.stdout.write(
        JSON.stringify({
          pack: "",
          refs: [],
          tokens: 0,
          runId: "r",
          cacheHit: false,
          timingMs: {},
          topics: [],
          search: { total: 0, shown: 0, dates: [], keywords: {}, ints: [] },
          ...reply.extra,
        }),
      );
      setImmediate(() => child.emit("close", 0));
    });
    return child;
  },
}));

const home = mkdtempSync(join(tmpdir(), "yj-pack-"));
const saved = process.env.YJ_GESTATION_WEEKS;
beforeAll(() => {
  delete process.env.YJ_GESTATION_WEEKS;
});
afterAll(() => {
  if (saved !== undefined) process.env.YJ_GESTATION_WEEKS = saved;
});
beforeEach(() => {
  spawned.length = 0;
  sent.length = 0;
  reply.extra = {};
});

const OPTS = { pythonBin: "python", dataDir: join(home, "data"), cacheDir: join(home, "cache") };

function config(extra: string) {
  const file = join(home, `w-${Math.random().toString(36).slice(2)}.env`);
  writeFileSync(
    file,
    `APP_ORIGIN=https://app.example.test\nASK_WORKER_TOKEN=${"x".repeat(32)}\n${extra}`,
  );
  return loadConfig({ file, env: {} });
}

describe("태어난 주수 전달", () => {
  it("buildPack 은 값이 있을 때만 YJ_GESTATION_WEEKS 를 넘긴다", async () => {
    await buildPack({ ...OPTS, gestationWeeks: 32 }, "합성 질문");
    await buildPack(OPTS, "합성 질문");
    expect(spawned[0]?.YJ_GESTATION_WEEKS).toBe("32");
    expect(spawned[1]).not.toHaveProperty("YJ_GESTATION_WEEKS");
  });

  it("makePipelineDeps 는 설정의 값을 넘긴다", async () => {
    for (const extra of ["CHILD_GESTATION_WEEKS=32\n", ""]) {
      const deps = makePipelineDeps(config(extra), OPTS);
      await deps.buildPack("합성 질문");
    }
    expect(spawned[0]?.YJ_GESTATION_WEEKS).toBe("32");
    expect(spawned[1]).not.toHaveProperty("YJ_GESTATION_WEEKS");
  });
});

describe("상태 정리 표와 가족 기록(T-K8)", () => {
  const logs = [{ type: "cry" as const, on: "2020-03-05", values: { minutes: 5 } }];

  it("가족 기록은 stdin 으로만 넘기고, context.py 가 낸 칸을 돌려준다", async () => {
    reply.extra = { homeAsk: "합성 되묻는 말", care: ["소아과"], careNow: true };
    const out = await buildPack(OPTS, "합성 질문", undefined, undefined, logs);
    expect(JSON.parse(sent.join(""))).toEqual({ question: "합성 질문", familyLogs: logs });
    expect(out).toMatchObject(reply.extra);
    sent.length = 0;
    await buildPack(OPTS, "합성 질문");
    expect(JSON.parse(sent.join(""))).toEqual({ question: "합성 질문" });
  });

  it("위급이면 redFlag 를 stdin 으로 넘기고, 아니면 칸이 없다", async () => {
    const deps = makePipelineDeps(config(""), OPTS);
    await deps.buildPack("합성 질문", undefined, undefined, true);
    expect(JSON.parse(sent.join(""))).toEqual({ question: "합성 질문", redFlag: true });
    sent.length = 0;
    await deps.buildPack("합성 질문", undefined, undefined, false);
    expect(JSON.parse(sent.join(""))).toEqual({ question: "합성 질문" });
  });

  it("A16: 표를 못 쓰면 까닭 코드만 로그에 남긴다", async () => {
    const lines: [string, unknown][] = [];
    const log = (event: string, fields?: unknown) => {
      lines.push([event, fields]);
    };
    const deps = makePipelineDeps(config(""), OPTS, undefined, undefined, undefined, log, () =>
      Promise.resolve(logs),
    );
    for (const stateNote of ["missing", "broken", "stale"]) {
      reply.extra = { stateNote };
      await deps.buildPack("합성 질문");
    }
    reply.extra = {};
    await deps.buildPack("합성 질문");
    expect(lines).toEqual(
      ["missing", "broken", "stale"].map((code) => ["state_unavailable", { code }]),
    );
    expect(JSON.parse(sent[0] ?? "")).toMatchObject({ familyLogs: logs });
  });

  it("A16: 가족 기록 가져오기가 실패해도 답 재료를 만든다. 넘기지 않으면 칸이 없다", async () => {
    const failing = makePipelineDeps(
      config(""),
      OPTS,
      undefined,
      undefined,
      undefined,
      undefined,
      () => Promise.reject(new Error("x")),
    );
    await expect(failing.buildPack("합성 질문")).resolves.toMatchObject({ runId: "r" });
    sent.length = 0;
    await makePipelineDeps(config(""), OPTS).buildPack("합성 질문");
    expect(JSON.parse(sent.join(""))).not.toHaveProperty("familyLogs");
  });

  it("운영 배선: client.familyLogs 가 받은 기록이 context.py 의 stdin 까지 간다", async () => {
    const paths: string[] = [];
    const client = createClient({
      origin: "https://app.example.test",
      token: "x".repeat(32),
      fetchFn: (input) => {
        paths.push(new URL(input instanceof Request ? input.url : input).pathname);
        return Promise.resolve(new Response(JSON.stringify({ items: logs })));
      },
    });
    const deps = makeLivePipeline(config(`DATA_DIR=${OPTS.dataDir}\n`), {
      home,
      client,
      log: () => undefined,
      getHistory: () => Promise.resolve([]),
    });
    await deps.buildPack("합성 질문");
    await deps.buildPack("합성 질문");
    expect(paths).toEqual(["/api/worker/family-logs"]); // 60초 캐시
    expect(JSON.parse(sent[0] ?? "")).toMatchObject({ familyLogs: logs });
  });

  it("운영 배선: 가져오기에 실패하면 코드 한 줄만 남기고 빈 목록으로 답 재료를 만든다", async () => {
    const lines: unknown[][] = [];
    const deps = makeLivePipeline(config(""), {
      home,
      client: { familyLogs: () => Promise.reject(new Error("합성 본문")) },
      log: (...args: unknown[]) => {
        lines.push(args);
      },
      getHistory: () => Promise.resolve([]),
    });
    await expect(deps.buildPack("합성 질문")).resolves.toMatchObject({ runId: "r" });
    expect(lines).toEqual([["family_logs_unavailable"]]);
  });
});
