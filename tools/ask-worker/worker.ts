// 집 PC 상주 워커. 사용:
//   node tools/ask-worker/worker.ts                 (루프)
//   node tools/ask-worker/worker.ts --once          (한 건만 claim 해 처리하고 종료)
//   node tools/ask-worker/worker.ts --once --dry-run  (claim 안 함. 합성 질문 + 합성 픽스처로 파이프라인 시험)
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createClient,
  type AskClient,
  type FindClient,
  type ResearchClient,
  type ReviseClient,
} from "./client.ts";
import { REVISE_TIMEOUT_MS } from "./revise.ts";
import type { ReviseOptions } from "./revise-job.ts";
import { FIND_DIR } from "./find-store.ts";
import { buildDigest, DIGEST_FILE, writeDigest } from "./digest.ts";
import { createHistoryCache } from "./family.ts";
import { parseHistory, parseReask } from "./inject.ts";
import type { HistoryItem } from "../../shared/ask-schema.ts";
import type { FamilyLogItem } from "../../shared/family-logs.ts";
import { hostAllowed } from "../../shared/research-hosts.ts";
import {
  createClaudeRunner,
  createProbe,
  PROBE_TIMEOUT_MS,
  researchEnv,
  withExitRetry,
  type ClaudeRunner,
  type Probe,
} from "./claude.ts";
import { askHome, isInside, loadConfig, REPO_ROOT, type WorkerConfig } from "./config.ts";
import {
  createResearcher,
  loadDenylist,
  searchSystemPrompt,
  type ResearchDeps,
  type Researcher,
} from "./research.ts";
import type { FindOptions } from "./finder.ts";
import { parseAllowlist, type HttpFetch } from "./research-fetch.ts";
import {
  buildResearchSection,
  needStatusItems,
  readRecords,
  HELD_FILE,
  readHeld,
  RESEARCH_DIGEST_FILE,
  NEEDS_DIR,
  RESEARCH_DIR,
  scrubLinkRecords,
  scrubNeedResults,
  type Scrubbed,
} from "./research-store.ts";
import {
  effectiveHeld,
  MIRROR_FILE,
  readMirror,
  refreshMirror,
  scrubMirror,
} from "./research-mirror.ts";
import { pdfParagraphs } from "./research-pdf.ts";
import type { Logger } from "./logger.ts";
import { abortableSleep, handleOne, runLoop, type LoopDeps } from "./loop.ts";
import { createLogger, pruneLogs } from "./logger.ts";
import { acquireLock, EXIT_ALREADY_RUNNING, releaseIfOwn } from "./lock.ts";
import { loadEmergencyMd } from "./emergency.ts";
import { expandQuery } from "./expand.ts";
import { buildPack, readKnowledge, readKnowledgeStrict } from "./pack.ts";
import { answerFollowup, cardQuestion } from "./followup.ts";
import { answerQuestion, type PipelineDeps, type ResearchSectionQuery } from "./pipeline.ts";
import {
  ANSWER_SCHEMA_FILE,
  FOLLOWUP_REVIEW_PROMPT_FILE,
  FOLLOWUP_SCHEMA_FILE,
  FOLLOWUP_SYSTEM_PROMPT_FILE,
  FIND_JUDGE_PROMPT_FILE,
  PROBE_PROMPT_FILE,
  RESEARCH_JUDGE_PROMPT_FILE,
  RESEARCH_PICK_PROMPT_FILE,
  RESEARCH_REVIEW_PROMPT_FILE,
  RESEARCH_SEARCH_PROMPT_FILE,
  REVIEW_PROMPT_FILE,
  SYSTEM_PROMPT_FILE,
  REVISE_PROMPT_FILE,
  REVISE_REVIEW_PROMPT_FILE,
} from "./prompts.ts";

