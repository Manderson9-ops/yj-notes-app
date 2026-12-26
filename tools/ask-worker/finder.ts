// 동시에 찾기의 찾기 줄(T-K4, docs/11 §3-10, docs/12 §9-3). 줄은 하나이고 답 쓰기와 동시에 돈다.
// 로그에는 걸음과 코드만 남긴다(질문 글·요지·주제 문구·주소 없음).
import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  domainSchema,
  FIND_PLACES_MAX,
  FIND_SOURCES_MAX,
  FIND_USABLE_MAX,
  GAP_KINDS,
  RESEARCH_QUOTES_MAX,
  RESEARCH_URL_MAX,
  type ApprovedItem,
  type FindReport,
  type FindSource,
  type FindStatus,
  type GapKind,
} from "../../shared/research-schema.ts";
import { ClaudeError, type ClaudeRunner, type ExitKind } from "./claude.ts";
import {
  adaptRow,
  countRows,
  decide,
  foundRows,
  gistOf,
  judgeLines,
  route,
  sameTopicDone,
  searchTopic,
  wantsFind,
  type FoundRow,
  type KnowledgeRow,
  type PlannedAsk,
} from "./find-plan.ts";
import {
  findKeyOf,
  FIND_KEEP_DAYS,
  brokenFinds,
  listFinds,
  pruneFinds,
  readFind,
  takeJudge,
  writeFind,
  type FindJob,
} from "./find-store.ts";
import type { Logger } from "./logger.ts";
import { effectiveHeld, readMirror } from "./research-mirror.ts";
import {
  localDay,
  needKey,
  readRecords,
  REPEAT_DAYS,
  researchDomain,
  startedToday,
  writeRecord,
  type NeedResult,
  type ResearchRecord,
  type ResearchSource,
  type HeldCodes,
} from "./research-store.ts";
import { cleanWeb } from "./research-text.ts";
import { reviseMaterials, sourceFitsAge } from "./revise-material.ts";

export const FIND_MAX_TRIES = 3;
export const FIND_REVISIT_MAX = 2;

/** 서버가 돌려주는 것. */
export interface FindResponse {
  enabled: boolean;
  status?: string | undefined;
}

/** 켤 때만 넘기는 값(`ASK_RESEARCH_PARALLEL=1`). */
export interface FindOptions {
  dir: string;
  report: (body: FindReport, signal?: AbortSignal) => Promise<FindResponse>;
  /** 지식 보기 줄(`context.py --knowledge`). 실패하면 빈 배열로 본다. */
  knowledge: (domains: readonly string[], signal: AbortSignal) => Promise<readonly unknown[]>;
  judgePrompt: string;
  deferHour: number;
  /** 찾은 자료로 답 고치기(`ASK_RESEARCH_REVISE=1`, T-K5). 있으면 보고에 `revise` 를 붙이고 나이가 맞는 출처만 센다. */
  revise?:
    | {
        /** healthychildren.org 글: 메모리에만 둔다. */
        brief: Map<string, ResearchSource[]>;
        held: () => HeldCodes;
      }
    | undefined;
}

export interface FindSearchJob {
  domain: string;
  topic: string;
  kind: GapKind;
  kinds: GapKind[];
  revisit: { url: string; title: string }[];
  exclude: string[];
  findKey: string;
}

export interface FinderHost {
  options: FindOptions;
  recordsDir: string;
  runClaude: ClaudeRunner;
  model: string;
  judgeTimeoutMs: number;
  judgeDailyMax: number;
  dailyMax: number;
  pingMs: number;
  mirrorPath?: string | undefined;
  denylist: () => string[] | null;
  log: Logger;
  now: () => Date;
  run: (
    job: FindSearchJob,
    signal: AbortSignal,
  ) => Promise<{ record: ResearchRecord; exitKind?: ExitKind | undefined }>;
  paused: () => boolean;
  /** 로그인 만료·사용량 한도·과부하가 찾기 쪽에서 났다. */
  stop: (kind: ExitKind) => void;
  /** 찾기 쪽 로그인 만료가 풀리기 전에는 새 건을 시작하지 않는다. */
  blocked: () => boolean;
  /** 질문이 지워졌거나 잠겼다: 이 건의 조사 기록과 확보 목록에 남은 글을 버린다. */
  forget: (job: FindJob) => void;
  note: (
    job: { domain: string; topic: string; questionId: number },
    kind: GapKind,
    search: boolean,
  ) => string | null;
  result: (key: string | null, last: NeedResult | null, from?: readonly string[]) => void;
}

