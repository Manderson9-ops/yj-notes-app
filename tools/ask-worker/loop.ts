// 워커 루프: claim → progress → 파이프라인 → answer 업로드, 실패 시 fail. 네트워크 오류는 지수 백오프.
// T-Q5: claim 이 턴(짧은 답 단계 또는 카드 단계 한 가지)을 주면 handleTurn 이 처리한다. 한 claim 은 한 단계만 하고 끝낸다.
// 로그인 만료(exitKind=auth, ASK_AUTH_PAUSE=1)면 프로세스를 끝내지 않고 루프 안에서 claim 을 멈추고 시험 호출로만 푼다.
import {
  ApiError,
  isTurnClaim,
  NetworkError,
  type AskClient,
  type ClaimedQuestion,
  type ClaimedTurn,
} from "./client.ts";
import type { Followup, TurnProgress, TurnReply } from "../../shared/ask-schema.ts";
import { ClaudeError, type Probe } from "./claude.ts";
import type { Logger } from "./logger.ts";
import type { CheckIssue } from "./checks.ts";
import { PackError } from "./pack.ts";
import { adaptPlan } from "./find-plan.ts";
import { parentingAsked, type FollowupResult } from "./followup.ts";
import { GENERAL_BASIS } from "../../shared/ask-schema.ts";
import { PipelineError, type PipelineHooks, type PipelineResult } from "./pipeline.ts";
import type { Researcher } from "./research.ts";

export type Processor = (
  q: ClaimedQuestion,
  hooks: PipelineHooks,
  signal: AbortSignal,
) => Promise<PipelineResult>;

/** 턴 처리 훅: 첫 작성본 훅(onFirstDraft)은 평가 도구 전용이라 운영 루프는 쓰지 않는다. */
export type TurnHooks = Omit<PipelineHooks, "onFirstDraft">;

/** 턴 단계별 처리기: reply = 짧은 답 파이프라인, card = 카드 파이프라인(대화 맥락 포함, onDraft 없음). */
export interface TurnProcessors {
  reply: (c: ClaimedTurn, hooks: TurnHooks, signal: AbortSignal) => Promise<FollowupResult>;
  card: (c: ClaimedTurn, hooks: TurnHooks, signal: AbortSignal) => Promise<PipelineResult>;
}

export interface LoopDeps {
  client: AskClient;
  process: Processor;
  /** 턴 처리기(없으면 턴 claim 은 internal_error 로 실패 보고한다). */
  turn?: TurnProcessors;
  log: Logger;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  pollMs: number;
  /** 한 건 처리가 끝난 뒤(성공·실패 모두) 부르는 후처리(의견 요약 파일 갱신 등). 실패해도 루프는 계속한다. */
  afterProcess?: () => Promise<void>;
  heartbeatMs?: number; // 처리 중 리스 연장 간격(0 이면 끔)
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /**
   * 시작·해제 시험 호출(ASK_AUTH_PAUSE=1 일 때만 넘긴다). 있으면 시험 호출이 성공한 뒤에만 claim 하고,
   * 처리 중 auth 실패가 나면 일시정지한다. 없으면 지금처럼 바로 claim 하고 exitKind 기록만 남는다.
   */
  probe?: Probe;
  /** 시작 시험이 auth 아닌 이유로 실패했을 때 다시 시험하기까지(기본 60s). */
  probeRetryMs?: number;
  /** 일시정지 중 시험 간격(기본 10분). */
  authRetryMs?: number;
  /** 근거 빈칸 조사(ASK_RESEARCH=1 일 때만). 답 게시 뒤 대기줄에 넣고, claim 이 빈손일 때 한 건씩 돈다. */
  research?: Researcher;
  /** 질문·턴을 집은 직후, 근거 묶음을 만들기 전에 부른다(관리자 확인 자료 미러 갱신, docs/12 §10-3). 던지지 않는다. */
  mirror?: (signal: AbortSignal) => Promise<void>;
}

export const PROBE_RETRY_MS = 60_000;
export const AUTH_RETRY_MS = 600_000;

/** 로그용: 「h:forbidden,s:template」처럼 심각도 첫 글자와 범주 이름만(중복 제거). 지적 문장은 넣지 않는다. */
export function issueCategories(issues: readonly CheckIssue[]): string {
  return [...new Set(issues.map((i) => `${i.severity === "hard" ? "h" : "s"}:${i.category}`))].join(
    ",",
  );
}