// claude CLI 의 검증기는 $schema(2020-12) 키를 모르므로 CLI 로 넘길 때만 제거한다(파일은 draft 2020-12 그대로).
export function cliSchemaJson(fileText: string): string {
  const schema = JSON.parse(fileText) as Record<string, unknown>;
  return JSON.stringify(
    Object.fromEntries(Object.entries(schema).filter(([k]) => k !== "$schema")),
  );
}

export const SYNTHETIC_QUESTION =
  "테스트아이가 점심에 밥을 잘 안 먹어요. 며칠째 반만 먹고 남겨요. 어떻게 하면 좋을까요?";

/** 작성·검토용 러너(비정상 종료 1회 재실행 — ASK_AUTH_PAUSE=1 이면 auth 는 재실행하지 않는다). */
export function makeClaudeRunner(cfg: WorkerConfig): ClaudeRunner {
  return withExitRetry(
    createClaudeRunner({
      bin: cfg.claudeBin,
      home: cfg.home,
      timeoutMs: cfg.claudeTimeoutMs,
    }),
    2000,
    cfg.authPause,
  );
}

/** 시작·해제 시험 호출(시간 상한 60s, 재실행 없음). ASK_AUTH_PAUSE=0 이면 undefined(시험 없이 바로 claim). */
export function makeProbe(cfg: WorkerConfig): Probe | undefined {
  if (!cfg.authPause) return undefined;
  return createProbe(
    createClaudeRunner({ bin: cfg.claudeBin, home: cfg.home, timeoutMs: PROBE_TIMEOUT_MS }),
    { model: cfg.expandModel, systemPromptFile: PROBE_PROMPT_FILE },
  );
}

/** 워커 시작 로그용: CLAUDE_CODE_EFFORT_LEVEL 이 있는지(값은 남기지 않는다). 자식 claude 가 그 값을 쓴다. */
export function effortEnvPresent(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.CLAUDE_CODE_EFFORT_LEVEL ?? "") !== "";
}

/** 임시 근거 폴더는 저장소와 DATA_DIR(봉인된 근거 DB) 밖이어야 한다. */
export function researchDirAllowed(dir: string, dataDir: string): boolean {
  return !isInside(dir, REPO_ROOT) && (dataDir === "" || !isInside(dir, dataDir));
}

/**
 * 저장하지 않는 자료의 옛 글을 비운다(조사 기록·확보 목록·관리자 확인 사본). ASK_RESEARCH 값·--once 와 상관없이
 * main 이 부른다. 하나가 실패해도 다음을 하고, 건수만 남긴다.
 */
export function scrubStored(cfg: Pick<WorkerConfig, "home" | "dataDir">, log: Logger): void {
  const dir = join(cfg.home, RESEARCH_DIR);
  const needsDir = join(cfg.home, NEEDS_DIR);
  let count = 0;
  let failed = 0;
  const run = (fn: () => Scrubbed): void => {
    try {
      const r = fn();
      count += r.changed;
      failed += r.failed;
    } catch {
      failed += 1;
    }
  };
  if (researchDirAllowed(dir, cfg.dataDir)) {
    run(() => scrubLinkRecords(dir));
    // 관리자 확인 사본이 근거인 found 도 있다(사본의 「다」 항목은 읽을 때 빠진다)
    if (researchDirAllowed(needsDir, cfg.dataDir))
      run(() => scrubNeedResults(dir, needsDir, readMirror(join(cfg.home, MIRROR_FILE))));
  }
  if (researchDirAllowed(cfg.home, cfg.dataDir))
    run(() => ({ changed: scrubMirror(join(cfg.home, MIRROR_FILE)), failed: 0 }));
  log("research_step", { step: "scrub", count });
  if (failed > 0) log("research_off", { code: "scrub_error", count: failed });
}

