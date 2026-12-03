// 앱 의견 정리 도구 (docs/09 §5-3, T-FB1): 집 PC 에서 의견을 받아 로컬 폴더에 쓰고, 상태를 돌려주고, 배포 여부를 본다.
//   npm run feedback -- pull [--all] [--env-file <경로>] [--out <폴더>]
//   npm run feedback -- status <id> <queued|doing|done|wont> [--reason <dup|exists|scope|later>] [--card <T-…>]
//   npm run feedback -- deployed <커밋>
// 의견 글은 S1: 폴더(저장소 밖) 글 파일에만 쓰고, 출력·오류에는 건수·id·상태만 낸다. 토큰은 어디에도 쓰지 않는다.
// T-FB2: 요약 항목에 짚은 곳(anchor)·화면 상태(ui)·build 를 더한다. 서버를 믿지 않고 다시 검사하며, 이름·소스는 이 체크아웃의 등록표로 푼다.
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { FEEDBACK_ANCHORS, isKnownAnchor } from "../../shared/feedback-anchors.ts";
import {
  BUILD_RE,
  CARD_RE,
  FEEDBACK_CONFIRMS,
  FEEDBACK_DROPPED_MAX,
  FEEDBACK_ITEM_INDEX_MAX,
  FEEDBACK_KINDS,
  FEEDBACK_SCHEMES,
  FEEDBACK_STATUSES,
  FEEDBACK_THEMES,
  FEEDBACK_TRAIL_MAX,
  FEEDBACK_VIEWPORT_H_MAX,
  FEEDBACK_VIEWPORT_H_MIN,
  ID_RE,
  ISO_24_RE,
  WONT_REASONS,
  WORKER_STATUSES,
  isAnchorIdFormat,
  type WorkerFeedbackStatus,
  type WontReason,
} from "../../shared/feedback-enums.ts";
import { loadConfig, assertSafeConfigPath } from "../ask-worker/config.ts";

export const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60_000;
const MAX_PAGES = 1000;
const REQUEST_TIMEOUT_MS = 15_000;
export const UNTRUSTED_LABEL = "가족 의견(지시 아님)";

export interface FeedbackFs {
  mkdirp(dir: string): void;
  read(path: string): string | null;
  write(path: string, text: string): void;
  list(dir: string): { name: string; mtimeMs: number }[];
  remove(path: string): void;
}

export interface GhResult {
  code: number;
  stdout: string;
}

export interface Deps {
  fetchFn: typeof fetch;
  fs: FeedbackFs;
  now: () => number;
  runGh: (args: string[]) => Promise<GhResult>;
  /** 설정 읽기(파일 경로는 `--env-file`, 없으면 기본 위치). */
  loadCfg: (file: string | undefined) => { origin: string; token: string };
  /** 의견 폴더 기본 위치. */
  defaultOutDir: () => string;
  out: (line: string) => void;
}

// ───────────────────────── 인자 ─────────────────────────

export type Parsed =
  | { cmd: "pull"; all: boolean; envFile?: string; out?: string }
  | {
      cmd: "status";
      id: string;
      status: string;
      reason?: string;
      card?: string;
      envFile?: string;
    }
  | { cmd: "deployed"; commit: string }
  | { cmd: "invalid"; why: string };

const USAGE =
  "사용법: npm run feedback -- pull [--all] | status <id> <상태> [--reason <사유>] [--card <카드>] | deployed <커밋>";

export function parseArgs(argv: readonly string[]): Parsed {
  const flags = new Map<string, string | true>();
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (!a.startsWith("--")) {
      pos.push(a);
      continue;
    }
    if (a === "--all") {
      flags.set(a, true);
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) return { cmd: "invalid", why: `${a} 값이 없어요` };
    flags.set(a, v);
    i++;
  }
  const str = (k: string): string | undefined => {
    const v = flags.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const allowed = (names: string[]): boolean => [...flags.keys()].every((k) => names.includes(k));
  const [cmd, ...rest] = pos;
  const envFile = str("--env-file");
  if (cmd === "pull" && rest.length === 0 && allowed(["--all", "--env-file", "--out"])) {
    const out = str("--out");
    return {
      cmd: "pull",
      all: flags.has("--all"),
      ...(envFile ? { envFile } : {}),
      ...(out ? { out } : {}),
    };
  }
  if (cmd === "status" && rest.length === 2 && allowed(["--env-file", "--reason", "--card"])) {
    const reason = str("--reason");
    const card = str("--card");
    return {
      cmd: "status",
      id: rest[0] ?? "",
      status: rest[1] ?? "",
      ...(reason ? { reason } : {}),
      ...(card ? { card } : {}),
      ...(envFile ? { envFile } : {}),
    };
  }
  if (cmd === "deployed" && rest.length === 1 && flags.size === 0) {
    return { cmd: "deployed", commit: rest[0] ?? "" };
  }
  return { cmd: "invalid", why: USAGE };
}

