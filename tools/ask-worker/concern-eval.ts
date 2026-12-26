// 켜기 전 한 번 돌리는 확인(T-K8): 질문 풀기의 concern 칸을 진짜 모델로 재고 개수만 낸다. CI 에서는 돌리지 않는다.
// 사용: node tools/ask-worker/concern-eval.ts --repeat 3
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClaudeRunner } from "./claude.ts";
import { CONCERN_CASES, type ConcernCase } from "./concern-fixtures.ts";
import { askHome, loadConfig } from "./config.ts";
import { expandQuery, type ExpandOptions } from "./expand.ts";
import { expansionText } from "./followup.ts";
import { runLine, runStamp, trackModels, type RunStamp } from "./run-stamp.ts";

export async function runEval(
  deps: ExpandOptions,
  repeat: number,
  print: (line: string) => void,
  list: readonly ConcernCase[] = CONCERN_CASES,
  stamp: RunStamp = runStamp(),
): Promise<boolean> {
  print(runLine(stamp, repeat, `문장 ${String(list.length)}`));
  const tracked = trackModels(deps.runClaude);
  let right = 0;
  let missed = 0;
  let lostMissed = 0;
  let falseAlarm = 0;
  let wrongNow = 0;
  let unread = 0;
  for (const [n, c] of list.entries()) {
    const body = c.origin === undefined ? c.turn : expansionText(c.turn, c.origin);
    let hit = 0;
    for (let i = 0; i < repeat; i++) {
      // 워커와 같은 풀기 호출(실패하면 다른 모델로 한 번 더)
      const got = (
        await expandQuery(
          { ...deps, runClaude: tracked.run },
          { body, askedBy: "테스트", redFlag: false },
        )
      ).expansion.concern;
      if (!got) unread++;
      const flagged = got !== undefined && got.kind !== "none";
      if (c.kind !== "none" && !flagged) {
        missed++;
        if (c.kind === "lost") lostMissed++;
      }
      if (c.kind === "none" && flagged) falseAlarm++;
      if (c.kind !== "none" && flagged && got.now !== c.now) wrongNow++;
      if (got?.kind === c.kind && (c.kind === "none" || got.now === c.now)) hit++;
    }
    right += hit;
    const label = c.origin === undefined ? c.turn : `${c.turn} (처음 질문: ${c.origin})`;
    const want = c.kind === "none" ? c.kind : `${c.kind}/${String(c.now)}`;
    print(`${String(n + 1)}. [${want}] ${String(hit)}/${String(repeat)} ${label}`);
  }
  const total = list.length * repeat;
  const ok = lostMissed === 0 && right * 100 >= total * 95;
  print(
    `합계: 정답 ${String(right)}/${String(total)}, 놓침 ${String(missed)}(lost ${String(lostMissed)}), 헛울림 ${String(falseAlarm)}, now 틀림 ${String(wrongNow)}, 칸 없음 ${String(unread)} → ${ok ? "통과" : "실패"}`,
  );
  print(tracked.line());
  return ok;
}

/* v8 ignore start -- 진짜 모델을 부르는 진입점 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--repeat");
  const repeat = at > 0 ? Math.max(1, Number(process.argv[at + 1]) || 1) : 1;
  const cfg = loadConfig({ requireToken: false });
  const runClaude = createClaudeRunner({
    bin: cfg.claudeBin,
    home: join(askHome(), "concern-eval"),
    timeoutMs: cfg.claudeTimeoutMs,
  });
  const ok = await runEval(
    {
      runClaude,
      model: cfg.expandModel,
      fallbackModel: cfg.expandModel === "haiku" ? "sonnet" : "haiku",
    },
    repeat,
    (line) => {
      console.log(line);
    },
  );
  process.exitCode = ok ? 0 : 1;
}
/* v8 ignore stop */
