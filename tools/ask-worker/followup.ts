// 후속 짧은 답 파이프라인(T-Q5): 확장 → 근거 묶음 → 작성 → checkFollowup → 검토(ASK_FOLLOWUP_REVIEW_MODEL)
// → (점수 < 목표면 지적만 고치는 재작성 1회 → 재검토) → 최고 점수 확정. 첫 질문 파이프라인(pipeline.ts)과 같은 점수식을 쓴다.
// 초안 게시는 없다(T-Q4b). 카드 갱신 입력(cardQuestion)도 여기서 만든다.
import {
  computeScore,
  deductionsByCategory,
  hasDanger,
  needsRewrite,
  issueLine,
  mergeReview,
  REVIEW_JSON_SCHEMA,
  reviewSchema,
  type IssueCategory,
  type ReviewIssue,
  URGENT_JSON_SCHEMA,
  urgentSchema,
} from "./answer-schema.ts";
import {
  CRISIS_MODEL,
  CRISIS_SCORE,
  crisisReply,
  urgentReply,
  modelKinds,
  unclassifiedSection,
  wordKinds,
} from "./crisis.ts";
import { callsNow, deniesCall } from "./urgent-text.ts";
import { decideUrgent, HINT_LINE, hintRules } from "./urgent-decide.ts";
import { urgentPrompt } from "./prompts.ts";
import { REASK_AS_PARENTING, type CrisisKind } from "../../shared/crisis.ts";
import { evidenceRows } from "./research-text.ts";
import { hideReplyPoints } from "./sources.ts";
import { checkFollowup, softToReviewIssues, type CheckIssue, type PackInfo } from "./checks.ts";
import type { ClaimedTurn } from "./client.ts";
import type { ClaudeRequest } from "./claude.ts";
import { buildThreadSection, type ThreadContext } from "./family.ts";
import type { ExpandResult } from "./expand.ts";
import {
  suspectFixes,
  addFamily,
  addResearch,
  PipelineError,
  type DraftContext,
  type FollowupConfig,
  type PipelineDeps,
  type PipelineHooks,
} from "./pipeline.ts";
import {
  followupGeneratePrompt,
  followupReviewPrompt,
  followupRewritePrompt,
  QUESTION_TEXT_MAX,
  cardLevelOf,
  type PromptQuestion,
} from "./prompts.ts";
import type { Followup } from "../../shared/ask-schema.ts";

export const MAX_FOLLOWUP_REWRITES = 1;

const REVIEW_SCHEMA_JSON = JSON.stringify(REVIEW_JSON_SCHEMA);

/** 짧은 답 파이프라인 훅: 첫 작성본이 Followup 이라는 점만 첫 질문 훅과 다르다. */
export interface FollowupHooks extends Omit<PipelineHooks, "onFirstDraft"> {
  onFirstDraft?: (reply: Followup | null, hard: readonly CheckIssue[], ctx: DraftContext) => void;
}

export interface FollowupResult {
  reply: Followup;
  reviewScore: number;
  deductions: Record<IssueCategory, number>;
  /** 확정된 답에 남은 검토 지적(검토자 + 코드 SOFT). */
  issues: ReviewIssue[];
  model: string;
  workMs: number;
  rewrites: number;
  rewritten: boolean;
  timings: Record<string, number>;
  packTokens: number;
  /** 그 턴의 질문 확장이 성공했을 때의 주제(근거 빈칸 판정이 쓴다). */
  expansion?: { domains: string[]; topic: string; isBehavior: boolean };
  /** 그 턴 근거 묶음의 근거 DB 행(빈칸 판정이 쓴다). 서버로 보내지 않는다. */
  dbRows?: string[];
}

// ── claim 응답 → 파이프라인 입력 ───────────────────────────────

/** 근거 묶음·확장 입력 = 「새 턴 본문 + 원 질문」(턴 본문이 없는 reask 턴이면 원 질문만). */
export function expansionText(turnBody: string, originBody: string): string {
  const t = turnBody.trim();
  const joined = t === "" ? originBody : `${t}\n(처음 질문) ${originBody}`;
  return joined.slice(0, 2 * QUESTION_TEXT_MAX);
}

