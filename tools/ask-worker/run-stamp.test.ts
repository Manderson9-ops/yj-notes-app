// 평가 결과의 커밋 표시를 임시 git 저장소로 본다.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { commitStamp, modelsLine } from "./run-stamp.ts";

const dir = mkdtempSync(join(tmpdir(), "yj-run-stamp-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

// git 훅 안에서 돌 때 GIT_DIR 따위가 진짜 저장소를 가리켜 거기에 커밋하지 않게 뺀다
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

const git = (...args: string[]) =>
  spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t", ...args], {
    cwd: dir,
    windowsHide: true,
    env,
  });

describe("run-stamp", () => {
  it("저장소가 아니면 unknown, 깨끗하면 SHA, 고친 파일이 있으면 표시한다", () => {
    expect(commitStamp(dir)).toBe("unknown");
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "--no-gpg-sign", "-m", "test: 합성");
    expect(commitStamp(dir)).toMatch(/^[0-9a-f]{7,12}$/);
    writeFileSync(join(dir, "새 파일"), "x");
    expect(commitStamp(dir)).toMatch(/^[0-9a-f]{7,12}\(고친 파일 있음\)$/);
  });

  it("모델 이름은 겹치지 않게 적고 성공한 호출이 없으면 「없음」이다", () => {
    expect(modelsLine(["b", "a", "b"])).toBe("답한 모델: a, b");
    expect(modelsLine([])).toBe("답한 모델: 없음");
  });
});