export function failCodeOf(err: unknown): string {
  if (err instanceof PipelineError || err instanceof PackError || err instanceof ClaudeError)
    return err.code;
  if (err instanceof ApiError) return `upload_${err.status}`;
  return "internal_error";
}

export function backoffMs(attempt: number, base = 2_000, max = 60_000): number {
  return Math.min(max, base * 2 ** Math.max(0, attempt - 1));
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((res) => {
    if (signal.aborted) {
      res();
      return;
    }
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener("abort", done);
      res();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** 한 건 처리. 질문이 있었으면 true. */
export async function handleOne(
  deps: LoopDeps,
  signal: AbortSignal,
): Promise<{ claimed: boolean; netError: boolean; authFailed?: true }> {
  const { client, log } = deps;
  let claimed: ClaimedQuestion | ClaimedTurn | null;
  try {
    claimed = await client.claim(signal);
  } catch (e) {
    if (signal.aborted) return { claimed: false, netError: false };
    log("claim_error", { kind: e instanceof ApiError ? `api_${e.status}` : "network" });
    return { claimed: false, netError: true };
  }
  if (!claimed) return { claimed: false, netError: false };
  try {
    await deps.mirror?.(signal);
  } catch {
    // 미러를 못 받아도 기존 파일로 답한다
  }
  if (isTurnClaim(claimed)) return await handleTurn(deps, claimed, signal);
  const q: ClaimedQuestion = claimed;

  const started = Date.now();
  log("claimed", { id: q.id, redFlag: q.redFlag });
  let hbStatus: "answering" | "reviewing" = "answering";
  const hb =
    (deps.heartbeatMs ?? 60_000) > 0
      ? setInterval(() => {
          client.progress(q.id, hbStatus).catch(() => undefined);
        }, deps.heartbeatMs ?? 60_000)
      : undefined;
  let netError = false;
  let authFailed = false;
  try {
    const result = await deps.process(
      q,
      {
        onAnswering: async () => {
          hbStatus = "answering";
          await client.progress(q.id, "answering");
        },
        onReviewing: async () => {
          hbStatus = "reviewing";
          await client.progress(q.id, "reviewing");
        },
        onStage: (stage, ms) => {
          log("stage", { id: q.id, stage, ms });
        },
        onExpandFailed: () => {
          log("expand_failed", { id: q.id, code: "crisis_unsorted" });
        },
        ...(deps.research?.parallel
          ? {
              onPlanned: ({ expansion, pack }) => {
                deps.research?.plan?.(
                  adaptPlan({
                    questionId: q.id,
                    turnId: 0,
                    redFlag: q.redFlag,
                    expansion,
                    pack,
                    body: q.body,
                  }),
                );
              },
            }
          : {}),
        // 결정적 검사 지적은 범주 이름만 기록한다(문장·질문·답은 남기지 않는다).
        onCheckIssues: (stage, issues) => {
          if (issues.length > 0) {
            log("check_issues", {
              id: q.id,
              stage,
              cats: issueCategories(issues),
              hard: issues.filter((i) => i.severity === "hard").length,
            });
          }
        },
      },
      signal,
    );
    // 업로드: 네트워크 오류는 3번까지 다시 시도
    let uploaded = false;
    for (let i = 1; i <= 3 && !uploaded; i++) {
      try {
        await client.answer(q.id, {
          level: result.level,
          answer: result.answer,
          reviewScore: result.reviewScore,
          model: result.model,
          workMs: Math.round(Date.now() - started),
        });
        uploaded = true;
      } catch (e) {
        if (!(e instanceof NetworkError) || i === 3) throw e;
        await deps.sleep(backoffMs(i, deps.backoffBaseMs, deps.backoffMaxMs), signal);
      }
    }
    // 완료 줄은 번호와 시간만 남긴다: 위기 답에서만 칸을 빼면 빠진 칸이 곧 위기 표시가 된다(T-K1)
    log("answered", { id: q.id, ms: Date.now() - started });
    // 위기 안내가 붙은 답은 자료 찾기에 넣지 않는다
    const sensitive = result.answer.crisis !== undefined;
    if (!sensitive) {
      try {
        if (deps.research?.parallel) {
          const a = result.answer;
          deps.research.answered?.({
            questionId: q.id,
            turnId: 0,
            general:
              a.kind === "behavior" &&
              (a.evidence.length === 0 || a.tryNow.some((t) => t.basis.trim() === GENERAL_BASIS)),
          });
        } else
          deps.research?.offer({
            redFlag: q.redFlag,
            questionId: q.id,
            answer: result.answer,
            expansion: result.expansion,
            dbRows: result.dbRows,
          });
      } catch {
        log("research_off", { code: "offer_error" }); // 이미 게시한 답을 실패로 만들지 않는다
      }
    }
  } catch (e) {
    const code = signal.aborted ? "worker_stopped" : failCodeOf(e);
    netError = e instanceof NetworkError;
    // 실패 종류(usage_limit·auth·overloaded·other)만 남긴다. stderr·질문은 남기지 않는다.
    const exitKind = e instanceof ClaudeError ? e.exitKind : undefined;
    authFailed = !signal.aborted && exitKind === "auth";
    if (exitKind === "usage_limit" || exitKind === "overloaded") deps.research?.halt?.();
    log("failed", { id: q.id, code, ms: Date.now() - started, exitKind });
    try {
      await client.fail(q.id, code);
    } catch {
      log("fail_report_error", { id: q.id });
    }
  } finally {
    if (hb) clearInterval(hb);
  }
  if (deps.afterProcess) {
    try {
      await deps.afterProcess();
    } catch {
      log("after_process_error", { id: q.id });
    }
  }
  return { claimed: true, netError, ...(authFailed ? { authFailed: true as const } : {}) };
}

// ───────────────────────── 턴(T-Q5) ─────────────────────────

/** 카드 갱신 판단: 필요(needed)여도 잠금·한도면 카드를 이어 만들지 않고 이유(cardSkip)만 남긴다. 잠금을 먼저 본다. */
export function decideCard(
  c: Pick<ClaimedTurn, "redLock" | "cardUpdatesLeft"> & {
    turn: { redFlag: boolean };
    thread?: Pick<ClaimedTurn["thread"], "card">;
  },
  reply: Followup,
): { cardWanted: boolean; cardSkip: "limit" | "redlock" | null } {
  if (!reply.cardUpdate.needed) return { cardWanted: false, cardSkip: null };
  // 지금 카드가 위기 답이면 후속 글로 카드를 새로 만들지 않는다(T-K1)
  if (c.thread?.card?.kind === "crisis" && !c.turn.redFlag) {
    return { cardWanted: false, cardSkip: null };
  }
  if (c.redLock && !c.turn.redFlag) return { cardWanted: false, cardSkip: "redlock" };
  if (c.cardUpdatesLeft <= 0 && !c.turn.redFlag) return { cardWanted: false, cardSkip: "limit" };
  return { cardWanted: true, cardSkip: null };
}

/** 이 claim 의 일이 더 이상 이 워커의 것이 아니라는 신호(진행 보고의 409·404) — 실패로 세지 않고 버린다. */
class TurnAbandoned extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`abandoned_${code}`);
    this.name = "TurnAbandoned";
    this.code = code;
  }
}

