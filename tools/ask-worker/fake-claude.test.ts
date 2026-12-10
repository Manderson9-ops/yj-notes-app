// T-G2b: 가짜 claude 를 동시에 띄워도 계획·호출 기록이 깨지지 않는다.
import { spawn } from "node:child_process";
import { mkdirSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { makeFakeClaude, removeFakeClaudes } from "./fake-claude.ts";

afterAll(removeFakeClaudes);

const ROUNDS = 60;
const PROCS = 4;

function run(bin: string, args: string[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code);
    });
    child.stdin.end();
  });
}

describe("fake claude 동시 실행", () => {
  it("같은 가짜를 동시에 여러 개 띄워도 모두 성공하고 호출 기록이 빠지지 않는다", async () => {
    const fake = makeFakeClaude();
    const bad: string[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      fake.setPlan(Array.from({ length: PROCS }, () => "ok"));
      const codes = await Promise.all(
        Array.from({ length: PROCS }, () => run(fake.bin, fake.argsPrefix)),
      );
      const calls = fake.calls().length;
      if (codes.some((c) => c !== 0) || calls !== PROCS) {
        bad.push(`#${i} codes=${codes.join(",")} calls=${calls}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("죽은 프로세스가 남긴 오래된 잠금에는 영원히 걸리지 않는다", async () => {
    const fake = makeFakeClaude();
    fake.setPlan(["ok"]);
    const lock = join(fake.home, "plan.lock");
    mkdirSync(lock);
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect(await run(fake.bin, fake.argsPrefix)).toBe(0);
    expect(fake.calls()).toEqual(["ok"]);
  });
});
