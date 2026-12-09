// 워커·관리 도구는 shared/ 의 TS 를 node 로 그대로 돌린다: node 의 ESM 은 확장자를 찾아 주지 않으므로 상대 import 마다 .ts 가 있어야 한다.
import { spawnSync } from "node:child_process";
import process from "node:process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
const FILES = [
  "ask-schema",
  "research-schema",
  "research-view",
  "research-consts",
  "research-clean",
];

describe("shared/ 를 node 가 확장자 없이 못 찾는 import 가 없다", () => {
  it("ask·research 계열을 import 해도 ERR_MODULE_NOT_FOUND 없이 끝난다(종료 코드 0)", () => {
    const code = FILES.map((f) => `await import('./shared/${f}.ts');`).join(" ");
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect(run.status).toBe(0);
  });
});