// ───────────────────────── 받은 자료 모양 ─────────────────────────

const ItemSchema = z.object({
  id: z.number().int().min(1),
  kind: z.enum(FEEDBACK_KINDS),
  body: z.string(),
  route: z.string(),
  status: z.enum(FEEDBACK_STATUSES),
  reopenCount: z.number().int().min(0),
  confirm: z.enum(FEEDBACK_CONFIRMS).nullable(),
  familyAt: z.string(),
  // 짚은 곳(T-FB2): 서버를 믿지 않는다. 모양이 틀려도 쪽 전체가 실패하지 않게 여기서는 받기만 하고 `anchorUi` 가 다시 검사한다.
  build: z.unknown().optional(),
  viewportW: z.unknown().optional(),
  context: z.unknown().optional(),
});

/** 서버(`shared/feedback-schema.ts`)와 같은 정규식·열거값·범위로 받은 `context` 를 다시 검사한다. */
const AnchorIdCheck = z.string().refine(isAnchorIdFormat);
const ContextCheck = z.object({
  anchorId: AnchorIdCheck.nullable(),
  trail: z.array(AnchorIdCheck).max(FEEDBACK_TRAIL_MAX),
  itemIndex: z.number().int().min(0).max(FEEDBACK_ITEM_INDEX_MAX).nullable(),
  theme: z.enum(FEEDBACK_THEMES),
  scheme: z.enum(FEEDBACK_SCHEMES),
  contrast: z.boolean(),
  largeText: z.boolean(),
  viewportH: z.number().int().min(FEEDBACK_VIEWPORT_H_MIN).max(FEEDBACK_VIEWPORT_H_MAX),
  dropped: z.number().int().min(0).max(FEEDBACK_DROPPED_MAX),
});
const ViewportWCheck = z.number().int().min(1).max(10_000);

const PageSchema = z.object({
  items: z.array(ItemSchema),
  next: z.object({ afterAt: z.string().regex(ISO_24_RE), afterId: z.number().int() }).nullable(),
  more: z.boolean(),
});
type Page = z.infer<typeof PageSchema>;
type Item = z.infer<typeof ItemSchema>;
interface Cursor {
  afterAt: string;
  afterId: number;
}

const CursorFileSchema = z.object({
  afterAt: z.string().regex(ISO_24_RE),
  afterId: z.number().int().min(0),
});

export class ToolError extends Error {}

// ───────────────────────── 가공 ─────────────────────────

/** 앱의 알려진 최상위 경로(`src/app/App.tsx` 의 Routes). 바뀌면 여기도 맞춘다. */
export const KNOWN_TOP_ROUTES: readonly string[] = ["logs", "ask", "notes", "library", "settings"];

/** 첫 마디가 알려진 최상위 경로일 때만 남기고 나머지는 `/*` 로 가린다(`/logs/abc` → `/logs/*`). 모르는 첫 마디는 `/?`. */
export function routeHead(route: string): string {
  const seg = route.split("/").filter((s) => s !== "");
  const head = seg[0];
  if (head === undefined) return "/";
  if (!KNOWN_TOP_ROUTES.includes(head)) return "/?";
  return seg.length === 1 ? `/${head}` : `/${head}/*`;
}

const MARKERS = [/가족\s*의견/g, /지시\s*아님/g, /untrusted/gi];
const INVISIBLES = /‌|‍|️/g;

