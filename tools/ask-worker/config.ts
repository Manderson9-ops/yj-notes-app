// 워커 설정. %USERPROFILE%\.yj-ask\worker.env (APP_ORIGIN, ASK_WORKER_TOKEN).
// 저장소 안 · Google Drive 안에 있는 설정 파일은 거부한다(비밀값이 동기화·커밋되는 사고 방지).
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

export function askHome(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.USERPROFILE ?? homedir(), ".yj-ask");
}

const DRIVE_RE =
  /(?:^|[\\/])(?:google ?drive|googledrive|내 드라이브|구글 ?드라이브|my drive)(?:[\\/]|$)/i;

function real(p: string): string {
  const abs = resolve(p);
  try {
    return existsSync(abs) ? realpathSync.native(abs) : abs;
  } catch {
    return abs;
  }
}

export function isInside(child: string, parent: string): boolean {
  const rel = relative(real(parent), real(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function assertOutsideRepo(p: string, repoRoot: string = REPO_ROOT): void {
  if (isInside(p, repoRoot))
    throw new Error("저장소 안의 경로는 쓸 수 없어요 (비밀·실제 자료 보호)");
}

export function assertSafeConfigPath(p: string, repoRoot: string = REPO_ROOT): void {
  assertOutsideRepo(p, repoRoot);
  if (DRIVE_RE.test(real(p)) || DRIVE_RE.test(resolve(p))) {
    throw new Error("Google Drive 안의 설정 파일은 쓸 수 없어요 (동기화로 토큰이 퍼져요)");
  }
}

export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq < 1) continue;
    let v = t.slice(eq + 1).trim();
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    out[t.slice(0, eq).trim()] = v;
  }
  return out;
}

export interface WorkerConfig {
  origin: string;
  token: string;
  pythonBin: string;
  claudeBin: string;
  dataDir: string;
  /** 선택: 월령 계산용 생년월일(YYYY-MM-DD). 비밀(S1)이라 worker.env 에만 둔다. */
  birthDate: string;
  /** 선택: 태어난 주수(22~42). 이정표 나이에만 쓴다. 비밀(S1)이라 worker.env 에만 둔다. */
  gestationWeeks?: number | undefined;
  pollMs: number;
  targetScore: number;
  minPublishScore: number;
  claudeTimeoutMs: number;
  /** 질문 확장에 쓰는 빠른 모델(기본 sonnet — 실측 haiku 보다 빨랐다. 안 되면 다른 쪽으로 한 번 더). */
  expandModel: string;
  /** 검토·재검토 모델(기본 opus, ASK_REVIEW_MODEL). 작성·재작성은 opus 그대로. */
  reviewModel: string;
  /** 후속 짧은 답(T-Q5)의 검토·재검토 모델(기본 sonnet, ASK_FOLLOWUP_REVIEW_MODEL). 후속 카드 갱신은 reviewModel 을 따른다. */
  followupReviewModel: string;
  /** 로그인 만료(exitKind=auth) 때 claim 을 멈추고 시험 호출로만 푼다(기본 켬, ASK_AUTH_PAUSE=0 이면 끔). */
  authPause: boolean;
  /** 워커 로그 보관 일수(기본 14, ASK_LOG_KEEP_DAYS). */
  logKeepDays: number;
  /** 근거 빈칸 조사(T-G1, docs/12 §9-1). 두 켬 값은 정확히 "1" 일 때만 참. */
  research: boolean;
  researchUse: boolean;
  /** 동시에 찾기(T-K4). 정확히 "1" 일 때만 참. */
  researchParallel?: boolean;
  /** 찾은 자료로 답 고치기(T-K5). 정확히 "1" 일 때만 참. */
  researchRevise?: boolean;
  /** 미룬 빈칸을 다시 찾기 시작하는 집 PC 현지 시각(0~23). */
  researchDeferHour?: number;
  researchDailyMax: number;
  /** 빈칸 판정 하루 상한(첫 답·후속 답 합산, ASK_RESEARCH_JUDGE_DAILY_MAX). */
  researchJudgeDailyMax: number;
  researchTimeoutMs: number;
  researchModel: string;
  researchAllowlist: string;
  home: string;
}

export interface LoadOptions {
  file?: string;
  repoRoot?: string;
  env?: NodeJS.ProcessEnv;
  requireToken?: boolean;
  readFile?: (p: string) => string;
}

const MODEL_RE = /^[a-z0-9._-]{3,40}$/i;

/** 허용 패턴에 맞으면 그 값, 아니면 기본값. */
function model(v: string | undefined, d: string): string {
  return v !== undefined && MODEL_RE.test(v) ? v : d;
}