/** 409(이미 끝났거나 다른 claim 의 것)·404(부모 질문 삭제)이면 그 숫자, 아니면 null. */
function conflictCode(e: unknown): string | null {
  return e instanceof ApiError && (e.status === 409 || e.status === 404) ? String(e.status) : null;
}

/**
 * 업로드 응답 표(턴): 버릴 응답이면 로그의 code 를, 아니면 null(실패로 `/fail`).
 * 409·404 → 그대로, `/card` 의 422 redflag_level(일반 턴)·429 card_limit → redlock·limit.
 */
function abandonCodeOf(e: unknown, c: ClaimedTurn): string | null {
  if (e instanceof TurnAbandoned) return e.code;
  const conflict = conflictCode(e);
  if (conflict) return conflict;
  if (!(e instanceof ApiError) || c.stage !== "card") return null;
  if (e.status === 422 && e.code === "redflag_level" && !c.turn.redFlag) return "redlock";
  if (e.status === 429 && e.code === "card_limit") return "limit";
  return null;
}

/** 턴 한 건(한 단계) 처리. 짧은 답이든 카드든 확정 업로드가 끝나면 그 claim 을 끝내고 루프로 돌아간다. */
async function handleTurn(
  deps: LoopDeps,
  c: ClaimedTurn,
  signal: AbortSignal,
): Promise<{ claimed: boolean; netError: boolean; authFailed?: true }> {
  const { client, log } = deps;
  const turnId = c.turn.id;
  const stage = c.stage;
  const started = Date.now();
  log("turn_claimed", { turnId, stage, redFlag: c.turn.redFlag });
  // 작업 단위 AbortController: 하트비트 409·404 는 이것만 끊는다(바깥 종료 signal 과 구분한다).
  const work = new AbortController();
  const stopWork = () => {
    work.abort();
  };
  signal.addEventListener("abort", stopWork, { once: true });
  let hbStatus: "answering" | "reviewing" = "answering";
  let hbCode: string | null = null;
  let confirmSent = false;
  const progressBody = (): TurnProgress =>
    stage === "card" ? { stage: "card" } : { stage: "reply", status: hbStatus };
  const hbMs = deps.heartbeatMs ?? 60_000;
  const hb =
    hbMs > 0
      ? setInterval(() => {
          client.turnProgress(turnId, progressBody()).catch((e: unknown) => {
            const code = conflictCode(e);
            // 확정 요청이 이미 나갔으면 그 응답으로 판단한다. 그 밖의 오류(네트워크·5xx)는 버린다.
            if (code && !confirmSent && hbCode === null) {
              hbCode = `hb_${code}`;
              work.abort();
            }
          });
        }, hbMs)
      : undefined;
  const step = async (status: "answering" | "reviewing"): Promise<void> => {
    hbStatus = status;
    try {
      await client.turnProgress(turnId, progressBody());
    } catch (e) {
      const code = conflictCode(e);
      if (code) throw new TurnAbandoned(code);
      // 진행 표시는 보조라 그 밖의 오류는 무시하고 계속한다
    }
  };
  const hooks: TurnHooks = {
    ...(deps.research?.parallel && stage === "reply"
      ? {
          onPlanned: ({ expansion, pack }) => {
            deps.research?.plan?.(
              adaptPlan({
                questionId: c.thread.question.id,
                turnId,
                redFlag: c.turn.redFlag || c.redLock,
                expansion,
                pack,
                body: c.turn.body,
                parentingAsked: parentingAsked(c),
                crisisCard: c.thread.card?.kind === "crisis",
              }),
            );
          },
        }
      : {}),
    onAnswering: () => step("answering"),
    onReviewing: () => step("reviewing"),
    onStage: (s, ms) => {
      log("turn_stage", { turnId, stage: s, ms });
    },
    onExpandFailed: () => {
      log("expand_failed", { turnId, code: "crisis_unsorted" });
    },
    onCheckIssues: (s, issues) => {
      if (issues.length > 0) {
        log("turn_check_issues", {
          turnId,
          stage: s,
          cats: issueCategories(issues),
          hard: issues.filter((i) => i.severity === "hard").length,
        });
      }
    },
  };
  const upload = async <T>(send: () => Promise<T>): Promise<T> => {
    confirmSent = true;
    for (let i = 1; ; i++) {
      try {
        return await send();
      } catch (e) {
        if (!(e instanceof NetworkError) || i === 3) throw e;
        await deps.sleep(backoffMs(i, deps.backoffBaseMs, deps.backoffMaxMs), signal);
      }
    }
  };
  /** 하트비트가 409·404 로 이 작업을 끊었으면 그 code(없으면 null). 클로저에서 바뀌는 값이라 함수로 읽는다. */
  const hbSeen = (): string | null => hbCode;
  const settled = (): void => {
    const code = hbSeen();
    if (code !== null) throw new TurnAbandoned(code);
  };
  let netError = false;
  let authFailed = false;
  try {
    if (!deps.turn) throw new Error("turn_processors_missing");
    if (stage === "reply") {
      const r = await deps.turn.reply(c, hooks, work.signal);
      settled();
      const { cardWanted, cardSkip } = decideCard(c, r.reply);
      const body: TurnReply = {
        reply: r.reply,
        reviewScore: r.reviewScore,
        model: r.model,
        workMs: Math.round(Date.now() - started),
        cardWanted,
        cardSkip,
        cardReason: r.reply.cardUpdate.reason,
      };
      await upload(() => client.turnReply(turnId, body));
      log("turn_answered", { turnId, ms: Date.now() - started });
      // 지금 카드가 위기 답이면 이어진 보통 후속에서도 자료를 찾지 않는다(원 질문이 확장 입력에 들어간다)
      const sensitive = r.reply.crisis !== undefined || c.thread.card?.crisis !== undefined;
      if (!sensitive) {
        try {
          if (deps.research?.parallel)
            deps.research.answered?.({ questionId: c.thread.question.id, turnId, general: false });
          else
            deps.research?.offerReply({
              redFlag: c.turn.redFlag || c.redLock,
              questionId: c.thread.question.id,
              limits: r.reply.limits ?? "",
              expansion: r.expansion,
              dbRows: r.dbRows,
            });
        } catch {
          log("research_off", { code: "offer_error" }); // 이미 게시한 답을 실패로 만들지 않는다
        }
      }
    } else {
      const r = await deps.turn.card(c, hooks, work.signal);
      settled();
      await upload(() =>
        client.turnCard(turnId, {
          level: r.level,
          answer: r.answer,
          reviewScore: r.reviewScore,
          model: r.model,
          workMs: Math.round(Date.now() - started),
        }),
      );
      log("card_done", { turnId, ms: Date.now() - started });
    }
  } catch (e) {
    // 바깥 종료 signal 이 걸렸으면 워커 종료다(하트비트 abort 로 끝난 작업과 가른다).
    const abandon = signal.aborted ? null : (hbSeen() ?? abandonCodeOf(e, c));
    if (abandon !== null) {
      log("turn_abandoned", { turnId, stage, code: abandon });
    } else {
      const redLevel =
        e instanceof ApiError && stage === "card" && e.status === 422 && e.code === "redflag_level";
      const code = signal.aborted ? "worker_stopped" : redLevel ? "redflag_level" : failCodeOf(e);
      netError = e instanceof NetworkError;
      const exitKind = e instanceof ClaudeError ? e.exitKind : undefined;
      authFailed = !signal.aborted && exitKind === "auth";
      if (exitKind === "usage_limit" || exitKind === "overloaded") deps.research?.halt?.();
      log("turn_failed", {
        turnId,
        stage,
        code,
        ms: Date.now() - started,
        exitKind,
        apiCode: e instanceof ApiError ? e.code : undefined,
      });
      try {
        await client.turnFail(turnId, stage, code);
      } catch {
        log("fail_report_error", { turnId });
      }
    }
  } finally {
    if (hb) clearInterval(hb);
    signal.removeEventListener("abort", stopWork);
  }
  if (deps.afterProcess) {
    try {
      await deps.afterProcess();
    } catch {
      log("after_process_error", { turnId });
    }
  }
  return { claimed: true, netError, ...(authFailed ? { authFailed: true as const } : {}) };
}

