// T-Q4a: 로그 보관 일수(pruneLogs 에 넘기는 값)와 시작 로그의 CLAUDE_CODE_EFFORT_LEVEL 유무.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXIT_ALREADY_RUNNING } from "./lock.ts";
import { pruneLogs } from "./logger.ts";
import {
  alreadyLoggedToday,
  codeRev,
  effortEnvPresent,
  fatalCleanup,
  fatalFields,
  logFatal,
  main,
} from "./worker.ts";

describe("로그 보관 일수", () => {
  it("보관 일수 안의 파일은 남기고 지난 파일만 지운다(14 → 30일 전 삭제, 120 → 유지)", () => {
    const now = new Date("2020-06-01T00:00:00Z");
    const make = () => {
      const dir = mkdtempSync(join(tmpdir(), "yj-logs-"));
      const old = join(dir, "worker-2020-05-02.log");
      writeFileSync(old, "{}\n");
      const t = new Date(now.getTime() - 30 * 86_400_000);
      utimesSync(old, t, t);
      writeFileSync(join(dir, "worker-2020-05-31.log"), "{}\n");
      return dir;
    };
    const d14 = make();
    expect(pruneLogs(d14, 14, now)).toBe(1);
    expect(readdirSync(d14)).toEqual(["worker-2020-05-31.log"]);
    const d120 = make();
    expect(pruneLogs(d120, 120, now)).toBe(0);
    expect(readdirSync(d120)).toHaveLength(2);
  });
});

describe("치명 오류 기록(T-WS1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fatalFields: 종류·코드·tools/ask-worker 첫 프레임(파일명:줄)만, message·전체 stack 은 없다", () => {
    const e = Object.assign(new TypeError("합성 질문 본문이 든 메시지"), { code: "ERR_SYN" });
    e.stack = [
      "TypeError: 합성 질문 본문이 든 메시지 (tools/ask-worker/fake.ts:1)",
      "    at node:internal/x (node:internal/x:1:1)",
      "    at read (C:\\Users\\syn user\\repo\\tools\\ask-worker\\loop.ts:42:9)",
      "    at main (file:///C:/repo/tools/ask-worker/worker.ts:358:9)",
    ].join("\n");
    const f = fatalFields(e);
    expect(f).toEqual({ kind: "TypeError", code: "ERR_SYN", where: "loop.ts:42" });
    expect(JSON.stringify(f)).not.toContain("합성");
  });

  it("fatalFields: Error 가 아니거나 정보가 없으면 unknown, 숫자 code 는 버린다", () => {
    expect(fatalFields("문자열")).toEqual({ kind: "unknown" });
    expect(fatalFields(null)).toEqual({ kind: "unknown" });
    expect(fatalFields({ name: "", code: 2, stack: "Error\n    at x (/other/a.ts:1:1)" })).toEqual({
      kind: "unknown",
    });
  });

  it("fatalFields: code 가 없으면 cause.code 를 쓴다(fetch 실패의 ECONNREFUSED 등)", () => {
    const e = new TypeError("fetch failed", {
      cause: Object.assign(new Error("x"), { code: "ECONNREFUSED" }),
    });
    expect(fatalFields(e)).toMatchObject({ kind: "TypeError", code: "ECONNREFUSED" });
    const own = Object.assign(new Error("x", { cause: { code: "INNER" } }), { code: "OUTER" });
    expect(fatalFields(own).code).toBe("OUTER");
  });

  it("fatalCleanup: 내 pid 가 든 worker.lock 은 지우고 남의 pid 는 둔다", () => {
    const home = mkdtempSync(join(tmpdir(), "yj-fatal-"));
    vi.stubEnv("USERPROFILE", home);
    const lock = join(home, ".yj-ask", "worker.lock");
    mkdirSync(join(home, ".yj-ask"), { recursive: true });
    writeFileSync(lock, String(process.pid));
    fatalCleanup(new Error("합성"));
    expect(existsSync(lock)).toBe(false);
    writeFileSync(lock, String(process.pid + 1));
    fatalCleanup(new Error("합성"));
    expect(readFileSync(lock, "utf8")).toBe(String(process.pid + 1));
  });

  it("codeRev: 저장소면 소문자 16진 7~12자, git 이 아닌 곳이면 undefined", () => {
    expect(codeRev()).toMatch(/^[0-9a-f]{7,12}$/);
    expect(codeRev(mkdtempSync(join(tmpdir(), "yj-norepo-")))).toBeUndefined();
  });

  it("logFatal: 오늘 로그에 fatal 한 줄(kind·where)을 남기고 message 는 남기지 않는다", () => {
    const home = mkdtempSync(join(tmpdir(), "yj-fatal-"));
    vi.stubEnv("USERPROFILE", home);
    const e = new RangeError("합성 질문 본문");
    e.stack = "RangeError: x\n    at f (/r/tools/ask-worker/pipeline.ts:7:1)";
    logFatal(e);
    const dir = join(home, ".yj-ask", "logs");
    const [file] = readdirSync(dir);
    const text = readFileSync(join(dir, file ?? ""), "utf8");
    expect(JSON.parse(text.trim())).toMatchObject({
      event: "fatal",
      kind: "RangeError",
      where: "pipeline.ts:7",
      rev: expect.stringMatching(/^[0-9a-f]{7,12}$/) as unknown,
    });
    expect(text).not.toContain("합성");
  });

  it("logFatal: 로그를 쓸 수 없어도 던지지 않는다", () => {
    const home = mkdtempSync(join(tmpdir(), "yj-fatal-"));
    const blocker = join(home, "file");
    writeFileSync(blocker, "x");
    vi.stubEnv("USERPROFILE", join(blocker, "sub")); // 파일 아래에는 폴더를 만들 수 없다
    expect(() => {
      logFatal(new Error("합성"));
    }).not.toThrow();
  });
});