/** 조사원(ASK_RESEARCH=1 일 때만). 허용 목록이 없거나 경로가 어긋나면 undefined 와 research_off. */
export function makeResearcher(
  cfg: WorkerConfig,
  o: {
    log: Logger;
    ping: () => Promise<void>;
    fetch?: HttpFetch;
    /** 앱 안 자료 찾기(요청 집기·확보할 자료 올리기). 없으면 하지 않는다. */
    client?: ResearchClient;
    expand?: ResearchDeps["expand"];
    /** 관리자 확인 사본 파일(판정 입력의 「찾아 둔 기관 자료」 줄). */
    mirrorPath?: string | undefined;
    retryMs?: number;
    /** 시험용(가짜 claude). 없으면 cfg.claudeBin 으로 만든다. */
    runClaude?: ClaudeRunner;
    /** 동시에 찾기(T-K4)의 서버 보고. 있고 `ASK_RESEARCH_PARALLEL=1` 일 때만 켠다. */
    find?: FindClient;
    /** 고쳐 쓰기(T-K5)의 서버 호출. 동시에 찾기가 켜지고 `ASK_RESEARCH_REVISE=1` 일 때만 쓴다. */
    revise?: ReviseClient;
    /** 가족 의견(고쳐 쓰기가 안 됐다고 한 방법을 뺀다). */
    history?: () => Promise<HistoryItem[]>;
    /** 찾는 중 생존 신호 간격(시험용). */
    pingMs?: number;
    /** 시험용 지식 보기 읽기. */
    knowledge?: FindOptions["knowledge"];
    now?: () => Date;
  },
): Researcher | undefined {
  if (!cfg.research) return undefined;
  const dir = join(cfg.home, RESEARCH_DIR);
  const off = (code: string): void => {
    o.log("research_off", { code });
  };
  if (!researchDirAllowed(dir, cfg.dataDir) || isInside(cfg.researchAllowlist, REPO_ROOT)) {
    off("bad_path");
    return undefined;
  }
  // 확보 목록 폴더도 저장소·DATA_DIR 밖일 때만 쓴다
  const needsDir = join(cfg.home, NEEDS_DIR);
  const needsOk = researchDirAllowed(needsDir, cfg.dataDir);
  let listText: string;
  try {
    listText = readFileSync(cfg.researchAllowlist, "utf8");
  } catch {
    off("no_allowlist");
    return undefined;
  }
  const listed = parseAllowlist(listText);
  // 서버가 아는 허용 호스트 상수 밖의 줄은 쓰지 않는다(건수만 남기고 호스트 이름은 남기지 않는다)
  const allow = { ...listed, allow: listed.allow.filter((a) => hostAllowed(a.host)) };
  if (allow.allow.length < listed.allow.length)
    o.log("research_step", {
      step: "allow_filter",
      count: listed.allow.length - allow.allow.length,
    });
  if (allow.allow.length === 0) {
    off("empty_allowlist");
    return undefined;
  }
  if (!needsOk) off("bad_needs_path");
  const work = join(cfg.home, "work");
  mkdirSync(work, { recursive: true });
  const search = join(work, "research-search-system.md");
  writeFileSync(
    search,
    searchSystemPrompt(readFileSync(RESEARCH_SEARCH_PROMPT_FILE, "utf8"), allow),
  );
  let find: FindOptions | undefined;
  if (o.find && cfg.researchUse && cfg.researchParallel) {
    const findDir = join(cfg.home, FIND_DIR);
    const report = o.find;
    if (!researchDirAllowed(findDir, cfg.dataDir)) off("bad_find_path");
    else
      find = {
        dir: findDir,
        report: (body, signal) => report.findReport(body, signal),
        knowledge:
          o.knowledge ??
          ((domains, signal) =>
            readKnowledge(
              {
                pythonBin: cfg.pythonBin,
                dataDir: cfg.dataDir,
                cacheDir: join(cfg.home, "cache"),
              },
              domains,
              signal,
            )),
        judgePrompt: FIND_JUDGE_PROMPT_FILE,
        deferHour: cfg.researchDeferHour ?? 22,
      };
  }
  let revise: ReviseOptions | undefined;
  if (find && o.revise && cfg.researchRevise) {
    const heldPath = join(cfg.home, HELD_FILE);
    const brief: ReviseOptions["brief"] = new Map();
    find.revise = { brief, held: () => readHeld(heldPath) };
    revise = {
      client: o.revise,
      runClaude:
        o.runClaude ??
        createClaudeRunner({ bin: cfg.claudeBin, home: cfg.home, timeoutMs: REVISE_TIMEOUT_MS }),
      model: "opus",
      reviewModel: cfg.reviewModel,
      prompts: { write: REVISE_PROMPT_FILE, review: REVISE_REVIEW_PROMPT_FILE },
      heldPath,
      brief,
      knowledge:
        o.knowledge ??
        ((domains, signal) =>
          readKnowledgeStrict(
            { pythonBin: cfg.pythonBin, dataDir: cfg.dataDir, cacheDir: join(cfg.home, "cache") },
            domains,
            signal,
          )),
      ...(o.history ? { history: o.history } : {}),
    };
  }
  return createResearcher({
    ...(find ? { find } : {}),
    ...(revise ? { revise } : {}),
    ...(o.now ? { now: o.now } : {}),
    ...(o.pingMs !== undefined ? { pingMs: o.pingMs } : {}),
    dir,
    digestPath: join(cfg.home, RESEARCH_DIGEST_FILE),
    allow,
    runClaude:
      o.runClaude ??
      createClaudeRunner({
        bin: cfg.claudeBin,
        home: cfg.home,
        timeoutMs: cfg.researchTimeoutMs,
        env: researchEnv,
        killTree: true,
      }),
    model: cfg.researchModel,
    prompts: {
      judge: RESEARCH_JUDGE_PROMPT_FILE,
      search,
      pick: RESEARCH_PICK_PROMPT_FILE,
      review: RESEARCH_REVIEW_PROMPT_FILE,
    },
    fetch: o.fetch ?? ((url, init) => fetch(url, init)),
    pdf: (bytes, signal) => pdfParagraphs(bytes, { pythonBin: cfg.pythonBin, signal }),
    timeoutMs: cfg.researchTimeoutMs,
    dailyMax: cfg.researchDailyMax,
    judgeDailyMax: cfg.researchJudgeDailyMax,
    ...(needsOk ? { needsDir } : {}),
    denylist: () => loadDenylist(join(cfg.dataDir, ".guard", "denylist.txt")),
    log: o.log,
    ping: o.ping,
    useResearch: cfg.researchUse,
    ...(o.client ? { api: o.client } : {}),
    ...(o.expand ? { expand: o.expand } : {}),
    ...(o.mirrorPath ? { mirrorPath: o.mirrorPath } : {}),
    ...(o.retryMs !== undefined ? { retryMs: o.retryMs } : {}),
  });
}

