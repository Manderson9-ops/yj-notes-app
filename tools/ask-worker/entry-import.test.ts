// C1: 워커 진입 파일과 관리 도구가 실제 node(타입 제거 방식)로 import 단계를 넘는지 본다. 서버·claude 에 나가지 않는 호출만 쓴다.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WORKER = join(ROOT, "tools", "ask-worker", "worker.ts");
const ADMIN = join(ROOT, "tools", "admin", "research-admin.ts");

// 자식 프로세스의 집은 임시 폴더다: 진입 파일은 종료 전에 홈의 .yj-ask\logs 에 fatal 줄을 쓰므로 진짜 집을 쓰면 실제 워커 로그를 더럽힌다.
function node(args: string[], home = mkdtempSync(join(tmpdir(), "yj-entry-home-"))) {
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, USERPROFILE: home, HOME: home },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("진입 파일이 실제 node 로 import 단계를 넘는다", () => {
  it("worker.ts: 모듈로 불러오면 부작용 없이 끝난다", () => {
    const r = node([
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(pathToFileURL(WORKER).href)})`,
    ]);
    expect(r.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(r.status).toBe(0);
  });

  it("worker.ts: 진입 파일로 돌리면 설정 파일을 못 읽는다고 곧바로 끝난다(서버·claude 에 나가지 않는다)", () => {
    const missing = join(tmpdir(), "yj-entry-import-없는-설정", "worker.env");
    const home = mkdtempSync(join(tmpdir(), "yj-entry-home-"));
    const r = node([WORKER, "--config", missing], home);
    expect(r.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(r.stderr).toContain("설정 파일을 읽을 수 없어요");
    expect(r.status).toBe(1);
    // fatal 줄은 자식에게 준 임시 집에만 남는다(진짜 집이 아니다)
    const logs = join(home, ".yj-ask", "logs");
    const text = readFileSync(join(logs, readdirSync(logs)[0] ?? ""), "utf8");
    expect(text).toContain('"event":"fatal"');
  });

  it("research-admin.ts: 운영 명령을 출력만 하고 끝난다 / 잘못된 인자는 1로 끝난다", () => {
    const ok = node([ADMIN, "on"]);
    expect(ok.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain("npx wrangler d1 execute DB --remote");
    const bad = node([ADMIN, "devices", "set", "zz"]);
    expect(bad.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(bad.status).toBe(1);
  });
});

describe("tools 안 실행 파일의 상대 import 에는 확장자가 있다", () => {
  const RELATIVE = /\b(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]*)"/g;
  for (const dir of ["ask-worker", "admin"]) {
    it(`tools/${dir}`, () => {
      const base = join(ROOT, "tools", dir);
      const bad = readdirSync(base)
        .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))
        .flatMap((n) =>
          [...readFileSync(join(base, n), "utf8").matchAll(RELATIVE)]
            .map((m) => m[1] ?? "")
            .filter((spec) => !/\.(?:ts|json)$/.test(spec))
            .map((spec) => `${n}: ${spec}`),
        );
      expect(bad).toEqual([]);
    });
  }
});
