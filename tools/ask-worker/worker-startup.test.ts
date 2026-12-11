// T-Q4a: 로그 보관 일수(pruneLogs 에 넘기는 값)와 시작 로그의 CLAUDE_CODE_EFFORT_LEVEL 유무.
import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pruneLogs } from "./logger.ts";
import { effortEnvPresent, fatalFields, logFatal } from "./worker.ts";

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

describe("CLAUDE_CODE_EFFORT_LEVEL 유무", () => {
  it("값이 아니라 있음/없음만", () => {
    expect(effortEnvPresent({})).toBe(false);
    expect(effortEnvPresent({ CLAUDE_CODE_EFFORT_LEVEL: "" })).toBe(false);
    expect(effortEnvPresent({ CLAUDE_CODE_EFFORT_LEVEL: "high" })).toBe(true);
  });
});