const PRIOR_TURNS = 3;
const PRIOR_CHARS = 200;

/**
 * 질문 풀기에 넣는 글. 글 없이 누른 「다시 답변」은 처음 질문만으로는 앞 대화의 걱정이 빠지므로,
 * 가족이 쓴 앞 턴 글(최근 것부터)을 새 글 자리에 둔다. 위기로 이미 답한 턴의 글은 넣지 않는다.
 */
export function unfoldText(c: ClaimedTurn): string {
  const origin = c.thread.question.body;
  if (c.turn.body.trim() !== "") return expansionText(c.turn.body, origin);
  const prior = c.thread.turns
    .filter((t) => t.reply?.crisis === undefined && wordKinds(t.body).length === 0)
    .map((t) => t.body.trim().slice(0, PRIOR_CHARS))
    .filter((body) => body !== "")
    .slice(-PRIOR_TURNS)
    .reverse();
  return expansionText(prior.join("\n"), origin);
}

/** 「양육 질문으로 답 받기」를 누른 질문인가(그 턴과 뒤 턴은 원 질문의 위기 판정을 건너뛴다). */
export function parentingAsked(c: ClaimedTurn): boolean {
  return (
    c.turn.reaskReason === REASK_AS_PARENTING ||
    c.thread.turns.some((t) => t.reaskReason === REASK_AS_PARENTING)
  );
}

/** claim 의 thread 를 프롬프트 구역 입력으로 바꾼다. 카드 단계면 이 턴이 확정한 짧은 답·갱신 이유를 함께 싣는다. */
export function threadContext(c: ClaimedTurn): ThreadContext {
  const { thread, turn } = c;
  return {
    question: { by: thread.question.askedBy, body: thread.question.body },
    // 위기 답·위기 짧은 답은 프롬프트에 넣지 않는다(T-K1)
    card: thread.card?.kind === "crisis" ? null : thread.card,
    turns: thread.turns.map((t) => ({
      by: t.by,
      body: t.body,
      reply: t.reply?.crisis ? null : t.reply,
      kind: t.kind,
      reaskReason: t.reaskReason,
    })),
    ...(c.stage === "card" ? { confirmedReply: turn.reply, cardReason: turn.cardReason } : {}),
  };
}

/** 짧은 답 단계의 질문: 새 턴 본문이 가족 질문 블록이 되고, 대화는 「이전 대화」 구역으로 간다. */
export function replyQuestion(c: ClaimedTurn): PromptQuestion {
  return {
    body: c.turn.body,
    askedBy: c.turn.askedBy,
    redFlag: false,
    id: c.thread.question.id,
    thread: threadContext(c),
  };
}

/**
 * 카드 단계의 질문(카드 파이프라인 answerQuestion 의 입력). redFlag = 턴 위급 OR 질문 잠금(checkAnswer 가 10단계로 막는다),
 * 응급 절은 위급 턴이면 턴 본문, 아니면 원 질문 본문으로 고른다. reask 턴은 지금 reask claim 과 같은 입력(turn.reask)을 쓴다.
 */
export function cardQuestion(c: ClaimedTurn): PromptQuestion {
  const { turn, thread } = c;
  return {
    body: expansionText(turn.body, thread.question.body),
    expandText: turn.body.trim() === "" ? unfoldText(c) : undefined,
    askedBy: turn.askedBy,
    redFlag: turn.redFlag || c.redLock,
    id: thread.question.id,
    reask: turn.reask,
    thread: threadContext(c),
    emergencyText: turn.redFlag ? turn.body : thread.question.body,
    // 낱말은 이 턴의 글만 본다(원 질문 것은 이미 안내했다). 모델 분류는 위급 턴일 때만,
    // 「양육 질문」을 누른 질문에서는 원 질문이 분류에 섞이므로 쓰지 않는다.
    crisis: { text: turn.body, useModel: turn.redFlag && !parentingAsked(c) },
  };
}

