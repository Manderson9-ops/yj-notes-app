// 태어난 주수가 설정에서 context.py 의 환경변수까지 닿는가(T-K2 A11). python 은 띄우지 않고 spawn 을 대신한다.
import { EventEmitter } from "node:events";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "./config.ts";
import { buildPack } from "./pack.ts";
import { makePipelineDeps } from "./worker.ts";

const spawned = vi.hoisted(() => [] as NodeJS.ProcessEnv[]);

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: (_bin: string, _args: string[], opts: { env: NodeJS.ProcessEnv }) => {
    spawned.push(opts.env);
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      kill: () => true,
    });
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
