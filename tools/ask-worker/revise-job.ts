// 고쳐 쓰기 한 건(T-K5 §2-2·§2-3): 집기 → 진행 파일·조사 기록 읽기 → 고쳐 쓰기 → 끝내기.
// 로그에는 코드·개수·시간만 남긴다(질문·답·인용·주소 없음).
import { AnswerSchema, type HistoryItem } from "../../shared/ask-schema.ts";
import type { ReviseClaim, ReviseFinish } from "../../shared/research-schema.ts";
import { ApiError, type ReviseClient } from "./client.ts";
import { ClaudeError, type ClaudeRunner, type ExitKind } from "./claude.ts";
import { readOutcomes } from "./family.ts";
import { adaptRow, type KnowledgeRow } from "./find-plan.ts";
import { findKeyOf, readFind } from "./find-store.ts";
import type { Logger } from "./logger.ts";
import { effectiveHeld, readMirror } from "./research-mirror.ts";
import { addHeld, readHeld, readRecords, type ResearchSource } from "./research-store.ts";
import { REVISE_MAX_ATTEMPTS } from "../../shared/research-schema.ts";
import { DB_ROWS_MAX, REVISE_TIMEOUT_MS, reviseAnswer, type ReviseOutcome } from "./revise.ts";
import { reviseMaterials } from "./revise-material.ts";

/** 켤 때만 넘기는 값(`ASK_RESEARCH_REVISE=1`). */
export interface ReviseOptions {
  client: ReviseClient;
  /** 작성·검토 러너(도구 없음). */
  runClaude: ClaudeRunner;
  model: string;
  reviewModel: string;
  prompts: { write: string; review: string };
  /** 집 PC 보류 목록 파일. */
  heldPath: string;
  /** healthychildren.org 글: 메모리에만 둔다(열쇠 = 진행 파일 이름). */
  brief: Map<string, ResearchSource[]>;
  /** 정식 DB 줄 읽기. **실패하면 던져야 한다**(0줄과 구분). 없으면 찾기의 것을 쓴다. */
  knowledge?: ReviseHost["knowledge"] | undefined;
  /** 가족 의견(안 됐다고 한 방법). 없거나 실패하면 빈 목록. */
  history?: (() => Promise<HistoryItem[]>) | undefined;
  heartbeatMs?: number | undefined;
  timeoutMs?: number | undefined;
}

export interface ReviseHost {
  options: ReviseOptions;
  findDir: string;
  recordsDir: string;
  mirrorPath?: string | undefined;
  knowledge: (domains: readonly string[], signal: AbortSignal) => Promise<readonly unknown[]>;
  log: Logger;
  now: () => Date;
}

export interface ReviseRun {
  ran: boolean;
  /** 사용량 한도·과부하·로그인 만료: 호출한 쪽이 쉰다. */
  stopped?: ExitKind | undefined;
  /** 정식 DB 를 못 읽었다: 호출한 쪽이 고쳐 쓰기만 잠시 쉰다. */
  unreadable?: boolean | undefined;
}

const stops = (k: ExitKind | undefined): k is ExitKind =>
  k === "auth" || k === "usage_limit" || k === "overloaded";

type Done = Omit<ReviseFinish, "attempts">;

const finishOf = (out: ReviseOutcome, workMs: number): Done =>
  out.result === "revised"
    ? {
        result: "revised",
        code: "ok",
        answer: out.answer,
        model: out.model.slice(0, 80),
        workMs,
        sources: out.sources,
        holds: out.holds,
      }
    : { result: out.result, code: out.code, holds: out.holds };

