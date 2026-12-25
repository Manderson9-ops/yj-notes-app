// claude CLI 호출기. 구독(로그인) 인증만 쓰도록 API 키 환경변수는 자식 프로세스에서 제거한다.
// 측정된 빠른 플래그 조합: 오버헤드 약 5초. 출력 envelope 은 JSON 한 개(structured_output / result).
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 실패 종류(T-Q4a). stderr·오류 봉투의 result 문구를 정규식으로만 분류하고 문구 자체는 어디에도 남기지 않는다.
 * CLI 문구가 바뀌어 아무 것에도 안 맞으면 other(지금과 같은 동작).
 */
export type ExitKind = "usage_limit" | "auth" | "overloaded" | "other";

// 순서가 우선순위다: auth 가 이긴다(로그인 만료면 다른 무엇도 성공할 수 없다).
const EXIT_PATTERNS: readonly (readonly [Exclude<ExitKind, "other">, RegExp])[] = [
  [
    "auth",
    /\b401\b|authentication_error|unauthori[sz]ed|not logged in|\/login\b|log ?in again|oauth token (?:has )?expired|token has expired|invalid api key/i,
  ],
  [
    "usage_limit",
    /usage limit|hit your limit|limit reached|rate_limit_error|rate limit|\b429\b|too many requests/i,
  ],
  ["overloaded", /overloaded|\b529\b|\b503\b|service unavailable/i],
];

export function classifyExit(text: string): ExitKind {
  for (const [kind, re] of EXIT_PATTERNS) if (re.test(text)) return kind;
  return "other";
}

export class ClaudeError extends Error {
  readonly code: string;
  /** claude_exit·claude_error 일 때만 채운다(그 밖의 실패는 undefined). */
  readonly exitKind: ExitKind | undefined;
  constructor(code: string, exitKind?: ExitKind) {
    super(code);
    this.name = "ClaudeError";
    this.code = code;
    this.exitKind = exitKind;
  }
}

export interface ClaudeRequest {
  /** 기본 opus. 질문 확장 같은 가벼운 호출은 haiku. */
  model?: string;
  /** 생각 깊이(--effort). 질문 확장처럼 가벼운 호출은 low. */
  effort?: "low" | "medium" | "high";
  prompt: string;
  systemPromptFile: string;
  schemaJson: string;
  /** 근거 빈칸 조사의 찾기 호출만: 도구를 WebSearch 하나로 켠다(그 밖의 호출은 도구 없음). */
  webSearch?: boolean;
  /** webSearch 일 때 모델이 검색 도구에 넘긴 검색어(시간 초과로 끝나도 그때까지 것은 불린다). */
  onQuery?: (query: string) => void;
}

export interface ClaudeResult {
  output: unknown;
  ms: number;
  model: string;
}

export type ClaudeRunner = (req: ClaudeRequest, signal?: AbortSignal) => Promise<ClaudeResult>;

export interface RunnerOptions {
  bin: string;
  home: string; // ~/.yj-ask
  timeoutMs: number;
  argsPrefix?: string[]; // 시험용(node 로 가짜 claude 스크립트를 돌릴 때)
  /** 자식 환경(기본 childEnv). */
  env?: () => NodeJS.ProcessEnv;
  /** 끝낼 때 딸린 프로세스까지 끝낸다(조사 호출). */
  killTree?: boolean;
}

/** 조사 호출 인자의 검색 횟수 상한(--max-turns). */
export const SEARCH_MAX_TURNS = 6;

const STRIP_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ASK_WORKER_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
];

export function claudeArgs(emptyMcp: string, req: ClaudeRequest): string[] {
  return [
    "-p",
    "--model",
    req.model ?? "opus",
    "--tools",
    req.webSearch ? "WebSearch" : "",
    ...(req.webSearch
      ? ["--allowedTools", "WebSearch", "--max-turns", String(SEARCH_MAX_TURNS), "--verbose"]
      : []),
    "--strict-mcp-config",
    "--mcp-config",
    emptyMcp,
    "--setting-sources",
    "",
    "--no-session-persistence",
    "--output-format",
    req.webSearch ? "stream-json" : "json",
    "--json-schema",
    req.schemaJson,
    "--system-prompt-file",
    req.systemPromptFile,
    ...(req.effort ? ["--effort", req.effort] : []),
  ];
}

/** 비정상 종료 때 stdout 이 봉투 JSON 이면 그 result 문구(분류용으로만 읽는다). */
export function envelopeResult(stdout: string): string {
  try {
    const e: unknown = JSON.parse(stdout);
    if (e && typeof e === "object") {
      const r = (e as Record<string, unknown>).result;
      if (typeof r === "string") return r;
    }
  } catch {
    // 봉투가 아니면 분류에 쓰지 않는다
  }
  return "";
}