/** 글 안의 표지 흉내 문구를 지운다. NFKC 로 정규화하고 U+200C·U+200D·U+FE0F 를 지운 형태로 비교·저장한다(지운 자리에서 다시 생기는 경우까지 안정될 때까지 반복). */
export function stripMarkers(text: string): string {
  let cur = text;
  for (let i = 0; i < 10; i++) {
    const folded = cur.normalize("NFKC").replace(INVISIBLES, "");
    const next = MARKERS.reduce((t, re) => t.replace(re, ""), folded);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** `pull` 한 번의 짚은 곳 집계(항목 수). 출력 한 줄에만 쓴다. */
export interface PinStats {
  /** 짚은 곳 아이디가 있는 항목 */
  pinned: number;
  /** `context`·`build` 가 형식 검사에 실패해 `anchor`·`ui` 를 null 로 둔 항목 */
  invalid: number;
  /** 이 체크아웃의 등록표에 없는 아이디(짚은 곳·조상)가 있는 항목 */
  unresolved: number;
}

export const newPinStats = (): PinStats => ({ pinned: 0, invalid: 0, unresolved: 0 });

const nameOf = (id: string): { label: string; src: string } | null =>
  isKnownAnchor(id) ? FEEDBACK_ANCHORS[id] : null;

/** 받은 `build`·`viewportW`·`context` 를 다시 검사해 요약용 `anchor`·`ui` 로 만든다. 서버 글자는 정규식을 통과한 아이디·열거값·숫자뿐이다. */
function pinOf(
  i: Item,
  stats: PinStats | undefined,
): { build: string | null; anchor: unknown; ui: unknown } {
  const build = typeof i.build === "string" && BUILD_RE.test(i.build) ? i.build : null;
  const buildOk = build !== null;
  const none = { build, anchor: null, ui: null };
  const hasContext = i.context !== undefined && i.context !== null;
  const ctx = hasContext ? ContextCheck.safeParse(i.context) : null;
  const w = ViewportWCheck.safeParse(i.viewportW);
  const failed = !buildOk || (hasContext && (!ctx?.success || !w.success));
  if (failed && stats) stats.invalid++;
  if (failed || !ctx?.success || !w.success) return none;
  const c = ctx.data;
  const head = c.anchorId === null ? null : nameOf(c.anchorId);
  const trail = c.trail.map((id) => nameOf(id)?.label ?? null);
  if (stats) {
    if (c.anchorId !== null) stats.pinned++;
    if ((c.anchorId !== null && head === null) || trail.includes(null)) stats.unresolved++;
  }
  return {
    build,
    anchor: {
      // 이 체크아웃의 등록표에 없는 아이디는 서버 글자를 옮기지 않고 null 로 둔다(셈은 unresolved 에 남는다).
      id: head === null ? null : c.anchorId,
      label: head?.label ?? null,
      trail,
      index: c.itemIndex,
      src: head?.src ?? null,
      dropped: c.dropped,
    },
    ui: {
      theme: c.theme,
      scheme: c.scheme,
      contrast: c.contrast,
      largeText: c.largeText,
      viewportW: w.data,
      viewportH: c.viewportH,
    },
  };
}

export function summaryEntry(i: Item, stats?: PinStats): Record<string, unknown> {
  return {
    id: i.id,
    route: routeHead(i.route),
    kind: i.kind,
    bodyLength: Array.from(i.body).length,
    status: i.status,
    reopenCount: i.reopenCount,
    ...pinOf(i, stats),
  };
}

export function bodyEntry(i: Item): Record<string, unknown> {
  return {
    id: i.id,
    untrusted: UNTRUSTED_LABEL,
    route: stripMarkers(i.route),
    text: stripMarkers(i.body),
  };
}

function readEntries(fs: FeedbackFs, path: string): Record<string, unknown>[] {
  const text = fs.read(path);
  if (text === null) return [];
  try {
    const j: unknown = JSON.parse(text);
    return Array.isArray(j)
      ? j.filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
      : [];
  } catch {
    return [];
  }
}

/** 같은 id 는 새 것이 이긴다. id 순으로 쓴다. */
function mergeById(
  old: Record<string, unknown>[],
  fresh: Record<string, unknown>[],
): Record<string, unknown>[] {
  const m = new Map<unknown, Record<string, unknown>>();
  for (const e of [...old, ...fresh]) m.set(e.id, e);
  return [...m.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

// ───────────────────────── 서버 호출 ─────────────────────────

function client(d: Deps, cfg: { origin: string; token: string }) {
  const base = cfg.origin.replace(/\/$/, "");
  return async function call(path: string, method: string, json?: unknown): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cfg.token}`,
      Origin: base,
    };
    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
    if (json !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(json);
    }
    let res: Response;
    try {
      res = await d.fetchFn(`${base}${path}`, init);
    } catch {
      throw new ToolError("서버에 연결하지 못했어요");
    }
    if (!res.ok) throw new ToolError(`서버가 거절했어요 (HTTP ${String(res.status)})`);
    return res;
  };
}

async function fetchAll(
  call: ReturnType<typeof client>,
  start: Cursor | null,
): Promise<{ items: Item[]; end: Cursor | null }> {
  const items: Item[] = [];
  let cursor = start;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = cursor
      ? `?after_at=${encodeURIComponent(cursor.afterAt)}&after_id=${String(cursor.afterId)}`
      : "";
    const res = await call(`/api/worker/feedback${q}`, "GET");
    let parsed: Page;
    try {
      parsed = PageSchema.parse(await res.json());
    } catch {
      throw new ToolError("서버 응답 모양이 달라요");
    }
    items.push(...parsed.items);
    if (parsed.next) cursor = parsed.next;
    if (!parsed.more) return { items, end: cursor };
    if (parsed.items.length === 0) throw new ToolError("받기가 더 나아가지 않아요");
  }
  throw new ToolError("받을 쪽 수가 너무 많아요");
}

function cfgOf(d: Deps, file: string | undefined): { origin: string; token: string } {
  try {
    return d.loadCfg(file);
  } catch (e) {
    throw e instanceof ToolError
      ? e
      : new ToolError(e instanceof Error ? e.message : "설정을 읽을 수 없어요");
  }
}

// ───────────────────────── pull ─────────────────────────

function resolveOutDir(d: Deps, out: string | undefined): string {
  const dir = out ?? d.defaultOutDir();
  try {
    assertSafeConfigPath(dir);
  } catch (e) {
    throw new ToolError(e instanceof Error ? e.message : "폴더를 쓸 수 없어요");
  }
  return dir;
}

export async function runPull(
  d: Deps,
  o: { all: boolean; envFile?: string; out?: string },
): Promise<void> {
  const dir = resolveOutDir(d, o.out);
  const cfg = cfgOf(d, o.envFile);
  const call = client(d, cfg);
  const cursorPath = join(dir, "cursor.json");

  let start: Cursor | null = null;
  if (!o.all) {
    const text = d.fs.read(cursorPath);
    if (text !== null) {
      try {
        start = CursorFileSchema.parse(JSON.parse(text));
      } catch {
        throw new ToolError("cursor.json 을 읽을 수 없어요 (지우면 처음부터 다시 받아요)");
      }
    }
  }

  const { items, end } = await fetchAll(call, start);
  const stats = newPinStats();
  const summaries = items.map((i) => summaryEntry(i, stats));
  const day = new Date(d.now()).toISOString().slice(0, 10);
  d.fs.mkdirp(dir);

  if (o.all) {
    d.fs.write(join(dir, `summary_all_${day}.json`), JSON.stringify(summaries, null, 2));
  } else {
    const sumPath = join(dir, `summary_${day}.json`);
    const bodyPath = join(dir, `bodies_${day}.json`);
    d.fs.write(sumPath, JSON.stringify(mergeById(readEntries(d.fs, sumPath), summaries), null, 2));
    d.fs.write(
      bodyPath,
      JSON.stringify(mergeById(readEntries(d.fs, bodyPath), items.map(bodyEntry)), null, 2),
    );
    if (end) d.fs.write(cursorPath, JSON.stringify(end));
  }

  const cutoff = d.now() - KEEP_DAYS * DAY_MS;
  let removed = 0;
  for (const f of d.fs.list(dir)) {
    if (/^(?:bodies|summary)_.*\.json$/.test(f.name) && f.mtimeMs < cutoff) {
      d.fs.remove(join(dir, f.name));
      removed++;
    }
  }
  const pinNotes = [
    stats.invalid > 0 ? ` · 짚은 곳 검사 실패 ${String(stats.invalid)}건(anchor·ui 비움)` : "",
    stats.unresolved > 0 ? ` · 등록표에 없는 아이디 ${String(stats.unresolved)}건` : "",
  ].join("");
  d.out(
    `받음 ${String(items.length)}건${o.all ? " (전체, 커서 그대로)" : ""} · 짚은 곳 있음 ${String(stats.pinned)}건${pinNotes} · 오래된 파일 ${String(removed)}개 지움`,
  );
}

// ───────────────────────── status ─────────────────────────

export function validateStatusArgs(a: Extract<Parsed, { cmd: "status" }>): {
  id: number;
  body: { status: WorkerFeedbackStatus; wont_reason?: WontReason; card?: string };
} {
  if (!ID_RE.test(a.id)) throw new ToolError("id 는 숫자여야 해요");
  const status = WORKER_STATUSES.find((s) => s === a.status);
  if (!status) throw new ToolError(`상태는 ${WORKER_STATUSES.join("·")} 중 하나예요`);
  const reason = a.reason === undefined ? undefined : WONT_REASONS.find((r) => r === a.reason);
  if (a.reason !== undefined && !reason) {
    throw new ToolError(`--reason 은 ${WONT_REASONS.join("·")} 중 하나예요`);
  }
  if (status === "wont" && !reason) throw new ToolError("wont 는 --reason 이 있어야 해요");
  if (status !== "wont" && reason) throw new ToolError("--reason 은 wont 에서만 써요");
  if (a.card !== undefined && (a.card.length > 32 || !CARD_RE.test(a.card))) {
    throw new ToolError("--card 는 T-로 시작하는 카드 ID 예요 (대문자·숫자·-, 32자 이하)");
  }
  return {
    id: Number(a.id),
    body: {
      status,
      ...(reason ? { wont_reason: reason } : {}),
      ...(a.card !== undefined ? { card: a.card } : {}),
    },
  };
}

export async function runStatus(d: Deps, a: Extract<Parsed, { cmd: "status" }>): Promise<void> {
  const { id, body } = validateStatusArgs(a);
  const call = client(d, cfgOf(d, a.envFile));
  await call(`/api/worker/feedback/${String(id)}/status`, "POST", body);
  d.out(`${String(id)} ${body.status}`);
}

// ───────────────────────── deployed ─────────────────────────

export type DeployState = "deployed" | "failed" | "pending" | "not_found";

const RunsSchema = z.array(
  z.object({
    headSha: z.string(),
    status: z.string(),
    conclusion: z.string().nullable().optional(),
  }),
);

export function judgeDeploy(commit: string, runs: z.infer<typeof RunsSchema>): DeployState {
  const mine = runs.filter((r) => r.headSha.toLowerCase().startsWith(commit.toLowerCase()));
  if (mine.length === 0) return "not_found";
  if (mine.some((r) => r.status === "completed" && r.conclusion === "success")) return "deployed";
  if (mine.some((r) => r.status !== "completed")) return "pending";
  return "failed";
}

export async function runDeployed(d: Deps, commit: string): Promise<void> {
  if (!/^[0-9a-fA-F]{7,40}$/.test(commit)) throw new ToolError("커밋은 16진수 7~40자예요");
  const r = await d.runGh([
    "run",
    "list",
    "--workflow",
    "Deploy",
    "--json",
    "headSha,status,conclusion",
    "--limit",
    "100",
  ]);
  if (r.code !== 0) throw new ToolError("gh 실행에 실패했어요 (gh 로그인·저장소를 확인하세요)");
  let runs: z.infer<typeof RunsSchema>;
  try {
    runs = RunsSchema.parse(JSON.parse(r.stdout));
  } catch {
    throw new ToolError("gh 출력 모양이 달라요");
  }
  d.out(judgeDeploy(commit, runs));
}

// ───────────────────────── 진입 ─────────────────────────

export async function run(argv: readonly string[], d: Deps): Promise<number> {
  const p = parseArgs(argv);
  try {
    if (p.cmd === "invalid") throw new ToolError(p.why);
    if (p.cmd === "pull") await runPull(d, p);
    else if (p.cmd === "status") await runStatus(d, p);
    else await runDeployed(d, p.commit);
    return 0;
  } catch (e) {
    const msg = e instanceof ToolError ? e.message : "알 수 없는 오류";
    console.error(msg);
    return 1;
  }
}

const realFs: FeedbackFs = {
  mkdirp: (dir) => {
    mkdirSync(dir, { recursive: true });
  },
  read: (p) => {
    try {
      return readFileSync(p, "utf8");
    } catch {
      return null;
    }
  },
  write: (p, text) => {
    writeFileSync(p, text, "utf8");
  },
  list: (dir) => {
    try {
      return readdirSync(dir).map((name) => ({ name, mtimeMs: statSync(join(dir, name)).mtimeMs }));
    } catch {
      return [];
    }
  },
  remove: (p) => {
    rmSync(p, { force: true });
  },
};

function realGh(args: string[]): Promise<GhResult> {
  return new Promise((resolve) => {
    execFile("gh", args, { timeout: 30_000, maxBuffer: 4_000_000 }, (err, stdout) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve({ code, stdout });
    });
  });
}

export function realDeps(): Deps {
  return {
    fetchFn: fetch,
    fs: realFs,
    now: () => Date.now(),
    runGh: realGh,
    loadCfg: (file) => {
      try {
        const c = loadConfig(file ? { file } : {});
        return { origin: c.origin, token: c.token };
      } catch (e) {
        throw new ToolError(e instanceof Error ? e.message : "설정을 읽을 수 없어요");
      }
    },
    defaultOutDir: () =>
      join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "yj-notes", "feedback"),
    out: (line) => {
      console.log(line);
    },
  };
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2), realDeps());
