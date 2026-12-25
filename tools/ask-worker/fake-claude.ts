// 시험용 가짜 claude(createClaudeRunner 의 argsPrefix 로 node 가 돌린다). 합성 문구만 쓴다.
// 호출마다 계획 파일에서 한 단계를 꺼내 그대로 행동한다:
//   "ok"                  성공 봉투(structured_output {ok:true})
//   "stderr:<문구>"        stderr 에 문구를 쓰고 종료 코드 1
//   "is_error:<문구>"      종료 코드 0, 오류 봉투 {is_error:true, result:<문구>}
//   "exit_envelope:<문구>" 종료 코드 1, stdout 에 오류 봉투(stderr 없음)
//   "hang"                끝나지 않음(시간 초과 시험)
//   "json:<JSON>"         성공 봉투(structured_output = 그 JSON)
//   "stream:<JSON>"       stream-json 출력: {queries:[…], output:…} 를 WebSearch 도구 호출 줄과 result 줄로
//   "hang_tree"           손자 프로세스를 띄우고 둘 다 끝나지 않음(손자 pid 는 childPid() 로 읽는다)
//   "early_exit"          stdin 을 기다리지 않고 곧바로 종료 코드 1(실제 CLI 는 3초 안에 stdin 이 없으면 이렇게 끝난다)
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** exitKind 별 합성 실패 문구(실제 CLI 문구 형태를 흉내 낸 것). */
export const KIND_TEXT = {
  auth: "Invalid API key · Please run /login",
  usage_limit: "Claude AI usage limit reached|1763600000",
  overloaded: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}',
  other: "Something unexpected happened",
} as const;

export interface Seen {
  args: string[];
  stdin: string;
  env: Record<string, string>;
}

export interface FakeClaude {
  home: string;
  bin: string;
  argsPrefix: string[];
  setPlan: (steps: string[]) => void;
  /** 지금까지 실행된 단계(호출 순서). */
  calls: () => string[];
  /** 호출별 인자·표준 입력·환경변수(순서대로). */
  seen: () => Seen[];
  /** hang_tree 가 띄운 손자 pid(아직 없으면 0). */
  childPid: () => number;
}

const homes: string[] = [];

/** 이 시험 파일이 만든 가짜 claude 폴더를 지운다(afterAll). */
export function removeFakeClaudes(): void {
  for (const home of homes.splice(0)) {
    try {
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows 에서 막 종료한 프로세스가 아직 잡고 있으면 임시 폴더가 남는다(적힌 값에 비밀 없음)
    }
  }
}

