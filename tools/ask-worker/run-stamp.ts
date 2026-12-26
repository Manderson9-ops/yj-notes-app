// 평가 결과가 어느 코드·어느 모델에서 나왔는지 적는 줄.
import { spawnSync } from "node:child_process";
import type { ClaudeRunner } from "./claude.ts";
import { codeRev } from "./worker.ts";

/** HEAD 짧은 SHA. 커밋하지 않은 변경(새 파일 포함)이 있으면 표시한다. */
export function commitStamp(root?: string): string {
  const rev = codeRev(root);
  if (!rev) return "unknown";
  const r = spawnSync("git", ["status", "--porcelain"], {
    cwd: root ?? import.meta.dirname,
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
  });
  if (r.status !== 0) return `${rev}(고친 파일 확인 못 함)`;
  return r.stdout.trim() === "" ? rev : `${rev}(고친 파일 있음)`;
}

export interface RunStamp {
  commit: string;
  startedAt: Date;
}

export const runStamp = (): RunStamp => ({ commit: commitStamp(), startedAt: new Date() });

export function runLine(s: RunStamp, repeat: number, count: string): string {
  return `실행: 커밋 ${s.commit}, 시작 ${s.startedAt.toISOString()}, 반복 ${String(repeat)}, ${count}`;
}

export function modelsLine(models: Iterable<string>): string {
  const names = [...new Set(models)].sort();
  return `답한 모델: ${names.length ? names.join(", ") : "없음"}`;
}

/** 성공한 호출이 알려 준 모델 이름을 모은다. */
export function trackModels(run: ClaudeRunner) {
  const models = new Set<string>();
  const tracked: ClaudeRunner = async (req, signal) => {
    const r = await run(req, signal);
    models.add(r.model);
    return r;
  };
  return { run: tracked, line: () => modelsLine(models) };
}