export async function reviseOne(host: ReviseHost, signal: AbortSignal): Promise<ReviseRun> {
  const { options, log, now } = host;
  let claim: ReviseClaim | null;
  try {
    claim = await options.client.reviseClaim(signal);
  } catch {
    log("research_step", { step: "revise", code: "claim_failed" });
    return { ran: false };
  }
  if (!claim) return { ran: false };
  const { id, attempts } = claim;
  const started = Date.now();
  const key = findKeyOf(claim);

  const lost = new AbortController();
  const beat = setInterval(() => {
    options.client.reviseProgress(id, attempts).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 409) lost.abort();
    });
  }, options.heartbeatMs ?? 60_000);

  let done: Done;
  let stopped: ExitKind | undefined;
  try {
    done = await work(
      host,
      claim,
      AbortSignal.any([
        signal,
        lost.signal,
        AbortSignal.timeout(options.timeoutMs ?? REVISE_TIMEOUT_MS),
      ]),
      started,
    );
  } catch (e) {
    const kind = e instanceof ClaudeError ? e.exitKind : undefined;
    if (signal.aborted) done = { result: "release", code: "worker_stopped", holds: [] };
    else if (stops(kind)) {
      stopped = kind;
      done = { result: "release", code: kind, holds: [] };
    } else
      done = {
        result: "failed",
        code: e instanceof ClaudeError && e.code.includes("timeout") ? "timeout" : "error",
        holds: [],
      };
  } finally {
    clearInterval(beat);
  }
  // 서버가 이미 거둔 건이면 보내지 않는다
  if (lost.signal.aborted) {
    options.brief.delete(key);
    log("research_step", { step: "revise", code: "lost" });
    return { ran: true, stopped };
  }
  let code = `${done.result}_${done.code}`;
  // 메모리의 글은 서버가 받았거나 닫은 뒤에 지운다(다시 집을 건이면 남긴다)
  const last = done.result !== "release" && attempts >= REVISE_MAX_ATTEMPTS;
  try {
    await options.client.reviseFinish(id, { attempts, ...done });
    if (done.result === "revised" || done.result === "kept" || last) options.brief.delete(key);
    try {
      addHeld(options.heldPath, done.holds, now());
    } catch {
      log("research_off", { code: "held_store" });
    }
  } catch (e) {
    code = e instanceof ApiError ? (e.code ?? "api") : "network";
    if (code === "closed" || (last && code !== "stale")) options.brief.delete(key);
  }
  log("research_step", { step: "revise", code, ms: Date.now() - started });
  // 한 건을 한 것으로 치지 않는다: 같은 차례에 답 쓰기·찾기가 이어서 돈다
  if (done.result === "release" && done.code === "knowledge")
    return { ran: false, unreadable: true };
  return { ran: true, stopped };
}

async function work(
  host: ReviseHost,
  claim: ReviseClaim,
  signal: AbortSignal,
  started: number,
): Promise<Done> {
  const { options } = host;
  const kept = (code: string): Done => ({ result: "kept", code, holds: [] });
  const base = AnswerSchema.safeParse(claim.answer);
  if (!base.success) return { result: "failed", code: "answer", holds: [] };
  const job = readFind(host.findDir, findKeyOf(claim));
  if (!job) return kept("no_material");
  const mirror = host.mirrorPath ? readMirror(host.mirrorPath) : [];
  const confirmedUrls = new Set(mirror.map((m) => m.url));
  const held = new Map(effectiveHeld(readHeld(options.heldPath), host.mirrorPath));
  // 미러를 아직 새로 받지 못했어도 claim 이 알려 준 버림은 뺀다
  for (const url of claim.discarded) held.set(url, "conflict");
  const sources = reviseMaterials({
    records: readRecords(host.recordsDir),
    job,
    urls: new Set((job.outcome?.sources ?? []).map((s) => s.url)),
    brief: options.brief,
    held,
    used: [...base.data.tryNow.map((t) => t.basis), ...base.data.evidence.map((e) => e.ref)],
    known: claim.known,
  });
  if (sources.length === 0) return kept("no_material");

  let raw: readonly unknown[] = [];
  try {
    raw = await host.knowledge([job.domain], signal);
  } catch (e) {
    if (signal.aborted) throw e;
    // DB 줄을 못 읽으면 어긋남을 못 본다. 모델의 잘못이 아니므로 시도를 쓰지 않고 돌려준다
    return { result: "release", code: "knowledge", holds: [] };
  }
  const age = job.ageMonths;
  const rows: KnowledgeRow[] = raw
    .flatMap((r) => adaptRow(r) ?? [])
    .filter(
      (r) =>
        r.topic === job.domain &&
        r.status === "sealed" &&
        r.usable &&
        (age === null ||
          ((r.ageMin === null || r.ageMin <= age) && (r.ageMax === null || age <= r.ageMax))),
    )
    .slice(0, DB_ROWS_MAX);
  let failed: string[] = [];
  try {
    const item = (await options.history?.())?.find((h) => h.id === claim.questionId);
    if (item) failed = readOutcomes(item).failed;
  } catch {
    failed = [];
  }
  const outcome = await reviseAnswer(
    {
      base: base.data,
      question: claim.question.body,
      turnBody: claim.turnBody,
      direct: job.direct,
      notDirect: job.notDirect,
      asks: job.asks,
      missing: job.missing,
      rows,
      sources,
      confirmed: new Set(sources.filter((s) => confirmedUrls.has(s.url)).map((s) => s.ref)),
      failed,
    },
    options,
    signal,
  );
  return finishOf(outcome, Date.now() - started);
}