/** await 사이에 바뀔 수 있는 값이라 함수로 읽는다(타입 좁히기가 이 변화를 모른다). */
const aborted = (s: AbortSignal): boolean => s.aborted;

/** 일시정지: 10분마다 시험 호출, 성공했을 때만 푼다(auth 아닌 실패로는 풀지 않는다). */
async function authPause(deps: LoopDeps, probe: Probe, signal: AbortSignal): Promise<void> {
  deps.log("auth_paused");
  while (!signal.aborted) {
    await deps.sleep(deps.authRetryMs ?? AUTH_RETRY_MS, signal);
    if (aborted(signal)) return;
    if ((await probe(signal)).ok) {
      deps.log("auth_resumed");
      deps.research?.authResumed?.();
      return;
    }
  }
}

/** 시작 시험: 성공해야 claim 을 시작한다. auth 면 일시정지, 그 밖의 실패면 60s 뒤 다시(안내 없이). */
async function startProbe(deps: LoopDeps, probe: Probe, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    const r = await probe(signal);
    if (aborted(signal)) return;
    if (r.ok) return;
    if (r.kind === "auth") {
      await authPause(deps, probe, signal);
      return;
    }
    deps.log("probe_failed", { exitKind: r.kind });
    await deps.sleep(deps.probeRetryMs ?? PROBE_RETRY_MS, signal);
  }
}

export async function runLoop(deps: LoopDeps, signal: AbortSignal): Promise<void> {
  let errors = 0;
  deps.log("loop_start", { pollMs: deps.pollMs });
  if (deps.probe) await startProbe(deps, deps.probe, signal);
  deps.research?.resume?.(signal);
  while (!signal.aborted) {
    const r = await handleOne(deps, signal);
    if (r.authFailed && deps.probe) {
      await authPause(deps, deps.probe, signal);
      continue;
    }
    if (r.netError) {
      errors += 1;
      await deps.sleep(backoffMs(errors, deps.backoffBaseMs, deps.backoffMaxMs), signal);
      continue;
    }
    errors = 0;
    if (r.claimed) continue;
    // 기다리는 질문이 없을 때만 조사 한 건. 끝나면 쉬지 않고 바로 claim 한다(그 사이 온 질문 먼저).
    const research = await deps.research?.runOne(signal);
    if (research?.authFailed && deps.probe) await authPause(deps, deps.probe, signal);
    else if (!research?.ran) await deps.sleep(deps.pollMs, signal);
  }
  await deps.research?.close?.(); // 잠금이 풀리기 전에 진행 파일을 다 쓴다
  deps.log("loop_stop");
}