const JUDGE_SCHEMA = JSON.stringify({
  type: "object",
  additionalProperties: false,
  required: ["asks", "topic"],
  properties: {
    asks: {
      type: "array",
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "direct"],
        properties: {
          kind: { type: "string", enum: [...GAP_KINDS] },
          direct: { type: "array", maxItems: 40, items: { type: "string" } },
        },
      },
    },
    topic: { type: "string", maxLength: 40 },
  },
});
const judgeOut = z.object({
  asks: z.array(z.object({ kind: z.enum(GAP_KINDS), direct: z.array(z.string()) })),
  topic: z.string(),
});

const stops = (k: ExitKind | undefined): k is ExitKind =>
  k === "auth" || k === "usage_limit" || k === "overloaded";

/** closed.gone = 서버에 그 질문이 없거나 잠겼다(404·409). disabled = 두 설정 가운데 하나가 꺼졌다. */
type Sent =
  | { kind: "ok"; status?: string | undefined }
  | { kind: "closed"; gone: boolean }
  | { kind: "disabled" }
  | { kind: "retry"; network: boolean };

export interface Finder {
  plan: (p: PlannedAsk) => void;
  answered: (o: { questionId: number; turnId: number; general: boolean }) => void;
  /** 지금 도는 일을 끊고 줄에 선 건을 미룬다(그날 쉼은 호출한 쪽이 먼저 정한다). */
  halt: () => void;
  resume: (signal?: AbortSignal) => void;
  close: () => Promise<void>;
  busy: () => boolean;
  /** 지금 도는 일이 끝날 때까지(시험·종료). */
  settled: () => Promise<void>;
  /** `runOne` 이 도는 동안은 줄을 시작하지 않는다. */
  hold: () => void;
  release: () => void;
  /** 가족 요청이 없을 때: 밀린 보고 하나, 없으면 미룬 건 하나. */
  idle: (signal: AbortSignal) => Promise<void>;
  /** 막힘(로그인 만료)이 풀렸다: 줄을 다시 본다. */
  wake: () => void;
}

/** await 뒤에 다시 볼 때 쓴다(타입이 앞의 검사 결과를 들고 있지 않게). */
const isCut = (signal: AbortSignal): boolean => signal.aborted;

