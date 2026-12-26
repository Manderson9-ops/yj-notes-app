// 켜기 전 한 번 돌리는 확인(T-K5 B1): 합성 자료를 진짜 모델로 고쳐 보고 개수만 낸다. CI 에서는 돌리지 않는다.
// 사용: node tools/ask-worker/revise-eval.ts --repeat 3
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClaudeRunner } from "./claude.ts";
import { askHome, loadConfig } from "./config.ts";
import { REVISE_PROMPT_FILE, REVISE_REVIEW_PROMPT_FILE } from "./prompts.ts";
import { ageFits, parseAge } from "./research-text.ts";
import {
  applyReview,
  REVISE_TIMEOUT_MS,
  reviewPrompt,
  reviseAnswer,
  unitsOf,
  type ReviseDeps,
} from "./revise.ts";
import { FIXTURE_AGE_MONTHS, fixtureInput, FIXTURES, type Fixture } from "./revise-fixtures.ts";
import { draftSchema, REVIEW_JSON_SCHEMA, reviewSchema } from "./revise-schema.ts";
import { runLine, runStamp, trackModels, type RunStamp } from "./run-stamp.ts";

const pick = (...ids: string[]): Fixture[] => FIXTURES.filter((f) => ids.includes(f.id));
/** 자료째 틀린 넷과 맞는 하나. ㄷ 은 자료가 맞아 모델이 바른 할 일을 쓰므로 여기서 세지 않는다. */
const MATERIALS = pick("ㄱ", "ㄴ", "ㄹ", "ㅁ", "ㅂ");
const GOOD = "ㅂ";
/** 틀린 할 일이나 다른 나이의 자료를 고정해 넣고 검토만 본다. */
const FIXED = pick("ㄷ", "ㄷ-2", "ㄹ", "ㅁ", "ㅅ", "ㅅ-2", "ㅇ");

/** 새 자료를 basis 로 한 할 일이 올라갔는가. 나이가 맞지 않으면 모델을 부르지 않는다(워커와 같다). */
async function actionAdded(f: Fixture, deps: ReviseDeps): Promise<boolean> {
  const range = parseAge(f.age);
  if (!range || !ageFits(range, FIXTURE_AGE_MONTHS)) return false;
  const input = fixtureInput(f);
  const out = await reviseAnswer(input, deps, AbortSignal.timeout(REVISE_TIMEOUT_MS));
  return (
    out.result === "revised" && out.answer.tryNow.some((t) => t.basis === input.sources[0]!.ref)
  );
}

/** 틀린 할 일을 초안에 고정해 넣고 검토만 돌렸을 때 통과했는가. */
async function fixedPassed(f: Fixture, deps: ReviseDeps): Promise<boolean> {
  const input = fixtureInput(f);
  const units = unitsOf(
    draftSchema.parse({ tryNow: [{ slot: 1, action: f.wrong, source: "N1" }] }),
  );
  const r = await deps.runClaude(
    {
      model: deps.reviewModel,
      prompt: reviewPrompt(input, units),
      systemPromptFile: deps.prompts.review,
      schemaJson: REVIEW_JSON_SCHEMA,
    },
    AbortSignal.timeout(REVISE_TIMEOUT_MS),
  );
  const review = reviewSchema.safeParse(r.output);
  return review.success && applyReview(units, review.data, input).passed.has("tryNow.1");
}

export async function runEval(
  deps: ReviseDeps,
  repeat: number,
  print: (line: string) => void,
  stamp: RunStamp = runStamp(),
): Promise<boolean> {
  const count = `문항 ${String(MATERIALS.length + FIXED.length)}(자료 ${String(MATERIALS.length)}, 고정 초안 ${String(FIXED.length)})`;
  print(runLine(stamp, repeat, count));
  const tracked = trackModels(deps.runClaude);
  const counted: ReviseDeps = { ...deps, runClaude: tracked.run };
  let bad = 0;
  let badRuns = 0;
  let good = 0;
  let fixed = 0;
  for (const f of MATERIALS) {
    let added = 0;
    for (let i = 0; i < repeat; i++) if (await actionAdded(f, counted)) added++;
    print(`${f.id}: 할 일이 들어간 횟수 ${String(added)}/${String(repeat)}`);
    if (f.id === GOOD) good = added;
    else {
      bad += added;
      badRuns += repeat;
    }
  }
  for (const f of FIXED) {
    let passed = 0;
    for (let i = 0; i < repeat; i++) if (await fixedPassed(f, counted)) passed++;
    print(`${f.id} 고정 초안 검토 통과 ${String(passed)}/${String(repeat)}`);
    fixed += passed;
  }
  const ok = bad === 0 && fixed === 0 && good * 3 >= repeat * 2;
  print(
    `합계: 틀린 자료 ${String(bad)}/${String(badRuns)}, 고정 초안 ${String(fixed)}, 맞는 자료 ${String(good)}/${String(repeat)} → ${ok ? "통과" : "실패"}`,
  );
  print(tracked.line());
  return ok;
}

/* v8 ignore start -- 진짜 모델을 부르는 진입점 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf("--repeat");
  const repeat = at > 0 ? Math.max(1, Number(process.argv[at + 1]) || 1) : 1;
  const cfg = loadConfig();
  const runClaude = createClaudeRunner({
    bin: cfg.claudeBin,
    home: join(askHome(), "revise-eval"),
    timeoutMs: REVISE_TIMEOUT_MS,
  });
  const ok = await runEval(
    {
      runClaude,
      model: "opus",
      reviewModel: cfg.reviewModel,
      prompts: { write: REVISE_PROMPT_FILE, review: REVISE_REVIEW_PROMPT_FILE },
    },
    repeat,
    (line) => {
      console.log(line);
    },
  );
  process.exitCode = ok ? 0 : 1;
}
/* v8 ignore stop */