export function isModelName(v: string): boolean {
  return MODEL_RE.test(v);
}

function num(v: string | undefined, d: number, min: number, max: number): number {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
}

/** 태어난 주수: 22~42 정수만. 그 밖은 없는 것으로 본다. */
function weeks(v: string | undefined): number | undefined {
  const t = (v ?? "").trim();
  return /^\d{2}$/.test(t) && Number(t) >= 22 && Number(t) <= 42 ? Number(t) : undefined;
}

/** 비었으면 기본 경로. */
function pathOr(v: string | undefined, d: string): string {
  const t = (v ?? "").trim();
  return t === "" ? d : t;
}

export function normalizeOrigin(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("APP_ORIGIN 형식이 올바르지 않아요");
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
    throw new Error("APP_ORIGIN 은 https 여야 해요 (로컬 시험은 http://localhost 만)");
  }
  return u.origin;
}

export function loadConfig(opts: LoadOptions = {}): WorkerConfig {
  const env = opts.env ?? process.env;
  const home = askHome(env);
  const file = opts.file ?? join(home, "worker.env");
  assertSafeConfigPath(file, opts.repoRoot ?? REPO_ROOT);
  let text = "";
  try {
    text = (opts.readFile ?? ((p) => readFileSync(p, "utf8")))(file);
  } catch {
    if (opts.requireToken !== false) throw new Error(`설정 파일을 읽을 수 없어요: ${file}`);
  }
  const f = parseEnvFile(text);
  const origin = f.APP_ORIGIN ? normalizeOrigin(f.APP_ORIGIN) : "";
  const token = f.ASK_WORKER_TOKEN ?? "";
  if (opts.requireToken !== false) {
    if (!origin) throw new Error("worker.env 에 APP_ORIGIN 이 없어요");
    if (token.length < 16) throw new Error("worker.env 의 ASK_WORKER_TOKEN 이 없거나 너무 짧아요");
  }
  return {
    origin,
    token,
    pythonBin: f.PYTHON_BIN ?? env.PYTHON_BIN ?? "python",
    claudeBin: f.CLAUDE_BIN ?? env.CLAUDE_BIN ?? "claude",
    dataDir: f.DATA_DIR ?? env.DATA_DIR ?? "",
    birthDate: /^\d{4}-\d{2}-\d{2}$/.test(f.CHILD_BIRTH_DATE ?? "")
      ? (f.CHILD_BIRTH_DATE ?? "")
      : "",
    gestationWeeks: weeks(f.CHILD_GESTATION_WEEKS),
    pollMs: num(f.ASK_POLL_MS, 10_000, 2_000, 120_000),
    targetScore: 9.5,
    minPublishScore: num(f.ASK_MIN_PUBLISH_SCORE, 8.5, 0, 10),
    claudeTimeoutMs: num(f.ASK_CLAUDE_TIMEOUT_MS, 240_000, 30_000, 900_000),
    expandModel: model(f.ASK_EXPAND_MODEL, "sonnet"),
    reviewModel: model(f.ASK_REVIEW_MODEL, "opus"),
    followupReviewModel: model(f.ASK_FOLLOWUP_REVIEW_MODEL, "sonnet"),
    authPause: (f.ASK_AUTH_PAUSE ?? "1").trim() !== "0",
    logKeepDays: num(f.ASK_LOG_KEEP_DAYS, 14, 1, 3650),
    research: (f.ASK_RESEARCH ?? "").trim() === "1",
    researchUse: (f.ASK_RESEARCH_USE ?? "").trim() === "1",
    researchParallel: (f.ASK_RESEARCH_PARALLEL ?? "").trim() === "1",
    researchRevise: (f.ASK_RESEARCH_REVISE ?? "").trim() === "1",
    researchDeferHour: Math.floor(num(f.ASK_RESEARCH_DEFER_HOUR, 22, 0, 23)),
    researchDailyMax: Math.floor(num(f.ASK_RESEARCH_DAILY_MAX, 5, 0, 20)),
    researchJudgeDailyMax: Math.floor(num(f.ASK_RESEARCH_JUDGE_DAILY_MAX, 20, 0, 100)),
    researchTimeoutMs: num(f.ASK_RESEARCH_TIMEOUT_MS, 180_000, 60_000, 300_000),
    researchModel: model(f.ASK_RESEARCH_MODEL, "opus"),
    researchAllowlist: pathOr(f.ASK_RESEARCH_ALLOWLIST, join(home, "research-allowlist.txt")),
    home,
  };
}