/** stderr: 오류 봉투(is_error)의 분류에만 함께 쓴다. */
export function parseEnvelope(stdout: string, stderr = ""): { output: unknown; model: string } {
  let env: unknown;
  try {
    env = JSON.parse(stdout);
  } catch {
    throw new ClaudeError("envelope_invalid");
  }
  if (!env || typeof env !== "object") throw new ClaudeError("envelope_invalid");
  const e = env as Record<string, unknown>;
  if (e.is_error === true) {
    const result = typeof e.result === "string" ? e.result : "";
    throw new ClaudeError("claude_error", classifyExit(`${stderr}\n${result}`));
  }
  let output: unknown = e.structured_output;
  if (output === undefined || output === null) {
    if (typeof e.result !== "string") throw new ClaudeError("envelope_invalid");
    try {
      output = JSON.parse(e.result);
    } catch {
      throw new ClaudeError("output_not_json");
    }
  }
  const usage = e.modelUsage;
  const model = usage && typeof usage === "object" ? (Object.keys(usage)[0] ?? "opus") : "opus";
  return { output, model };
}

/** 자식 프로세스 환경: 구독 로그인만 쓰도록 API 키 류를 뺀다. */
export function childEnv(): NodeJS.ProcessEnv {
  // 아래 단언은 tests/ 가 이 파일을 tsconfig.server(workers-types 와 node 타입 혼재)로 컴파일할 때 필요하다.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !STRIP_ENV.includes(k)),
  ) as NodeJS.ProcessEnv;
}

const RESEARCH_STRIP_ENV = [
  "DATA_DIR",
  "YJ_CHILD_BIRTH_DATE",
  "CHILD_BIRTH_DATE",
  "YJ_GESTATION_WEEKS",
  "CHILD_GESTATION_WEEKS",
  "APP_ORIGIN",
];

/** 조사 호출 환경: 답 호출에서 뺀 것에 자료 경로·생년월일·앱 주소를 더 빼고, CLAUDE.md·auto memory 를 끈다. */
export function researchEnv(): NodeJS.ProcessEnv {
  const base = Object.entries(childEnv()).filter(([k]) => !RESEARCH_STRIP_ENV.includes(k));
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  return {
    ...Object.fromEntries(base),
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  } as NodeJS.ProcessEnv;
}

/** stream-json 한 줄에서 WebSearch 도구에 넘긴 검색어. */
export function searchQueries(line: string): string[] {
  try {
    const e = JSON.parse(line) as { message?: { content?: unknown } };
    const content = e.message?.content;
    if (!Array.isArray(content)) return [];
    return content.flatMap((c: unknown) => {
      const t = c as { type?: unknown; name?: unknown; input?: { query?: unknown } };
      return t.type === "tool_use" && t.name === "WebSearch" && typeof t.input?.query === "string"
        ? [t.input.query]
        : [];
    });
  } catch {
    return [];
  }
}

/** stream-json 출력의 result 줄(없으면 빈 문자열). 이 줄은 json 출력의 봉투와 같은 모양이다. */
export function streamResultLine(stdout: string): string {
  const lines = stdout.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i] ?? "";
    try {
      if ((JSON.parse(l) as { type?: unknown }).type === "result") return l;
    } catch {
      // JSON 이 아닌 줄은 건너뛴다
    }
  }
  return "";
}

/** 딸린 프로세스까지 끝낸다. Windows 는 taskkill /T, 그 밖은 프로세스 그룹. */
function killProcessTree(child: ChildProcessWithoutNullStreams): void {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], {
      shell: false,
      windowsHide: true,
      timeout: 15_000,
    });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // 이미 끝난 그룹
    }
  }
  child.kill();
}

/** 분류용 stderr 는 앞 16KB 만 메모리에 둔다(저장·기록하지 않는다). */
const STDERR_KEEP = 16_000;