export function makePipelineDeps(
  cfg: WorkerConfig,
  pack: { dataDir: string; ingestRoot?: string; cacheDir: string },
  /** 가족 의견 가져오기(없으면 가족 결과 없이 답한다). */
  getHistory?: () => Promise<HistoryItem[]>,
  /** 임시 근거 폴더(있으면 묶음에 「새로 찾은 자료(사람 확인 전)」를 붙인다). */
  researchDir?: string,
  /** 관리자 확인 자료 미러 파일(있으면 「새로 찾은 자료(관리자 확인)」를 먼저 붙인다). 평가·--dry-run 은 넘기지 않는다. */
  mirrorPath?: string,
  /** 상태 정리 표를 못 쓸 때 까닭 코드를 남긴다. */
  log?: Logger,
  /** 가족 기록(T-K8). 운영 워커만 넘긴다(평가·--dry-run 은 넘기지 않는다). */
  getFamilyLogs?: () => Promise<FamilyLogItem[]>,
): PipelineDeps {
  const tempDir =
    researchDir && researchDirAllowed(researchDir, pack.dataDir) ? researchDir : undefined;
  // 관리자 확인분 중 이 질문의 빈칸 종류와 같은 것을 먼저 고르는 데 쓴다(확보 목록의 questions 로 찾는다)
  const gapKindsOf = (questionId: number | undefined): string[] => {
    if (questionId === undefined) return [];
    try {
      return needStatusItems(join(cfg.home, NEEDS_DIR), cfg.researchUse)
        .filter((i) => i.questionId === questionId)
        .map((i) => i.gapKind);
    } catch {
      return [];
    }
  };
  const runClaude = makeClaudeRunner(cfg);
  // 질문 확장은 짧은 제한 시간의 빠른 모델 호출(실패해도 확장 없이 계속한다)
  const runExpand = createClaudeRunner({
    bin: cfg.claudeBin,
    home: cfg.home,
    timeoutMs: Math.min(cfg.claudeTimeoutMs, 25_000),
  });
  return {
    runClaude,
    ...(getHistory ? { getHistory } : {}),
    ...(tempDir || mirrorPath
      ? {
          researchSection: (q: ResearchSectionQuery) =>
            buildResearchSection(
              tempDir ? readRecords(tempDir) : [],
              {
                domains: q.domains,
                topic: q.topic,
                ...(mirrorPath ? { gapKinds: gapKindsOf(q.questionId) } : {}),
              },
              mirrorPath ? readMirror(mirrorPath) : [],
              effectiveHeld(readHeld(join(cfg.home, HELD_FILE)), mirrorPath),
            ),
        }
      : {}),
    expand: (q, signal) =>
      expandQuery(
        {
          runClaude: runExpand,
          model: cfg.expandModel,
          fallbackModel: cfg.expandModel === "haiku" ? "sonnet" : "haiku",
        },
        q,
        signal,
      ),
    emergencyMd: loadEmergencyMd(),
    today: () => process.env.YJ_TODAY ?? new Date().toISOString().slice(0, 10),
    buildPack: async (question, signal, expansion, redFlag) => {
      // 가져오기에 실패해도 가족 기록 없이 답한다
      const familyLogs = await getFamilyLogs?.().catch(() => []);
      const out = await buildPack(
        {
          pythonBin: cfg.pythonBin,
          dataDir: pack.dataDir,
          cacheDir: pack.cacheDir,
          ...(pack.ingestRoot ? { ingestRoot: pack.ingestRoot } : {}),
          ...(cfg.birthDate ? { birthDate: cfg.birthDate } : {}),
          ...(cfg.gestationWeeks ? { gestationWeeks: cfg.gestationWeeks } : {}),
        },
        question,
        signal,
        expansion,
        familyLogs,
        redFlag,
      );
      if (out.stateNote) log?.("state_unavailable", { code: out.stateNote });
      return out;
    },
    systemPromptFile: SYSTEM_PROMPT_FILE,
    reviewPromptFile: REVIEW_PROMPT_FILE,
    answerSchemaJson: cliSchemaJson(readFileSync(ANSWER_SCHEMA_FILE, "utf8")),
    targetScore: cfg.targetScore,
    minPublishScore: cfg.minPublishScore,
    reviewModel: cfg.reviewModel,
    followup: {
      systemPromptFile: FOLLOWUP_SYSTEM_PROMPT_FILE,
      reviewPromptFile: FOLLOWUP_REVIEW_PROMPT_FILE,
      schemaJson: cliSchemaJson(readFileSync(FOLLOWUP_SCHEMA_FILE, "utf8")),
      reviewModel: cfg.followupReviewModel,
    },
  };
}