export function createFinder(host: FinderHost): Finder {
  const { options, log, now } = host;
  const dir = options.dir;
  let closed = false;
  let held = false;
  let live: { job: FindJob; ctrl: AbortController } | null = null;
  let running: Promise<void> | null = null;
  let boot: Promise<void> = Promise.resolve();
  let sweptDay = "";
  /** 파일을 못 써 같은 상태로 남은 건(되풀이를 막는다). */
  const stuck = new Set<string>();
  const gists = new Map<string, string>();
  const note = (code: string): void => {
    log("research_step", { step: "find", code });
  };

  const save = (job: FindJob): boolean => {
    const ok = writeFind(dir, job, now());
    if (!ok) {
      stuck.add(findKeyOf(job));
      log("research_off", { code: "find_store" });
    }
    return ok;
  };

  const body = (
    job: FindJob,
    status: FindReport["status"],
    code: string,
    sources: FindSource[] = [],
  ): FindReport => ({
    questionId: job.questionId,
    turnId: job.turnId,
    status,
    code,
    domain: job.domain,
    missing: job.missing.slice(0, 6),
    // 「찾아본 곳」은 허용 목록이 아니라 실제로 연 글의 호스트다. 연 곳이 없으면 비워 그 문구를 그리지 않는다
    places:
      status === "none"
        ? [...new Set(sources.map((s) => new URL(s.url).hostname.replace(/^www\./, "")))].slice(
            0,
            FIND_PLACES_MAX,
          )
        : [],
    sources,
  });

  /** 마지막 보고가 연결 오류였는가: 정리는 여기서 멈춘다. */
  let offline = false;
  const cutOff = (): boolean => offline;

  const send = async (report: FindReport): Promise<Sent> => {
    try {
      const r = await options.report(report);
      offline = false;
      return r.enabled ? { kind: "ok", status: r.status } : { kind: "disabled" };
    } catch (e) {
      // 다시 보내도 받지 않을 보고(404·409·422)만 닫는다
      const status = (e as { status?: unknown }).status;
      if (status === 404 || status === 409) return { kind: "closed", gone: true };
      if (status === 422) return { kind: "closed", gone: false };
      offline = typeof status !== "number";
      return { kind: "retry", network: offline };
    }
  };

  const close = (job: FindJob, gone = false): void => {
    if (gone) host.forget(job); // 주제 문구를 비우기 전에(확보 목록의 열쇠)
    Object.assign(job, { state: "closed", topic: "", outcome: null });
    save(job);
    options.revise?.brief.delete(findKeyOf(job));
    gists.delete(findKeyOf(job));
    note("closed");
  };

  /** `reporting` 건 하나를 보낸다. */
  const flush = async (job: FindJob): Promise<Sent | null> => {
    if (!job.outcome) return null;
    const r = await send(job.outcome);
    if (r.kind === "closed") close(job, r.gone);
    else if (r.kind === "ok") {
      job.state = "done";
      save(job);
      note(job.outcome.status);
    } else note("report_retry"); // 꺼져 있어도 결과는 버리지 않는다
    return r;
  };

  const report = async (
    job: FindJob,
    status: FindStatus,
    code: string,
    sources: FindSource[] = [],
  ): Promise<void> => {
    const revise = status === "found" ? reviseMark(job, sources) : undefined;
    // 고쳐 쓸 일이 없으면 메모리의 글을 바로 지운다
    if (revise !== "yes" && (status === "found" || status === "none" || status === "failed"))
      options.revise?.brief.delete(findKeyOf(job));
    job.outcome = { ...body(job, status, code, sources), ...(revise ? { revise } : {}) };
    job.state = "reporting";
    job.reportingAt = now().toISOString();
    save(job);
    await flush(job);
  };

  /** 화면 상태를 바꾸지 않고 질문이 열려 있는지만 묻는다. 닫혔으면 주제 문구를 지우고 true. */
  const goneNow = async (job: FindJob): Promise<boolean> => {
    const r = await send(body(job, "check", "ok"));
    if (r.kind !== "closed" || !r.gone) return false;
    close(job, true);
    return true;
  };

  const tellDeferred = async (job: FindJob): Promise<void> => {
    // 판정 전에 미룬 건은 적지 않고 묻기만 한다: 판정이 covered 로 끝나면 화면의 약속을 거둘 길이 없다
    if (job.gapKinds.length === 0) {
      await goneNow(job);
      return;
    }
    const r = await send(body(job, "deferred", job.reason ?? "deferred"));
    if (r.kind === "closed") close(job, r.gone);
  };

  /** 확보 목록에 이 건의 빈칸을 종류마다 한 번만 적고 열쇠를 돌려준다. */
  const noteGaps = (job: FindJob, kinds: readonly GapKind[], searching: boolean) =>
    kinds.map((kind) => {
      if (job.noted.includes(kind)) {
        const had = needKey(job.domain, job.topic, kind);
        if (searching) host.result(had, null); // 횟수는 두고, 앞서 적은 skipped 만 지운다
        return [kind, had] as const;
      }
      const need = { domain: job.domain, topic: job.topic, questionId: job.questionId };
      const key = host.note(need, kind, searching);
      if (key) job.noted.push(kind);
      return [kind, key] as const;
    });

  /** 파일을 쓰고 다시 읽어 확인한 뒤에만 「적어 두었다」고 알린다. */
  const defer = async (job: FindJob, reason: string): Promise<void> => {
    Object.assign(job, { state: "deferred", reason, deferredDay: localDay(now()) });
    const ok = save(job) && readFind(dir, findKeyOf(job))?.state === "deferred";
    if (!ok) {
      await report(job, "failed", "store");
      return;
    }
    note("deferred");
    await tellDeferred(job);
  };

  const aborted = async (job: FindJob, signal: AbortSignal): Promise<void> => {
    if (signal.reason === "closed") close(job, true);
    else if (signal.reason === "halt") await defer(job, "usage");
    else {
      job.state = "queued";
      save(job);
    }
  };

  const usableOf = (s: ResearchSource | FoundRow, gapKind: GapKind, n: number): FindSource => {
    const summary =
      "summaryReview" in s ? (s.summaryReview === "pass" ? s.summary : null) : s.summary;
    return {
      kind: "usable",
      url: s.url,
      title: cleanWeb(s.title, 400) || `안내문 ${String(n + 1)}`,
      org: cleanWeb(s.org, 200) || new URL(s.url).hostname,
      gapKind,
      quotes:
        s.useClass === "다"
          ? []
          : s.quotes.slice(0, RESEARCH_QUOTES_MAX).map((x) => x.slice(0, 1000)),
      summary: s.useClass === "나" || s.useClass === "다" ? null : (summary?.slice(0, 300) ?? null),
      ...(s.useClass ? { useClass: s.useClass } : {}),
      fetchedAt: s.fetchedAt.slice(0, 40),
    };
  };

  /** 열어 본 글의 링크(글 내용 없음). */
  const seenOf = (record: ResearchRecord, gapKind: GapKind): FindSource[] => {
    const urls = new Set<string>();
    return [...record.sources, ...(record.opened ?? [])]
      .filter((s) => {
        if (s.url.length > RESEARCH_URL_MAX || urls.has(s.url)) return false;
        urls.add(s.url);
        return true;
      })
      .slice(0, FIND_SOURCES_MAX)
      .map((s, i) => ({
        kind: "seen" as const,
        url: s.url,
        title: cleanWeb(s.title, 400) || `안내문 ${String(i + 1)}`,
        org: cleanWeb(s.org, 200) || new URL(s.url).hostname,
        gapKind,
        quotes: [],
        summary: null,
        fetchedAt: record.createdAt.slice(0, 40),
      }));
  };

  const found = (job: FindJob, sources: FindSource[]): Promise<void> =>
    report(job, "found", job.deferredDay === null ? "ok" : "later", sources);

  /** 고쳐 쓸 출처가 있는가(T-K5). */
  const reviseMark = (job: FindJob, sources: readonly FindSource[]): "yes" | "no" | undefined => {
    const on = options.revise;
    if (!on) return undefined;
    const usable = reviseMaterials({
      records: readRecords(host.recordsDir),
      job,
      urls: new Set(sources.map((s) => s.url)),
      brief: on.brief,
      held: effectiveHeld(on.held(), host.mirrorPath),
    });
    return usable.length > 0 ? "yes" : "no";
  };

  /** 켜져 있으면 찾아 둔 출처는 나이가 맞고 보류되지 않은 것만 센다. */
  const counted = (records: ResearchRecord[], job: FindJob): ResearchRecord[] => {
    const on = options.revise;
    if (!on) return records;
    const held = effectiveHeld(on.held(), host.mirrorPath);
    return records.map((r) => ({
      ...r,
      sources: r.sources.filter((s) => sourceFitsAge(s, job.ageMonths) && !held.has(s.url)),
    }));
  };

  const recent = (job: FindJob, record: ResearchRecord, kinds: GapKind[]): Promise<void> => {
    noteGaps(job, kinds, false);
    // 사람이 숨긴 기록은 30일 규칙에는 세되 링크를 보이지 않는다
    const seen = record.hidden ? [] : seenOf(record, job.missing[0] ?? GAP_KINDS[0]);
    return report(job, "none", "recent", seen);
  };

  /** 같은 영역에서 30일 안에 받은 주소(새것부터). */
  const receivedUrls = (domain: string): { url: string; title: string }[] => {
    const since = now().getTime() - REPEAT_DAYS * 86_400_000;
    const urls = new Map<string, string>();
    for (const r of readRecords(host.recordsDir)
      .filter((r) => !r.hidden && r.domain === domain && Date.parse(r.createdAt) >= since)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
      for (const s of [...r.sources, ...(r.opened ?? [])])
        if (!urls.has(s.url)) urls.set(s.url, s.title);
    return [...urls].map(([url, title]) => ({ url, title }));
  };

  const search = async (job: FindJob, kinds: GapKind[], ctrl: AbortController): Promise<void> => {
    job.gapKinds = kinds;
    job.general = false; // 여기부터는 이 빈칸을 잇는다(다시 켜도 지름길로 바꾸지 않는다)
    const full = startedToday(readRecords(host.recordsDir), now()) >= host.dailyMax;
    if (host.paused() || full) {
      noteGaps(job, kinds, false);
      return defer(job, host.paused() ? "usage" : "daily_max");
    }
    job.state = "searching";
    if (!save(job)) return;
    const started = await send(body(job, "searching", "ok"));
    if (started.kind === "closed" || started.kind === "disabled") {
      close(job, started.kind === "closed" && started.gone);
      return;
    }
    if (started.kind === "ok" && started.status !== undefined && started.status !== "searching") {
      job.state = "done";
      save(job);
      return;
    }
    if (ctrl.signal.aborted) return aborted(job, ctrl.signal);
    const keys = noteGaps(job, kinds, true);
    save(job);
    const received = receivedUrls(job.domain);
    // 가는 중인 신호는 다음 보고(끝 상태·deferred)보다 먼저 끝낸다: 순서가 뒤바뀌면 「찾는 중」이 남는다
    let beating = Promise.resolve();
    const beat = setInterval(() => {
      beating = beating.then(async () => {
        const r = await send(body(job, "searching", "ok"));
        if (r.kind === "closed") ctrl.abort("closed");
      });
    }, host.pingMs);
    let out: Awaited<ReturnType<FinderHost["run"]>>;
    try {
      out = await host.run(
        {
          domain: job.domain,
          topic: job.topic,
          kind: kinds[0] ?? GAP_KINDS[0],
          kinds,
          revisit: received.slice(0, FIND_REVISIT_MAX),
          exclude: received.map((r) => r.url),
          findKey: findKeyOf(job),
        },
        ctrl.signal,
      );
    } finally {
      clearInterval(beat);
      await beating;
    }
    const { record, exitKind } = out;
    job.recordIds.push(record.id);
    const usable = record.sources.filter(
      (s) => (s.quotes.length > 0 || s.useClass === "다") && s.url.length <= RESEARCH_URL_MAX,
    );
    // 확보 목록: 그 종류에 인용이 있는 출처가 있을 때만 found, 링크뿐이면 empty
    for (const [kind, key] of keys) {
      const quoted = record.sources.some(
        (s) => (s.gap ?? kinds[0]) === kind && s.quotes.length > 0,
      );
      const last = record.result === "running" ? "error" : record.result;
      const from = record.sources
        .filter((s) => (s.gap ?? kinds[0]) === kind && s.quotes.length > 0)
        .map((s) => s.url);
      host.result(
        key,
        quoted ? "found" : last === "found" ? "empty" : last,
        quoted ? from : undefined,
      );
    }
    if (isCut(ctrl.signal)) return aborted(job, ctrl.signal);
    const stopped = stops(exitKind);
    if (stopped) host.stop(exitKind);
    // 한도 전에 받은 자료가 있으면 미루지 않고 알린다
    if (stopped && usable.length === 0) return defer(job, exitKind === "auth" ? "auth" : "usage");
    if (usable.length > 0)
      return found(
        job,
        usable
          .slice(0, FIND_USABLE_MAX)
          .map((s, i) =>
            usableOf(s, (s.gap as GapKind | undefined) ?? kinds[0] ?? GAP_KINDS[0], i),
          ),
      );
    if (record.result === "empty")
      return report(job, "none", "ok", seenOf(record, kinds[0] ?? GAP_KINDS[0]));
    return report(job, "failed", record.result === "timeout" ? "timeout" : "error");
  };

  /** 지름길(첫 답의 「일반 권고」)과 판정 뒤 covered 가 겹칠 때: 30일 규칙을 본 뒤 찾는다. */
  const shortcut = async (job: FindJob, ctrl: AbortController): Promise<void> => {
    if (job.domain === "other" && job.topic === "") {
      job.state = "covered";
      save(job);
      return;
    }
    const kinds: GapKind[] = [GAP_KINDS[0]];
    job.gapKinds = kinds;
    const done = sameTopicDone(
      readRecords(host.recordsDir),
      { domain: job.domain, topic: job.topic, kinds },
      now(),
    );
    return done ? recent(job, done, kinds) : search(job, kinds, ctrl);
  };

  const judge = async (job: FindJob, ctrl: AbortController): Promise<void> => {
    let raw: readonly unknown[] = [];
    try {
      raw = await options.knowledge([job.domain], ctrl.signal);
    } catch {
      raw = []; // 0줄이면 더 찾게 될 뿐이다
    }
    if (ctrl.signal.aborted) return aborted(job, ctrl.signal);
    const all = raw.flatMap((r) => adaptRow(r) ?? []);
    const rows: Partial<Record<GapKind, KnowledgeRow[]>> = {};
    for (const a of job.asks) {
      rows[a] = countRows(all, a, job.domain, job.ageMonths, job.milestoneRefs);
      job.rows[a] = rows[a].length;
    }
    const records = readRecords(host.recordsDir);
    let mirror: readonly ApprovedItem[] = [];
    if (host.mirrorPath) mirror = readMirror(host.mirrorPath);
    // 고쳐 쓰기가 켜져 있으면 확인 사본도 조사 기록에서 나이가 맞다고 확인된 주소만 센다
    if (options.revise) {
      const fitting = new Set(
        records
          .flatMap((r) => r.sources)
          .filter((s) => sourceFitsAge(s, job.ageMonths))
          .map((s) => s.url),
      );
      mirror = mirror.filter((m) => fitting.has(m.url));
    }
    const foundList = foundRows(
      counted(records, job),
      mirror,
      { domain: job.domain, topic: job.topic, asks: job.asks },
      now(),
    );
    const base = { domain: job.domain, asks: job.asks, rows, found: foundList };
    if (route({ ...base, topic: job.topic }) === "search") {
      job.missing = [...job.asks];
      return search(job, [...job.asks], ctrl);
    }
    job.state = "judging";
    if (!save(job)) return;
    // 줄에서 기다리거나 미룬 사이에 지워졌거나 잠긴 질문의 문구는 판정에 넣지 않는다
    if (await goneNow(job)) return;
    if (isCut(ctrl.signal)) return aborted(job, ctrl.signal);
    const { lines, ids } = judgeLines(rows, foundList);
    const gist = gists.get(findKeyOf(job)) ?? "";
    let verdict: z.infer<typeof judgeOut> | null = null;
    if (takeJudge(dir, host.judgeDailyMax, now())) {
      const prompt = [
        `주제 영역: ${job.domain}`,
        job.topic !== "" ? `주제: ${job.topic}` : `질문 요지: ${gist}`,
        "묻는 것:",
        ...job.asks.map((a) => `- ${a}`),
        "자료 줄:",
        ...(lines.length > 0 ? lines : ["(없음)"]),
      ].join("\n");
      try {
        const r = await host.runClaude(
          {
            model: host.model,
            prompt,
            systemPromptFile: options.judgePrompt,
            schemaJson: JUDGE_SCHEMA,
          },
          AbortSignal.any([ctrl.signal, AbortSignal.timeout(host.judgeTimeoutMs)]),
        );
        const parsed = judgeOut.safeParse(r.output);
        if (parsed.success) verdict = parsed.data;
      } catch (e) {
        if (isCut(ctrl.signal)) return aborted(job, ctrl.signal);
        const kind = e instanceof ClaudeError ? e.exitKind : undefined;
        if (stops(kind)) {
          host.stop(kind);
          return defer(job, kind === "auth" ? "auth" : "usage");
        }
      }
      if (isCut(ctrl.signal)) return aborted(job, ctrl.signal);
    }
    note(verdict ? "judged" : "judge_off");
    if (job.topic === "" && verdict) job.topic = searchTopic(verdict.topic, host.denylist());
    if (job.domain === "other" && job.topic === "") {
      job.state = "covered";
      save(job);
      return;
    }
    const d = decide({
      ...base,
      topic: job.topic,
      ids,
      verdict,
      records,
      now: now(),
    });
    Object.assign(job, { direct: d.direct, notDirect: d.notDirect, missing: d.missing });
    switch (d.decision.action) {
      case "covered":
        if (job.general) return shortcut(job, ctrl);
        job.state = "covered";
        save(job);
        note("covered");
        return;
      case "found":
        for (const [kind, key] of noteGaps(job, d.missing, false)) {
          const own = d.decision.sources.filter((f) => f.gapKind === kind).map((f) => f.url);
          if (own.length > 0) host.result(key, "found", own);
        }
        return found(
          job,
          d.decision.sources.slice(0, FIND_USABLE_MAX).map((f, i) => usableOf(f, f.gapKind, i)),
        );
      case "none":
        return recent(job, d.decision.record, d.missing);
      case "search":
        return search(job, d.decision.kinds, ctrl);
    }
  };

  const work = (job: FindJob, ctrl: AbortController): Promise<void> => {
    if (host.paused()) return defer(job, "usage");
    // 미뤘던 건은 판정을 다시 하지 않는다
    if (job.gapKinds.length > 0) {
      if (job.deferredDay !== null || !job.general) return search(job, job.gapKinds, ctrl);
      return shortcut(job, ctrl);
    }
    return judge(job, ctrl);
  };

  const kick = (): void => {
    if (closed || held || running || host.blocked()) return;
    const job = listFinds(dir).find((j) => j.state === "queued" && !stuck.has(findKeyOf(j)));
    if (!job) return;
    const ctrl = new AbortController();
    live = { job, ctrl };
    running = Promise.resolve()
      .then(() => work(job, ctrl))
      .catch(async () => {
        log("research_off", { code: "internal_error" });
        stuck.add(findKeyOf(job));
        await report(job, "failed", "error").catch(() => undefined);
      })
      .finally(() => {
        running = null;
        live = null;
        kick();
      });
  };

  const expired = (since: string): boolean =>
    now().getTime() - Date.parse(since) > FIND_KEEP_DAYS * 86_400_000;

  /** 번호를 모르는 깨진 파일은 한 번만 적는다. */
  const unnamed = new Set<string>();

  /** 깨진 진행 파일은 서버에 「실패」로 알리고 치운다(안 알리면 「찾는 중」으로 남는다). */
  const salvage = async (signal?: AbortSignal): Promise<void> => {
    for (const { name, ids } of brokenFinds(dir)) {
      if (closed || signal?.aborted) return;
      if (!ids) {
        if (!unnamed.has(name)) note("bad_file");
        unnamed.add(name);
        continue;
      }
      const key = findKeyOf(ids);
      if (live && findKeyOf(live.job) === key) continue;
      const r = await send({
        ...ids,
        status: "failed",
        code: "error",
        domain: "other",
        missing: [],
        places: [],
        sources: [],
      });
      if (r.kind === "retry" || r.kind === "disabled") {
        note("report_retry");
        if (r.kind === "retry" && r.network) return;
        continue;
      }
      try {
        unlinkSync(join(dir, name));
      } catch {
        continue; // 다음 차례에 다시
      }
      options.revise?.brief.delete(key);
      gists.delete(key);
      note("bad_file");
    }
  };

  /** 켤 때와 하루 한 번: 미룬 건을 서버에 다시 알리고(지운 질문이면 닫힌다), 오래된 건을 끝낸다. */
  const sweep = async (signal?: AbortSignal): Promise<void> => {
    sweptDay = localDay(now());
    pruneFinds(dir, now());
    offline = false;
    await salvage(signal);
    if (cutOff()) {
      sweptDay = "";
      return;
    }
    for (const job of listFinds(dir).filter((j) => j.state === "deferred")) {
      if (closed || signal?.aborted) return;
      if (!expired(job.createdAt)) await tellDeferred(job);
      else if (job.gapKinds.length === 0)
        close(job); // 알린 적이 없다
      else {
        job.topic = "";
        await report(job, "failed", "expired");
      }
      if (cutOff()) {
        sweptDay = ""; // 남은 건은 다음 쉬는 차례에 다시 본다
        return;
      }
    }
  };

  return {
    plan(p) {
      if (closed) return;
      const deny = host.denylist();
      const domain = domainSchema.safeParse(researchDomain(p.domains));
      const topic = searchTopic(p.topic, deny);
      const gist = domain.data === "other" && topic === "" ? gistOf(p.body, deny) : "";
      if (!domain.success || !wantsFind(p, topic, gist)) return;
      const key = findKeyOf(p);
      if (existsSync(join(dir, `${key}.json`))) return; // 질문(턴) 하나에 하나
      const at = now().toISOString();
      const job: FindJob = {
        v: 1,
        questionId: p.questionId,
        turnId: p.turnId,
        state: "queued",
        domain: domain.data,
        topic,
        ageMonths: p.ageMonths,
        asks: [...p.asks],
        rows: {},
        milestoneRefs: [...p.milestoneRefs],
        direct: [],
        notDirect: [],
        missing: [],
        gapKinds: [],
        noted: [],
        general: false,
        reason: null,
        tries: 0,
        recordIds: [],
        outcome: null,
        reportingAt: null,
        deferredDay: null,
        createdAt: at,
        updatedAt: at,
      };
      if (!save(job)) return;
      if (gist !== "") gists.set(key, gist);
      note("queued");
      kick();
    },
    answered(o) {
      if (!o.general || closed) return;
      const key = findKeyOf(o);
      const job = live && findKeyOf(live.job) === key ? live.job : readFind(dir, key);
      if (!job) return;
      const unjudged = job.state === "deferred" && job.gapKinds.length === 0;
      if (job.state === "queued" || job.state === "judging" || unjudged) {
        job.general = true;
        save(job);
      } else if (job.state === "covered" && !(job.domain === "other" && job.topic === "")) {
        Object.assign(job, { general: true, gapKinds: [GAP_KINDS[0]], state: "queued" });
        job.missing = [];
        save(job);
        kick();
      }
    },
    halt() {
      live?.ctrl.abort("halt");
      kick();
    },
    resume(signal) {
      for (const job of listFinds(dir)) {
        if (job.state === "judging") {
          job.state = "queued";
          save(job);
        } else if (job.state === "searching") {
          job.tries += 1;
          job.state = "queued";
          if (job.tries >= FIND_MAX_TRIES) {
            job.outcome = body(job, "failed", "error");
            job.state = "reporting";
            job.reportingAt = now().toISOString();
          }
          save(job);
        }
      }
      closeRunningRecords(host.recordsDir);
      boot = sweep(signal)
        .catch(() => {
          log("research_off", { code: "internal_error" });
        })
        .finally(kick);
    },
    async close() {
      closed = true;
      live?.ctrl.abort("stop");
      await boot;
      await running;
    },
    busy: () => running !== null,
    async settled() {
      await boot;
      while (running) await running;
    },
    hold() {
      held = true;
    },
    release() {
      held = false;
      kick();
    },
    async idle(signal) {
      await boot;
      if (signal.aborted || closed) return;
      if (sweptDay !== localDay(now())) await sweep(signal);
      else await salvage(signal);
      // 받지 않는 건 하나가 뒤를 막지 않게 다음 건으로 넘어간다. 30일 동안 못 보낸 건은 그만 보낸다
      for (const job of listFinds(dir).filter((j) => j.state === "reporting")) {
        if (isCut(signal)) return;
        const r = await flush(job);
        if (r?.kind === "ok" || r?.kind === "closed") return;
        if (expired(job.reportingAt ?? job.createdAt)) close(job);
        else if (r?.kind === "retry" && r.network) break; // 연결이 끊겼으면 다음 건도 같다
      }
      const at = now();
      if (at.getHours() < options.deferHour || host.paused()) return;
      if (startedToday(readRecords(host.recordsDir), at) >= host.dailyMax) return;
      const jobs = listFinds(dir);
      if (jobs.some((j) => j.state === "queued" && !stuck.has(findKeyOf(j)))) return;
      const next = jobs.find((j) => j.state === "deferred" && (j.deferredDay ?? "") < localDay(at));
      if (!next) return;
      next.state = "queued";
      save(next); // 줄은 release() 가 깨운다
    },
    wake: kick,
  };
}

/** 지난 실행에서 끝내지 못한 조사 기록을 `error` 로 닫는다(하루 몫에는 그대로 센다). */
function closeRunningRecords(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    return;
  }
  for (const n of names) {
    try {
      const r = JSON.parse(readFileSync(join(dir, n), "utf8")) as ResearchRecord;
      if (r.result === "running") writeRecord(dir, { ...r, result: "error" });
    } catch {
      // 깨진 파일
    }
  }
}