export function createClaudeRunner(o: RunnerOptions): ClaudeRunner {
  const work = join(o.home, "work");
  const emptyMcp = join(o.home, "empty-mcp.json");
  return async (req, signal) => {
    mkdirSync(work, { recursive: true });
    writeFileSync(emptyMcp, '{"mcpServers":{}}\n');
    const env = (o.env ?? childEnv)();
    /* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
    const started = performance.now();
    return await new Promise<ClaudeResult>((resolveRun, reject) => {
      const child = spawn(o.bin, [...(o.argsPrefix ?? []), ...claudeArgs(emptyMcp, req)], {
        cwd: work,
        env,
        shell: false,
        windowsHide: true,
        detached: o.killTree === true && process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      }) as unknown as ChildProcessWithoutNullStreams;
      /* eslint-enable @typescript-eslint/no-unnecessary-type-assertion */
      const out: Buffer[] = [];
      let size = 0;
      let done = false;
      const kill = () => {
        if (o.killTree) killProcessTree(child);
        else child.kill();
      };
      let pending = "";
      const utf8 = new TextDecoder();
      const onAbort = () => {
        kill();
        finish(() => {
          reject(new ClaudeError("aborted"));
        });
      };
      function finish(fn: () => void) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        fn();
      }
      const timer = setTimeout(() => {
        kill();
        finish(() => {
          reject(new ClaudeError("timeout"));
        });
      }, o.timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) onAbort();
      child.stdout.on("data", (b: Buffer) => {
        size += b.length;
        if (size > 4_000_000) {
          kill();
          finish(() => {
            reject(new ClaudeError("output_too_large"));
          });
        } else {
          out.push(b);
          if (req.webSearch && req.onQuery) {
            pending += utf8.decode(b, { stream: true });
            const lines = pending.split("\n");
            pending = lines.pop() ?? "";
            for (const line of lines) for (const q of searchQueries(line)) req.onQuery(q);
          }
        }
      });
      // 내용은 실패 종류 분류에만 쓰고 버린다(질문·답이 섞일 수 있음)
      const err: Buffer[] = [];
      let errSize = 0;
      child.stderr.on("data", (b: Buffer) => {
        if (errSize < STDERR_KEEP) err.push(b);
        errSize += b.length;
      });
      child.on("error", () => {
        finish(() => {
          reject(new ClaudeError("spawn_failed"));
        });
      });
      child.stdin.on("error", () => undefined);
      child.on("close", (code) => {
        finish(() => {
          const raw = Buffer.concat(out).toString("utf8");
          const stdout = req.webSearch ? streamResultLine(raw) : raw;
          const errText = Buffer.concat(err).toString("utf8");
          if (code !== 0) {
            reject(
              new ClaudeError("claude_exit", classifyExit(`${errText}\n${envelopeResult(stdout)}`)),
            );
            return;
          }
          try {
            const { output, model } = parseEnvelope(stdout, errText);
            resolveRun({ output, model, ms: Math.round(performance.now() - started) });
          } catch (err) {
            reject(err instanceof Error ? err : new ClaudeError("envelope_invalid"));
          }
        });
      });
      child.stdin.end(req.prompt);
    });
  };
}

/**
 * claude 가 드물게 비정상 종료(claude_exit)하는 일이 실제 평가에서 2회 있었다(재실행하면 통과).
 * 한 번만 2초 뒤 다시 시도한다. 시간 초과·취소·다른 오류는 그대로 올린다.
 * skipAuth(ASK_AUTH_PAUSE=1): 로그인 만료(exitKind=auth)는 다시 해도 실패하므로 재실행하지 않는다.
 */
export function withExitRetry(run: ClaudeRunner, delayMs = 2000, skipAuth = false): ClaudeRunner {
  return async (req, signal) => {
    try {
      return await run(req, signal);
    } catch (e) {
      if (!(e instanceof ClaudeError) || e.message !== "claude_exit" || signal?.aborted) throw e;
      if (skipAuth && e.exitKind === "auth") throw e;
      await new Promise((r) => setTimeout(r, delayMs));
      return run(req, signal);
    }
  };
}

/** 시험 호출 결과(시작·일시정지 해제). */
export type ProbeResult = { ok: true } | { ok: false; kind: ExitKind };
export type Probe = (signal?: AbortSignal) => Promise<ProbeResult>;

/** 시작·해제 시험 호출의 시간 상한(넘기면 other). 일반 호출의 상한을 쓰면 부팅 직후 첫 claim 이 수 분 늦어진다. */
export const PROBE_TIMEOUT_MS = 60_000;
const PROBE_PROMPT = "시험 호출이에요. ok 를 true 로 한 JSON 하나만 내요.";
const PROBE_SCHEMA = JSON.stringify({
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
});

/**
 * 질문 자료 없는 고정 합성 프롬프트로 claude -p 를 한 번 부른다(claim·시도 회계 없음).
 * run 은 시간 상한 PROBE_TIMEOUT_MS 짜리 러너(재실행 없이)여야 한다. 성공 봉투면 로그인이 살아 있다고 본다.
 */
export function createProbe(
  run: ClaudeRunner,
  o: { model: string; systemPromptFile: string },
): Probe {
  return async (signal) => {
    try {
      await run(
        {
          model: o.model,
          effort: "low",
          prompt: PROBE_PROMPT,
          systemPromptFile: o.systemPromptFile,
          schemaJson: PROBE_SCHEMA,
        },
        signal,
      );
      return { ok: true };
    } catch (e) {
      return { ok: false, kind: e instanceof ClaudeError && e.exitKind ? e.exitKind : "other" };
    }
  };
}

/** `claude --version` 첫 줄(평가 결과 머리에 남겨 별칭이 가리키는 모델 변화를 가른다). 실패하면 "unknown". */
export function claudeVersion(bin: string): string {
  const r = spawnSync(bin, ["--version"], {
    encoding: "utf8",
    env: childEnv(),
    shell: false,
    windowsHide: true,
    timeout: 30_000,
  });
  const line = r.status === 0 ? (r.stdout.split(/\r?\n/)[0] ?? "").trim() : "";
  return line === "" ? "unknown" : line.slice(0, 80);
}