export function makeFakeClaude(): FakeClaude {
  const home = mkdtempSync(join(tmpdir(), "yj-fake-claude-"));
  homes.push(home);
  const plan = join(home, "plan.json");
  const calls = join(home, "calls.json");
  const lock = join(home, "plan.lock");
  const script = join(home, "fake.mjs");
  // 호출마다 파일 하나: 동시에 뜬 프로세스가 같은 파일을 읽고 쓰면 깨진 JSON 을 읽고 죽는다
  const seen = join(home, "seen");
  mkdirSync(seen);
  const pid = join(home, "child.pid");
  writeFileSync(plan, "[]");
  writeFileSync(calls, "[]");
  writeFileSync(
    script,
    `import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// plan·calls 를 읽고 고쳐 쓰는 구간은 한 번에 한 프로세스만(mkdir 잠금). 죽은 프로세스가 남긴 잠금은 오래되면 걷는다.
const lock = ${JSON.stringify(lock)};
const nap = new Int32Array(new SharedArrayBuffer(4));
for (;;) {
  try {
    mkdirSync(lock);
    break;
  } catch (e) {
    if (e.code !== "EEXIST" && e.code !== "EPERM" && e.code !== "EACCES") throw e;
    try {
      if (Date.now() - statSync(lock).mtimeMs > 5000) rmdirSync(lock);
    } catch {}
    Atomics.wait(nap, 0, 0, 5);
  }
}
let step;
try {
  const plan = JSON.parse(readFileSync(${JSON.stringify(plan)}, "utf8"));
  step = plan.shift() ?? "ok";
  writeFileSync(${JSON.stringify(plan)}, JSON.stringify(plan));
  const calls = JSON.parse(readFileSync(${JSON.stringify(calls)}, "utf8"));
  calls.push(step);
  writeFileSync(${JSON.stringify(calls)}, JSON.stringify(calls));
} finally {
  rmdirSync(lock);
}
const i = step.indexOf(":");
const kind = i < 0 ? step : step.slice(0, i);
const text = i < 0 ? "" : step.slice(i + 1);
if (kind === "early_exit") process.exit(1);
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { input += d; });
const line = (v) => JSON.stringify(v) + "\\n";
process.stdin.on("end", () => {
  // 환경은 시험이 대조하는 열쇠만 적는다. 값은 우리가 켜는 두 개만, 나머지는 있음만 표시한다.
  const env = {};
  for (const k of ["ASK_WORKER_TOKEN", "DATA_DIR", "YJ_CHILD_BIRTH_DATE", "CHILD_BIRTH_DATE", "YJ_GESTATION_WEEKS", "CHILD_GESTATION_WEEKS", "APP_ORIGIN"])
    if (process.env[k] !== undefined) env[k] = "present";
  for (const k of ["CLAUDE_CODE_DISABLE_CLAUDE_MDS", "CLAUDE_CODE_DISABLE_AUTO_MEMORY"])
    if (process.env[k] !== undefined) env[k] = process.env[k];
  const record = { args: process.argv.slice(2), stdin: input, env };
  writeFileSync(join(${JSON.stringify(seen)}, process.hrtime.bigint() + "-" + process.pid + ".json"), JSON.stringify(record));
  if (kind === "json") {
    process.stdout.write(line({ structured_output: JSON.parse(text) }), () => process.exit(0));
  } else if (kind === "stream") {
    const s = JSON.parse(text);
    const uses = (s.queries ?? []).map((query) =>
      line({ type: "assistant", message: { content: [{ type: "tool_use", name: "WebSearch", input: { query } }] } }));
    process.stdout.write(uses.join(""), () => {
      if (s.output === undefined) setInterval(() => {}, 1000);
      else process.stdout.write(line({ type: "result", structured_output: s.output }), () => process.exit(0));
    });
  } else if (kind === "hang_tree") {
    const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    writeFileSync(${JSON.stringify(pid)}, String(c.pid));
    setInterval(() => {}, 1000);
  } else if (kind === "ok") {
    process.stdout.write(JSON.stringify({ structured_output: { ok: true }, modelUsage: { "fake-model": {} } }) + "\\n", () => process.exit(0));
  } else if (kind === "stderr") {
    process.stderr.write(text, () => process.exit(1));
  } else if (kind === "is_error") {
    process.stdout.write(JSON.stringify({ is_error: true, result: text }) + "\\n", () => process.exit(0));
  } else if (kind === "exit_envelope") {
    process.stdout.write(JSON.stringify({ is_error: true, result: text }) + "\\n", () => process.exit(1));
  } else {
    setInterval(() => {}, 1000);
  }
});
`,
  );
  return {
    home,
    bin: process.execPath,
    argsPrefix: [script],
    setPlan: (steps) => {
      writeFileSync(plan, JSON.stringify(steps));
      writeFileSync(calls, "[]");
      for (const f of readdirSync(seen)) unlinkSync(join(seen, f));
    },
    seen: () =>
      readdirSync(seen)
        .sort()
        .map((f) => JSON.parse(readFileSync(join(seen, f), "utf8")) as Seen),
    childPid: () => (existsSync(pid) ? Number(readFileSync(pid, "utf8")) : 0),
    calls: () => JSON.parse(readFileSync(calls, "utf8")) as string[],
  };
}