/** 운영 워커의 파이프라인 배선. 가족 기록은 60초 캐시하고, 못 받으면 코드 한 줄만 남기고 없이 답한다. */
export function makeLivePipeline(
  cfg: WorkerConfig,
  o: {
    home: string;
    client: Pick<AskClient, "familyLogs">;
    log: Logger;
    getHistory: () => Promise<HistoryItem[]>;
    mirrorPath?: string | undefined;
  },
): PipelineDeps {
  const familyLogs = createHistoryCache<FamilyLogItem>(() =>
    o.client.familyLogs().catch((e: unknown) => {
      o.log("family_logs_unavailable");
      throw e;
    }),
  );
  return makePipelineDeps(
    cfg,
    { dataDir: cfg.dataDir, cacheDir: join(o.home, "cache") },
    o.getHistory,
    cfg.researchUse ? join(o.home, RESEARCH_DIR) : undefined,
    o.mirrorPath,
    o.log,
    () => familyLogs.get(),
  );
}

/** 합성 DATA_DIR 픽스처를 임시 폴더에 만든다(fixture_builder.py). */
export function makeFixture(pythonBin: string): {
  dataDir: string;
  ingestRoot: string;
  root: string;
} {
  const root = mkdtempSync(join(tmpdir(), "yj-ask-fixture-"));
  const script = fileURLToPath(new URL("./fixture_builder.py", import.meta.url));
  const r = spawnSync(pythonBin, [script, root], {
    encoding: "utf8",
    env: { ...process.env, PYTHONUTF8: "1" },
    shell: false,
  });
  if (r.status !== 0) throw new Error("픽스처 생성 실패");
  const j = JSON.parse(r.stdout) as { dataDir: string; ingestRoot: string };
  return { ...j, root };
}