// 합성 시험 값(다른 시험의 관례: config.test.ts·loop-auth.test.ts)
const TOKEN = "x".repeat(32);

describe("already_running(T-WS1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("alreadyLoggedToday: 오늘 로그에 그 줄이 있을 때만 true", () => {
    const dir = mkdtempSync(join(tmpdir(), "yj-ar-"));
    const now = new Date("2020-03-05T01:02:03Z");
    expect(alreadyLoggedToday(dir, now)).toBe(false);
    writeFileSync(join(dir, "worker-2020-03-05.log"), '{"event":"effort_env"}\n');
    expect(alreadyLoggedToday(dir, now)).toBe(false);
    writeFileSync(join(dir, "worker-2020-03-05.log"), '{"event":"already_running"}\n', {
      flag: "a",
    });
    expect(alreadyLoggedToday(dir, now)).toBe(true);
    expect(alreadyLoggedToday(dir, new Date("2020-03-06T00:00:00Z"))).toBe(false);
  });

  it("잠금을 쥔 워커가 살아 있으면 main 은 종료코드 3 으로 끝나고, 로그 줄은 하루에 한 번만", async () => {
    const home = mkdtempSync(join(tmpdir(), "yj-ar-"));
    vi.stubEnv("USERPROFILE", home);
    const ask = join(home, ".yj-ask");
    mkdirSync(ask, { recursive: true });
    writeFileSync(
      join(ask, "worker.env"),
      `APP_ORIGIN=http://localhost:9\nASK_WORKER_TOKEN=${TOKEN}\nDATA_DIR=${home}\n`,
    );
    const holder = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"], { stdio: "ignore" });
    try {
      writeFileSync(join(ask, "worker.lock"), String(holder.pid));
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await main([])).toBe(EXIT_ALREADY_RUNNING);
      expect(await main([])).toBe(EXIT_ALREADY_RUNNING);
      const [file] = readdirSync(join(ask, "logs"));
      const text = readFileSync(join(ask, "logs", file ?? ""), "utf8");
      expect(text.split('"event":"already_running"')).toHaveLength(2); // 정확히 한 줄
      expect(readFileSync(join(ask, "worker.lock"), "utf8")).toBe(String(holder.pid)); // 남의 잠금은 그대로
    } finally {
      holder.kill();
      vi.restoreAllMocks();
    }
  });
});

describe("CLAUDE_CODE_EFFORT_LEVEL 유무", () => {
  it("값이 아니라 있음/없음만", () => {
    expect(effortEnvPresent({})).toBe(false);
    expect(effortEnvPresent({ CLAUDE_CODE_EFFORT_LEVEL: "" })).toBe(false);
    expect(effortEnvPresent({ CLAUDE_CODE_EFFORT_LEVEL: "high" })).toBe(true);
  });
});