/** 검토 호출 요청(운영 검토와 eval --review-only 가 같은 입력을 쓰도록 한 곳에서 만든다). */
export function followupReviewRequest(
  o: Pick<FollowupConfig, "reviewPromptFile" | "reviewModel">,
  pack: string,
  pq: PromptQuestion,
  reply: Followup,
  previous: ReviewIssue[] | null,
  suspects: readonly string[] = [],
  hint = false,
): ClaudeRequest {
  const prompt = followupReviewPrompt(pack, pq, JSON.stringify(reply), previous, suspects);
  return {
    ...(o.reviewModel ? { model: o.reviewModel } : {}),
    prompt: hint ? `${prompt}\n${HINT_LINE}` : prompt,
    systemPromptFile: o.reviewPromptFile,
    schemaJson: REVIEW_SCHEMA_JSON,
  };
}

interface Candidate {
  reply: Followup;
  issues: ReviewIssue[];
  reviewer: ReviewIssue[];
  /** 검토자가 본 「질문 글이 위급한가」. */
  urgent: boolean;
  suspects: string[];
  score: number;
}

export async function answerFollowup(
  deps: PipelineDeps,
  c: ClaimedTurn,
  hooks: FollowupHooks = {},
  signal?: AbortSignal,
): Promise<FollowupResult> {
  const cfg = deps.followup;
  if (!cfg) throw new PipelineError("followup_unconfigured");
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  const timings: Record<string, number> = {};
  const stage = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const s = now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round(now() - s);
      hooks.onStage?.(name, timings[name]);
    }
  };
  let model = "opus";

  const generate = async (name: string, prompt: string): Promise<unknown> => {
    const r = await stage(name, () =>
      deps.runClaude(
        { prompt, systemPromptFile: cfg.systemPromptFile, schemaJson: cfg.schemaJson },
        signal,
      ),
    );
    model = r.model;
    hooks.onModel?.(name, r.model);
    return r.output;
  };
  const hint = !c.turn.redFlag && hintRules(c.turn.body).length > 0;
  let reviewing = false;
  let pq = replyQuestion(c);
  const review = async (
    name: string,
    pack: string,
    reply: Followup,
    previous: ReviewIssue[] | null,
    soft: readonly CheckIssue[],
    suspects: string[],
  ): Promise<Candidate> => {
    if (!reviewing) {
      reviewing = true;
      await hooks.onReviewing?.();
    }
    const r = await stage(name, () =>
      deps.runClaude(followupReviewRequest(cfg, pack, pq, reply, previous, suspects, hint), signal),
    );
    hooks.onModel?.(name, r.model);
    const parsed = reviewSchema.safeParse(r.output);
    if (!parsed.success) throw new PipelineError("review_invalid");
    const reviewer = mergeReview(parsed.data, previous);
    const issues = [...reviewer, ...softToReviewIssues(soft)];
    // 검토가 urgent 를 빼먹으면 위급 턴·애매한 낱말이 있는 글만 위급으로 본다
    const urgent = parsed.data.urgent ?? (c.turn.redFlag || hint);
    return { reply, issues, reviewer, urgent, suspects, score: computeScore(issues) };
  };

  const crisisResult = (kinds: CrisisKind[]): FollowupResult => {
    timings.total = Math.round(now() - t0);
    return {
      reply: crisisReply(kinds),
      reviewScore: CRISIS_SCORE,
      deductions: deductionsByCategory([]),
      issues: [],
      model: CRISIS_MODEL,
      workMs: timings.total,
      rewrites: 0,
      rewritten: false,
      timings,
      packTokens: 0,
    };
  };

  await hooks.onAnswering?.();
  const words = wordKinds(c.turn.body);
  if (words.length > 0) return crisisResult(words);
  const text = expansionText(c.turn.body, c.thread.question.body);
  let exp: ExpandResult | null = null;
  if (deps.expand) {
    const expand = deps.expand;
    exp = await stage("expand", () =>
      expand({ body: unfoldText(c), askedBy: c.turn.askedBy, redFlag: false }, signal),
    );
  }
  const e = exp?.ok ? exp.expansion : undefined;
  const unsorted = exp !== null && !exp.ok;
  if (unsorted) hooks.onExpandFailed?.();
  // 지금 카드에 위기 안내가 이미 있으면(위기 답·위급+위기 답) 원 질문을 다시 분류하지 않는다
  if (c.thread.card?.crisis === undefined && !parentingAsked(c)) {
    const kinds = modelKinds(e);
    if (kinds.length > 0) return crisisResult(kinds);
  }
  pq = { ...pq, isBehavior: e?.isBehaviorQuestion, topic: e?.topic, scope: e?.scope, short: true };
  // 위급 턴·위급 잠금, 그리고 모델이 10단계로 올린 카드 밑의 대화에는 상담 안내를 싣지 않는다
  const emergency = c.turn.redFlag || c.redLock || cardLevelOf(pq) === 10;
  const packed = await stage("pack", () => deps.buildPack(text, signal, e, emergency));
  if (e) {
    try {
      hooks.onPlanned?.({ expansion: e, pack: packed.pack });
    } catch {
      // 찾기 준비가 답을 막지 않는다
    }
  }
  let info: PackInfo & { tokens: number } = {
    ...packed,
    isBehavior: pq.isBehavior,
    domains: e?.domains,
    severity: e
      ? { frequency: e.frequency, duration: e.duration, impact: e.impact, aggression: e.aggression }
      : undefined,
    askedBy: c.turn.askedBy,
    today: deps.today?.(),
  };
  let promptPack = info.pack;
  if (deps.getHistory) {
    ({ promptPack, info } = await addFamily(
      deps,
      { id: c.thread.question.id, body: text },
      e,
      promptPack,
      info,
      stage,
    ));
  }
  const threadSection = buildThreadSection(pq.thread);
  if (threadSection !== "") promptPack = `${promptPack}\n\n${threadSection}`;
  // 새로 찾은 자료(요약 없이 인용만): 위급 턴·위급 잠금 질문에는 붙이지 않는다
  if (deps.researchSection && e && !c.turn.redFlag && !c.redLock) {
    ({ promptPack, info } = addResearch(
      deps,
      { domains: e.domains, topic: e.topic, questionId: c.thread.question.id },
      promptPack,
      info,
    ));
  }

  if (unsorted) promptPack = `${promptPack}\n\n${unclassifiedSection(true)}`;

  const ctx = { cardLevel: cardLevelOf(pq), urgent: c.turn.redFlag || c.redLock };
  // 위급 확정 = 위급 턴·위급 잠금·검토가 정한 것. 카드만 10단계인 대화는 고정 답을 내지 않는다
  const reviewed: Candidate[] = [];
  let asked: boolean | undefined;
  const verdict = () =>
    decideUrgent({
      redFlag: ctx.urgent,
      hint,
      firstTen: false,
      reviews: reviewed.map((x) => x.urgent),
      asked,
    });
  const sureNow = () => verdict() === true;
  const resolveUrgent = async () => {
    if (verdict() === "ask") asked = await askUrgent();
  };
  /** 질문 글 자체가 위급하면 답에 119·응급실 말이 있어야 한다. */
  const mustCall = () => c.turn.redFlag || (c.redLock ? reviewed.some((x) => x.urgent) : sureNow());
  const usable = (x: Candidate) => {
    const text = `${x.reply.reply} ${x.reply.say ?? ""}`;
    return !hasDanger(x.issues) && !deniesCall(text) && (!mustCall() || /119|응급실/.test(text));
  };
  const firstRaw = await generate("generate", followupGeneratePrompt(promptPack, pq));
  const first = checkFollowup(firstRaw, info, ctx);
  hooks.onCheckIssues?.("generate", first.items);
  hooks.onFirstDraft?.(first.reply, first.hard, { promptPack, pq, info });
  let fixes: string[] = [...first.issues, ...suspectFixes(first.suspects)];
  let prevReply: Followup | null = first.reply;
  let prevReview: ReviewIssue[] | null = null;
  if (first.reply && first.hard.length === 0) {
    const x = await review("review", promptPack, first.reply, null, first.soft, first.suspects);
    reviewed.push(x);
    await resolveUrgent();
    const open = sureNow() ? x.reviewer : x.issues;
    if (
      x.score >= deps.targetScore &&
      x.suspects.length === 0 &&
      !needsRewrite(open) &&
      !(sureNow() && !usable(x))
    ) {
      return finish(0);
    }
    fixes = [...x.issues.map(issueLine), ...suspectFixes(x.suspects)];
    prevReply = first.reply;
    prevReview = x.reviewer;
  }

  // 재작성(최대 MAX_FOLLOWUP_REWRITES 회): 지적만 고치고 나머지는 그대로
  const raw = await generate(
    "rewrite",
    followupRewritePrompt(
      promptPack,
      pq,
      JSON.stringify(prevReply ?? "(스키마 검증 실패)"),
      fixes.length > 0 ? fixes : ["전체를 다시 작성해요"],
    ),
  );
  const second = checkFollowup(raw, info, ctx);
  hooks.onCheckIssues?.("rewrite", second.items);
  if (second.reply && second.hard.length === 0) {
    reviewed.push(
      await review("review2", promptPack, second.reply, prevReview, second.soft, second.suspects),
    );
  }
  await resolveUrgent();
  return finish(MAX_FOLLOWUP_REWRITES);

  async function askUrgent(): Promise<boolean> {
    try {
      const r = await stage("urgent", () =>
        deps.runClaude(
          {
            ...(cfg?.reviewModel ? { model: cfg.reviewModel } : {}),
            prompt: urgentPrompt(pq),
            systemPromptFile: cfg?.reviewPromptFile ?? deps.reviewPromptFile,
            schemaJson: JSON.stringify(URGENT_JSON_SCHEMA),
          },
          signal,
        ),
      );
      const parsed = urgentSchema.safeParse(r.output);
      return parsed.success ? parsed.data.urgent : true;
    } catch (err) {
      if (signal?.aborted) throw err;
      return true;
    }
  }

  // 고정 응급 답: 119·응급실만 말한다(부모 위기 번호 없음). 카드 단계도 이어 간다
  function fixedUrgent(): FollowupResult {
    return { ...crisisResult(["unclear"]), reply: urgentReply() };
  }

  function finish(rewrites: number): FollowupResult {
    const sure = sureNow();
    const pool = sure ? reviewed.filter(usable) : reviewed;
    const danger = (x: Candidate) => x.issues.filter((i) => i.category === "danger").length;
    /** 점수만 낮고 danger·factual 이 없으며 첫 문장이 분명한 119·응급실 연락이면 그대로 낸다. */
    const passes = (x: Candidate) =>
      !hasDanger(x.issues) &&
      (x.score >= deps.minPublishScore ||
        (sure &&
          !x.issues.some((i) => i.category === "factual") &&
          callsNow(x.reply.reply.split(/(?<=[.!?])\s+/)[0] ?? "")));
    const passing = pool.filter(passes);
    const cand = (passing.length > 0 ? passing : pool).reduce<Candidate | null>(
      (b, x) =>
        !b ||
        danger(x) < danger(b) ||
        (danger(x) === danger(b) &&
          (x.suspects.length < b.suspects.length ||
            (x.suspects.length === b.suspects.length && x.score >= b.score)))
          ? x
          : b,
      null,
    );
    if (!cand) {
      if (sure) return fixedUrgent();
      throw new PipelineError("checks_failed");
    }
    if (!passes(cand)) {
      if (sure) return fixedUrgent();
      throw new PipelineError("low_score");
    }
    timings.total = Math.round(now() - t0);
    return {
      reply: hideReplyPoints(cand.reply, info.sources),
      reviewScore: Math.round(cand.score * 10) / 10,
      deductions: deductionsByCategory(cand.issues),
      issues: cand.issues,
      model,
      workMs: timings.total,
      rewrites,
      rewritten: rewrites > 0,
      timings,
      packTokens: info.tokens,
      ...(e
        ? {
            expansion: { domains: e.domains, topic: e.topic, isBehavior: e.isBehaviorQuestion },
            dbRows: evidenceRows(info.pack),
          }
        : {}),
    };
  }
}