function flag(args: string[], name: string): boolean {
  return args.includes(name);
}
function opt(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function dryRun(args: string[]): Promise<number> {
  const cfgFile = opt(args, "--config");
  const cfg = loadConfig({ requireToken: false, ...(cfgFile ? { file: cfgFile } : {}) });
  process.env.YJ_TODAY = "2020-03-06"; // 합성 픽스처 날짜에 맞춘다(월령 계산)
  delete process.env.YJ_STATE_FILE; // 합성 시험이 실제 상태 정리 표를 읽지 않게
  const fx = makeFixture(cfg.pythonBin);
  const cacheDir = join(fx.root, "cache");
  // 시험용 주입: --history <json>(가족 결과) / --reask <json>(다시 답변). 합성 자료만 쓴다.
  const historyPath = opt(args, "--history");
  const reaskPath = opt(args, "--reask");
  const history = historyPath ? parseHistory(readFileSync(historyPath, "utf8")) : null;
  const reask = reaskPath ? parseReask(readFileSync(reaskPath, "utf8"))("dry-run") : undefined;
  const deps = makePipelineDeps(
    cfg,
    { dataDir: fx.dataDir, ingestRoot: fx.ingestRoot, cacheDir },
    history ? () => Promise.resolve(history) : undefined,
    opt(args, "--research"), // 합성 임시 근거 폴더(없으면 읽지 않는다)
  );
  console.log("dry-run: 합성 질문 + 합성 픽스처 (네트워크·claim 없음)");
  let res;
  try {
    res = await answerQuestion(
      deps,
      { body: SYNTHETIC_QUESTION, askedBy: "테스트", redFlag: false, reask },
      {
        onStage: (s, ms) => {
          console.log(`  stage ${s}: ${ms}ms`);
        },
      },
    );
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
  console.log(
    JSON.stringify({
      level: res.level,
      reviewScore: res.reviewScore,
      rewritten: res.rewritten,
      model: res.model,
      packTokens: res.packTokens,
      timings: res.timings,
    }),
  );
  if (flag(args, "--print-answer")) console.log(JSON.stringify(res.answer, null, 2));
  return 0;
}

/** 오늘 로그에 already_running 줄이 이미 있는지(UTC 날짜 파일, 로거와 같은 기준). */
export function alreadyLoggedToday(dir: string, now: Date = new Date()): boolean {
  try {
    const f = join(dir, `worker-${now.toISOString().slice(0, 10)}.log`);
    return readFileSync(f, "utf8").includes('"event":"already_running"');
  } catch {
    return false;
  }
}

export async function main(args: string[]): Promise<number> {
  if (flag(args, "--dry-run")) return await dryRun(args);
  const cfgFile = opt(args, "--config");
  const cfg = loadConfig(cfgFile ? { file: cfgFile } : {});
  if (!cfg.dataDir) throw new Error("DATA_DIR 가 필요해요 (worker.env 또는 환경변수)");
  const home = askHome();
  const log = createLogger(join(home, "logs"), undefined, process.stdout.isTTY);
  pruneLogs(join(home, "logs"), cfg.logKeepDays);
  const rev = codeRev();
  log("effort_env", { present: effortEnvPresent(), ...(rev ? { rev } : {}) });
  const lock = acquireLock(join(home, "worker.lock"));
  if (!lock) {
    // 대기 감시자(런처)가 60초마다 다시 오므로 같은 날 첫 번째만 남긴다
    if (!alreadyLoggedToday(join(home, "logs"))) log("already_running");
    console.error("이미 실행 중인 워커가 있어요.");
    return EXIT_ALREADY_RUNNING;
  }
  const ac = new AbortController();
  const stop = () => {
    log("stop_signal");
    ac.abort();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGBREAK", stop);
  try {
    const client = createClient({ origin: cfg.origin, token: cfg.token });
    // 가족 의견은 claim 직후 받아 60초 캐시한다. 가져오기에 실패해도 가족 결과 없이 답한다.
    const history = createHistoryCache(() => client.history(60));
    // 관리자 확인 자료 미러(ASK_RESEARCH=1 일 때만). 저장소·DATA_DIR 안이면 쓰지 않는다.
    const mirrorFile = join(home, MIRROR_FILE);
    const mirrorPath =
      cfg.research && researchDirAllowed(home, cfg.dataDir) ? mirrorFile : undefined;
    if (cfg.research && !mirrorPath) log("research_off", { code: "bad_mirror_path" });
    scrubStored({ home, dataDir: cfg.dataDir }, log);
    const pipe = makeLivePipeline(cfg, {
      home,
      client,
      log,
      getHistory: () => history.get(),
      mirrorPath,
    });
    // --once 는 한 건만 처리하고 끝나므로 조사하지 않는다
    const research = flag(args, "--once")
      ? undefined
      : makeResearcher(cfg, {
          log,
          ping: () => client.ping(),
          client,
          find: client,
          revise: client,
          history: () => history.get(),
          ...(pipe.expand ? { expand: pipe.expand } : {}),
          mirrorPath,
        });
    const probe = makeProbe(cfg);
    const loopDeps: LoopDeps = {
      client,
      process: (q, hooks, signal) => answerQuestion(pipe, q, hooks, signal),
      // 턴: 짧은 답 단계와 카드 단계는 서로 다른 claim 이다(카드는 대화 맥락과 함께, onDraft 없음)
      turn: {
        reply: (c, hooks, signal) => answerFollowup(pipe, c, hooks, signal),
        card: (c, hooks, signal) => answerQuestion(pipe, cardQuestion(c), hooks, signal),
      },
      // 처리 뒤 로컬 의견 요약 파일 갱신(본문 없음: 개수·질문 번호만)
      afterProcess: async () => {
        const items = await history.get(true);
        writeDigest(join(home, DIGEST_FILE), buildDigest(items, Date.now()));
      },
      log,
      sleep: abortableSleep,
      pollMs: cfg.pollMs,
      ...(probe ? { probe } : {}),
      ...(research ? { research } : {}),
      ...(mirrorPath
        ? {
            mirror: (signal: AbortSignal) =>
              refreshMirror({
                path: mirrorPath,
                fetchApproved: (s) => client.researchApproved(s),
                log,
                signal,
              }),
          }
        : {}),
    };
    if (flag(args, "--once")) {
      // 루프와 같이 시험 호출이 성공한 뒤에만 claim 한다(로그인 만료면 질문의 시도를 쓰지 않는다)
      const p = probe ? await probe(ac.signal) : { ok: true as const };
      if (!p.ok) {
        log("probe_failed", { exitKind: p.kind });
        console.error(`시험 호출 실패(${p.kind}) — claim 하지 않았어요`);
        return 1;
      }
      const r = await handleOne(loopDeps, ac.signal);
      console.log(r.claimed ? "한 건 처리했어요" : "대기 중인 질문이 없어요");
    } else {
      await runLoop(loopDeps, ac.signal);
    }
    return 0;
  } finally {
    lock.release();
  }
}

const WHERE_RE = /^\s*at\s.*tools[\\/]ask-worker[\\/]([^\\/:()\s]+):(\d+)/m;

/** 치명 오류에서 로그에 남길 것: 종류·코드(없으면 cause 의 코드)·tools/ask-worker 안의 첫 프레임(파일명:줄). message·stack 전체는 버린다. */
export function fatalFields(e: unknown): { kind: string; code?: string; where?: string } {
  const o = typeof e === "object" && e !== null ? (e as Record<string, unknown>) : {};
  // 프레임(「at …」 줄)에서만 찾는다: 첫 줄의 message 글자는 보지 않는다
  const where = typeof o.stack === "string" ? WHERE_RE.exec(o.stack) : null;
  const cause =
    typeof o.cause === "object" && o.cause !== null ? (o.cause as Record<string, unknown>) : {};
  const code =
    typeof o.code === "string" ? o.code : typeof cause.code === "string" ? cause.code : undefined;
  return {
    kind: typeof o.name === "string" && o.name !== "" ? o.name : "unknown",
    ...(code !== undefined ? { code } : {}),
    ...(where ? { where: `${where[1] ?? ""}:${where[2] ?? ""}` } : {}),
  };
}

/** 코드 버전: 저장소 HEAD 앞 7자(겹치면 git 이 더 길게, 최대 12자). git 을 읽을 수 없으면 undefined(시작 로그에서 뺀다). */
export function codeRev(root: string = REPO_ROOT): string | undefined {
  try {
    const r = spawnSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: root,
      encoding: "utf8",
      timeout: 3000,
      windowsHide: true,
    });
    const rev = r.status === 0 ? r.stdout.trim() : "";
    return /^[0-9a-f]{7,12}$/.test(rev) ? rev : undefined;
  } catch {
    return undefined;
  }
}

/** 종료 전에 「fatal」 한 줄을 남긴다. 기록이 실패해도 던지지 않는다(종료코드 1 은 호출한 쪽이 지킨다). */
export function logFatal(e: unknown): void {
  try {
    const rev = codeRev();
    createLogger(join(askHome(), "logs"))("fatal", {
      ...fatalFields(e),
      ...(rev ? { rev } : {}),
    });
  } catch {
    // 로그 실패가 종료를 막지 않게 한다
  }
}

/** 비정상 종료 직전 정리: fatal 한 줄 + 내 pid 가 든 worker.lock 삭제(pid 재사용으로 새 워커가 already_running 이 되지 않게). 던지지 않는다. */
export function fatalCleanup(e: unknown): void {
  logFatal(e);
  try {
    releaseIfOwn(join(askHome(), "worker.lock"));
  } catch {
    // 정리 실패가 종료를 막지 않게 한다
  }
}

/** 예기치 못한 예외: 메시지는 출력하지 않고 종류·위치만(질문 글자가 섞일 수 있다). */
function dieUncaught(e: unknown): never {
  fatalCleanup(e);
  const f = fatalFields(e);
  console.error(`워커 오류: ${f.kind}${f.where ? ` (${f.where})` : ""}`);
  process.exit(1);
}

/** main 이 거부한 오류(설정 오류 등): 메시지를 콘솔에 그대로 찍는다(숨김 런처에서는 버려진다). */
function dieMain(e: unknown): never {
  fatalCleanup(e);
  console.error(e instanceof Error ? e.message : "워커 오류");
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.on("uncaughtException", dieUncaught);
  process.on("unhandledRejection", dieUncaught);
  main(process.argv.slice(2)).then((code) => process.exit(code), dieMain);
}
