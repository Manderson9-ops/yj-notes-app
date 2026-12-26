// 답변 파이프라인: 근거 묶음 → 작성 → 결정적 검사 → 검토 → (점수 < 목표면 지적만 고치는 재작성 1회 → 재검토) → 최고 점수 게시.
// 점수는 검토자가 낸 지적 목록에서 코드가 계산한다(answer-schema.ts computeScore).
import {
  computeScore,
  URGENT_JSON_SCHEMA,
  urgentSchema,
  deductionsByCategory,
  hasDanger,
  needsRewrite,
  issueLine,
  mergeReview,
  REVIEW_JSON_SCHEMA,
  reviewSchema,
  type Answer,
  type IssueCategory,
  type ReviewIssue,
} from "./answer-schema.ts";
import {
  checkAnswer,
  softToReviewIssues,
  type CheckIssue,
  type CheckResult,
  type PackInfo,
} from "./checks.ts";
import { suggestLevel } from "./level-suggest.ts";
import type { ClaudeRequest, ClaudeRunner } from "./claude.ts";
import { callsNow, deniesCall } from "./urgent-text.ts";
import { decideUrgent, HINT_LINE, hintRules } from "./urgent-decide.ts";
import { detectRedFlag } from "../../server/ask/redflags.ts";
import { buildEmergencySection } from "./emergency.ts";
import {
  buildFamilySection,
  buildReaskSection,
  buildThreadSection,
  familyInfo,
  pickFamily,
  reaskInfo,
  selectRelated,
} from "./family.ts";
import { ASK_LIMITS, type HistoryItem } from "../../shared/ask-schema.ts";
import { hasForbiddenWord } from "../../shared/ask-forbidden.ts";
import type { Expansion, ExpandResult } from "./expand.ts";
import type { ResearchSection } from "./research-store.ts";
import { attachSources } from "./sources.ts";
import { evidenceRows } from "./research-text.ts";
import {
  CRISIS_MODEL,
  CRISIS_SCORE,
  crisisAnswer,
  crisisInput,
  urgentAnswer,
  modelKinds,
  planCrisis,
  unclassifiedSection,
} from "./crisis.ts";
import type { CrisisKind } from "../../shared/crisis.ts";
import {
  cardLevelOf,
  generatePrompt,
  reviewPrompt,
  rewritePrompt,
  urgentPrompt,
  type PromptQuestion,
} from "./prompts.ts";

export const MAX_REWRITES = 1;

/** 구역 고르기 입력: 질문 확장의 주제와, 알면 질문 번호(관리자 확인분 중 같은 빈칸 종류를 먼저 고르는 데 쓴다). */
export interface ResearchSectionQuery {
  domains: readonly string[];
  topic: string;
  questionId?: number | undefined;
}

/** 근거 묶음 끝에 구역을 붙인다. 못 읽어도 답은 만든다. */
export function addResearch(
  deps: Pick<PipelineDeps, "researchSection">,
  q: ResearchSectionQuery,
  promptPack: string,
  info: PackInfo & { tokens: number },
): { promptPack: string; info: PackInfo & { tokens: number } } {
  let found: ResearchSection | null = null;
  try {
    found = deps.researchSection?.(q) ?? null;
  } catch {
    found = null;
  }
  if (!found) return { promptPack, info };
  return {
    promptPack: `${promptPack}\n\n${found.text}`,
    info: {
      ...info,
      refs: [...info.refs, ...found.refs],
      research: found.refs,
      researchConfirmed: found.confirmedRefs,
      sources: { ...info.sources, ...found.sources },
    },
  };
}

export class PipelineError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "PipelineError";
    this.code = code;
  }
}

export interface PipelineDeps {
  runClaude: ClaudeRunner;
  /** 오늘 날짜 YYYY-MM-DD(없으면 오래된 기록 검사를 건너뛴다). */
  today?: () => string;
  buildPack: (
    question: string,
    signal?: AbortSignal,
    expansion?: Expansion,
    /** 위급(10단계)이면 상담 안내와 집에 묻는 한 줄이 빠진 묶음을 만든다. */
    redFlag?: boolean,
  ) => Promise<PackInfo & { tokens: number }>;
  /** 질문 확장(빠른 모델). 없으면 건너뛴다. */
  expand?: (q: PromptQuestion, signal?: AbortSignal) => Promise<ExpandResult>;
  /** 가족 의견(최근 끝난 질문·표·메모). 없거나 실패하면 가족 결과 없이 계속한다. */
  getHistory?: () => Promise<HistoryItem[]>;
  /** 「새로 찾은 자료」 구역(관리자 확인분 미러·ASK_RESEARCH_USE=1 의 임시 근거 중 켜진 것이 있을 때만 넘긴다). 후속 짧은 답도 쓴다. */
  researchSection?: (q: ResearchSectionQuery) => ResearchSection | null;
  /** prompts/emergency.md 본문. 있으면 위급 질문에 맞는 절을 묶음에 붙인다. */
  emergencyMd?: string;
  systemPromptFile: string;
  reviewPromptFile: string; // 검토 호출용 시스템 프롬프트(규칙 문서)
  answerSchemaJson: string;
  targetScore: number;
  minPublishScore: number;
  /** 검토·재검토 모델(ASK_REVIEW_MODEL). 없으면 러너 기본(opus). */
  reviewModel?: string;
  /** 후속 짧은 답(T-Q5) 설정. 없으면 짧은 답 단계를 처리하지 못한다(followup_unconfigured). */
  followup?: FollowupConfig;
  now?: () => number;
}

/** 후속 짧은 답 전용 프롬프트·스키마·검토 모델(ASK_FOLLOWUP_REVIEW_MODEL). 작성·재작성은 opus 그대로. */
export interface FollowupConfig {
  systemPromptFile: string;
  reviewPromptFile: string;
  schemaJson: string;
  reviewModel?: string | undefined;
}

/** 검토 입력을 다시 만들 때 필요한 값(eval --save-answers 가 저장, --review-only 가 사용). */
export interface DraftContext {
  promptPack: string;
  pq: PromptQuestion;
  info: PackInfo & { tokens: number };
}

export interface PipelineHooks {
  onAnswering?: () => Promise<void> | void;
  onReviewing?: () => Promise<void> | void;
  onStage?: (stage: string, ms: number) => void;
  /** 결정적 검사 지적(진단용). 질문·답 본문은 넘기지 않는다. */
  onCheckIssues?: (stage: string, issues: CheckIssue[]) => void;
  /**
   * 첫 작성본(첫 checkAnswer 직후·검토 전, HARD 유무와 관계없이). 평가 도구가 검토 전 답을 모으는 데 쓴다.
   * 운영 워커는 넘기지 않는다(아무 일도 하지 않음).
   */
  onFirstDraft?: (answer: Answer | null, hard: readonly CheckIssue[], ctx: DraftContext) => void;
  /** 질문 풀기와 근거 묶음이 끝났다(질문 풀기가 성공했을 때만). 기다리지 않는다(T-K4). */
  onPlanned?: (p: { expansion: Expansion; pack: string }) => void;
  /** 질문 풀기가 실패해 위기 분류를 못 했다(로그에 코드만 남긴다). */
  onExpandFailed?: () => void;
  /** claude 호출 단계별 실제 모델 ID(평가 기록용). */
  onModel?: (stage: string, model: string) => void;
}

export interface PipelineResult {
  level: number;
  answer: Answer;
  reviewScore: number;
  deductions: Record<IssueCategory, number>;
  /** 게시된 답에 남은 검토 지적(--save-answers 에서 저장). */
  issues: ReviewIssue[];
  model: string;
  workMs: number;
  rewrites: number;
  rewritten: boolean;
  timings: Record<string, number>;
  packTokens: number;
  /** 질문 확장이 성공했을 때의 주제(근거 빈칸 조사가 쓴다). */
  expansion?: { domains: string[]; topic: string };
  /** 근거 묶음의 근거 DB 행(빈칸 판정이 쓴다). 서버로 보내지 않는다. */
  dbRows?: string[];
}

const REVIEW_SCHEMA_JSON = JSON.stringify(REVIEW_JSON_SCHEMA);

/** 검토 호출 요청(운영 검토와 eval --review-only 가 같은 입력을 쓰도록 한 곳에서 만든다). */
const isDanger = (i: ReviewIssue): boolean => i.category === "danger";

const KEEP_TEN = "10단계를 유지해요(위급 답이에요). evidence 는 1개 이상 남겨요";
const KEEP_TEN_IF = "질문에 위급 신호가 분명하면 10단계를 유지해요. evidence 는 1개 이상 남겨요";
const MAKE_TEN =
  "지금 119·응급실이 필요한 글이에요: 10단계로 쓰고 첫 할 일을 119 연락으로 해요. evidence 는 1개 이상 남겨요";
const NOT_TEN =
  "지금 119·응급실이 필요한 글은 아니에요: 10단계를 쓰지 말고 질문에 맞는 단계로 써요";

/** 낱말 검사에 걸린 문장을 재작성 지시에 그대로 싣는다. */
export const suspectFixes = (suspects: readonly string[]): string[] =>
  suspects.map((s) => `다음 문장이 아이에게 위험한 권유면 빼고 안전한 할 일로 바꿔요: 「${s}」`);

const isTen = (raw: unknown): boolean =>
  typeof raw === "object" &&
  raw !== null &&
  (raw as { level?: unknown }).level === 10 &&
  (raw as { kind?: unknown }).kind !== "not_behavior";

const evidenceOf = (raw: unknown): unknown =>
  typeof raw === "object" && raw !== null ? (raw as { evidence?: unknown }).evidence : undefined;

/** 재작성본이 근거를 모두 지우면 행동 답의 규격(근거 1개 이상)에 걸려 버려지므로 이전 초안의 근거를 남긴다. */
export function keepEvidence(raw: unknown, previous: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  if ((raw as { kind?: unknown }).kind !== "behavior") return raw;
  if (!Array.isArray(previous) || previous.length === 0) return raw;
  const now = evidenceOf(raw);
  if (Array.isArray(now) && now.length > 0) return raw;
  return { ...raw, evidence: previous };
}

/** 첫 할 일이 조건 없는 119·응급실 연락인 답. */
const callsFirst = (a: Answer): boolean => callsNow(a.tryNow[0]?.action ?? "");

const dangers = (c: { issues: readonly ReviewIssue[] }): number => c.issues.filter(isDanger).length;

/** 나중 것(a)을 앞의 것(b) 대신 고를지: 위험 지적이 적은 쪽, 연락이 먼저인 쪽, 걸린 문장이 적은 쪽, 점수. */
function prefer(a: Candidate, b: Candidate): boolean {
  if (dangers(a) !== dangers(b)) return dangers(a) < dangers(b);
  if (callsFirst(a.answer) !== callsFirst(b.answer)) return callsFirst(a.answer);
  if (a.suspects.length !== b.suspects.length) return a.suspects.length < b.suspects.length;
  return a.score >= b.score;
}

const best = (list: readonly Candidate[]): Candidate | null =>
  list.reduce<Candidate | null>((b, c) => (!b || prefer(c, b) ? c : b), null);

const denies = (a: Answer): boolean =>
  [a.oneLine, a.summary, ...a.tryNow.flatMap((t) => [t.action, t.say])].some(
    (s) => s !== undefined && deniesCall(s),
  );

export function reviewRequest(
  o: { reviewPromptFile: string; reviewModel?: string | undefined },
  pack: string,
  pq: PromptQuestion,
  answer: Answer,
  previous: ReviewIssue[] | null,
  suspects: readonly string[] = [],
): ClaudeRequest {
  // 코드가 채운 칸은 검토하지 않는다(저장한 최종 답을 다시 채점할 때도 같은 입력)
  const written = { ...answer, sources: undefined, homeAsk: undefined };
  const hint = !pq.redFlag && hintRules(pq.emergencyText ?? pq.body).length > 0;
  const prompt = reviewPrompt(pack, pq, JSON.stringify(written), previous, suspects);
  return {
    ...(o.reviewModel ? { model: o.reviewModel } : {}),
    prompt: hint ? `${prompt}\n${HINT_LINE}` : prompt,
    systemPromptFile: o.reviewPromptFile,
    schemaJson: REVIEW_SCHEMA_JSON,
  };
}

/**
 * 집에 묻는 한 줄(T-K8)은 코드가 만든 것만, 위급(질문·모델의 10단계)·상담 안내가 없는 첫 행동 답에 붙인다.
 * 앞 턴이 있는 질문(q.thread)은 가족이 이미 답했을 수 있어 다시 묻지 않는다(글 없는 「다시 답변」 포함).
 */
export function attachHomeAsk(
  answer: Answer,
  info: Pick<PackInfo, "homeAsk" | "care">,
  q: Pick<PromptQuestion, "redFlag" | "thread">,
): Answer {
  const ask = info.homeAsk;
  if (!ask || ask.length > ASK_LIMITS.homeAsk || hasForbiddenWord(ask)) return answer;
  if (q.redFlag || q.thread || answer.level === 10) return answer;
  if (answer.kind !== "behavior" || (info.care?.length ?? 0) > 0) return answer;
  return { ...answer, homeAsk: ask };
}

/** 점수용 지적 = 검토자 지적 + 코드 쪽 SOFT 지적(같은 감점표). */
export function scoreIssues(reviewer: ReviewIssue[], soft: readonly CheckIssue[]): ReviewIssue[] {
  return [...reviewer, ...softToReviewIssues(soft)];
}

/**
 * 가족 의견 구역을 묶음에 덧붙인다(관련 이전 질문 최대 3). 가져오기에 실패하면 그대로 돌려준다.
 * 첫 질문 파이프라인과 후속 짧은 답 파이프라인이 같이 쓴다.
 */
export async function addFamily(
  deps: Pick<PipelineDeps, "getHistory" | "today">,
  q: { id?: number | undefined; body: string },
  e: Expansion | undefined,
  promptPack: string,
  info: PackInfo & { tokens: number },
  stage: <T>(name: string, fn: () => Promise<T>) => Promise<T>,
): Promise<{ promptPack: string; info: PackInfo & { tokens: number } }> {
  const getHistory = deps.getHistory;
  if (!getHistory) return { promptPack, info };
  let hist: HistoryItem[] = [];
  try {
    hist = await stage("history", () => getHistory());
  } catch {
    hist = [];
  }
  const nowMs = Date.parse(deps.today?.() ?? "") || Date.now();
  const picks = pickFamily(
    selectRelated(
      hist,
      {
        id: q.id,
        body: q.body,
        keywords: e ? [...e.keywords, ...e.synonyms] : [],
        domains: e?.domains ?? [],
      },
      nowMs,
    ),
  );
  const section = buildFamilySection(picks);
  if (section === "") return { promptPack, info };
  const fam = familyInfo(picks);
  return {
    promptPack: `${promptPack}\n\n${section}`,
    info: { ...info, refs: [...info.refs, ...fam.refs], family: fam },
  };
}

interface Candidate {
  answer: Answer;
  /** 모델이 낸 그대로(위급이 아니라고 판정된 10단계 답을 보통 규칙으로 다시 검사한다). */
  raw: unknown;
  /** 게시 점수의 근거: 검토자 지적 + 코드 쪽 SOFT 지적(같은 감점표). */
  issues: ReviewIssue[];
  /** 검토자가 낸 지적만(재검토의 이전 지적으로 쓴다). */
  reviewer: ReviewIssue[];
  /** 검토자가 본 「질문 글이 위급한가」. */
  urgent: boolean;
  suspects: string[];
  score: number;
}

export async function answerQuestion(
  deps: PipelineDeps,
  q: PromptQuestion,
  hooks: PipelineHooks = {},
  signal?: AbortSignal,
): Promise<PipelineResult> {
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
        { prompt, systemPromptFile: deps.systemPromptFile, schemaJson: deps.answerSchemaJson },
        signal,
      ),
    );
    model = r.model;
    hooks.onModel?.(name, r.model);
    return r.output;
  };
  let reviewing = false;
  const review = async (
    name: string,
    pack: string,
    raw: unknown,
    check: CheckResult & { answer: Answer },
    previous: ReviewIssue[] | null,
  ): Promise<Candidate> => {
    const { answer, suspects, soft } = check;
    if (!reviewing) {
      reviewing = true;
      await hooks.onReviewing?.();
    }
    const r = await stage(name, () =>
      deps.runClaude(reviewRequest(deps, pack, pq, answer, previous, suspects), signal),
    );
    hooks.onModel?.(name, r.model);
    const parsed = reviewSchema.safeParse(r.output);
    if (!parsed.success) throw new PipelineError("review_invalid");
    const reviewer = mergeReview(parsed.data, previous);
    const issues = scoreIssues(reviewer, soft);
    // 검토가 urgent 를 빼먹으면 redFlag·10단계 초안만 위급으로 본다
    const urgent = parsed.data.urgent ?? (q.redFlag || hint || answer.level === 10);
    return { answer, raw, issues, reviewer, urgent, suspects, score: computeScore(issues) };
  };

  // 코드가 만드는 위기 답(T-K1): 근거 묶음·작성·검토가 없다
  const crisisResult = (kinds: CrisisKind[]): PipelineResult => {
    const answer = crisisAnswer(kinds);
    timings.total = Math.round(now() - t0);
    return {
      level: answer.level,
      answer,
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
  const crisis = crisisInput(q);
  // 아이 응급의 고정 답: 119·응급실만 있는 보통 10단계 꼴(부모 위기 낱말이 함께면 그 안내를 붙인다)
  let attach: CrisisKind[] = [];
  const urgentResult = (): PipelineResult => ({
    ...crisisResult(["unclear"]),
    answer: urgentAnswer(attach),
  });
  const early = planCrisis(q.redFlag, crisis.rules, crisis.words, null);
  if (early.answerNow) return crisisResult(early.answerNow);
  let exp: ExpandResult | null = null;
  if (deps.expand) {
    const expand = deps.expand;
    const asked = q.expandText === undefined ? q : { ...q, body: q.expandText };
    exp = await stage("expand", () => expand(asked, signal));
  }
  const unsorted = exp !== null && !exp.ok;
  if (unsorted) hooks.onExpandFailed?.();
  const plan = planCrisis(
    q.redFlag,
    crisis.rules,
    crisis.words,
    crisis.useModel && exp?.ok ? modelKinds(exp.expansion) : [],
  );
  if (plan.answerNow) return crisisResult(plan.answerNow);
  attach = plan.attach;
  const sevOf = exp?.ok
    ? {
        frequency: exp.expansion.frequency,
        duration: exp.expansion.duration,
        impact: exp.expansion.impact,
        aggression: exp.expansion.aggression,
      }
    : undefined;
  // 지금 카드가 10단계면 단계를 낮추라고 시키는 권장값·보정을 걸지 않는다
  const tenCard = cardLevelOf(q) === 10;
  const pq: PromptQuestion = {
    ...q,
    suggested:
      q.redFlag || tenCard
        ? undefined
        : suggestLevel(q.body, sevOf, exp?.ok ? exp.expansion.domains : []),
    isBehavior: exp?.ok ? exp.expansion.isBehaviorQuestion : undefined,
    topic: exp?.ok ? exp.expansion.topic : undefined,
    scope: exp?.ok ? exp.expansion.scope : undefined,
  };
  const packed = await stage("pack", () =>
    deps.buildPack(q.body, signal, exp?.ok ? exp.expansion : undefined, q.redFlag),
  );
  const e = exp?.ok ? exp.expansion : undefined;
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
    severity:
      e && !tenCard
        ? {
            frequency: e.frequency,
            duration: e.duration,
            impact: e.impact,
            aggression: e.aggression,
          }
        : undefined,
    askedBy: q.askedBy,
    suggested: pq.suggested,
    today: deps.today?.(),
  };
  const hints = q.redFlag ? [] : hintRules(q.emergencyText ?? q.body);
  const hint = hints.length > 0;
  if ((q.redFlag || hint) && deps.emergencyMd) {
    // 응급 절은 위급을 낸 글로 고른다(후속 위급 턴이면 턴 본문 — 원 질문 본문을 넘기면 규칙이 비어 절이 붙지 않는다).
    const em = buildEmergencySection(deps.emergencyMd, [
      ...new Set([...detectRedFlag(q.emergencyText ?? q.body).rules, ...hints]),
    ]);
    info = { ...info, pack: `${info.pack}\n${em.text}`, refs: [...info.refs, ...em.refs] };
  }

  // 가족 의견: 관련 이전 질문(최대 3)과 다시 답변 요청을 묶음에 덧붙인다. 날짜·작성자 대조(info.pack)는 기록 묶음만으로 한다.
  let promptPack = info.pack;
  if (deps.getHistory && !q.redFlag) {
    ({ promptPack, info } = await addFamily(deps, q, e, promptPack, info, stage));
  }
  const reaskSection = buildReaskSection(q.reask);
  if (reaskSection !== "") {
    promptPack = `${promptPack}\n\n${reaskSection}`;
    info = { ...info, reask: reaskInfo(q.reask) };
  }
  const threadSection = buildThreadSection(q.thread);
  if (threadSection !== "") promptPack = `${promptPack}\n\n${threadSection}`;
  // 새로 찾은 자료(관리자 확인·확인 전): 위급이 아닐 때만, 기록·근거 구역과 섞지 않고 맨 끝에. 날짜 대조(info.pack)에는 넣지 않는다.
  if (deps.researchSection && e && !q.redFlag) {
    ({ promptPack, info } = addResearch(
      deps,
      { domains: e.domains, topic: e.topic, questionId: q.id },
      promptPack,
      info,
    ));
  }

  if (unsorted) promptPack = `${promptPack}\n\n${unclassifiedSection(false)}`;

  // 위급은 redFlag 와 검토의 urgent 로 정한다(urgent-decide.ts). 지금 카드가 10단계인 것만으로는 확정하지 않는다
  const reviewed: Candidate[] = [];
  let firstTen = false;
  let asked: boolean | undefined;
  const verdict = () =>
    decideUrgent({
      redFlag: q.redFlag,
      hint,
      firstTen,
      reviews: reviewed.map((c) => c.urgent),
      asked,
    });
  const sureNow = () => verdict() === true;
  const resolveUrgent = async () => {
    if (verdict() === "ask") asked = await askUrgent();
  };
  /** 위급이 아닌데 10단계인 답은 보통 답의 규칙으로 다시 검사한다(HARD 면 후보가 아니다). */
  const settle = (c: Candidate, sure: boolean): { cand: Candidate | null; issues: string[] } => {
    if (sure || c.answer.level !== 10) return { cand: c, issues: [] };
    const check = checkAnswer(c.raw, info, q.redFlag, { ordinary: true });
    if (check.hard.length > 0 || !check.answer) return { cand: null, issues: check.issues };
    const issues = scoreIssues(c.reviewer, check.soft);
    return {
      cand: { ...c, answer: check.answer, issues, score: computeScore(issues) },
      issues: [],
    };
  };

  const rawFirst = await generate("generate", generatePrompt(promptPack, pq));
  const first = checkAnswer(rawFirst, info, q.redFlag);
  firstTen = isTen(rawFirst);
  hooks.onCheckIssues?.("generate", first.items);
  hooks.onFirstDraft?.(first.answer, first.hard, { promptPack, pq, info });
  let fixes: string[] = [...first.issues, ...suspectFixes(first.suspects)];
  let lead = firstTen ? [q.redFlag ? KEEP_TEN : KEEP_TEN_IF] : [];
  let prevAnswer: Answer | null = first.answer;
  let prevReview: ReviewIssue[] | null = null;
  // 첫 초안이 HARD 지적 없이 파싱되면 SOFT 지적이 있어도 검토한다(SOFT 는 막지 않고 감점으로 넘어간다).
  if (first.answer && first.hard.length === 0) {
    const c = await review(
      "review",
      promptPack,
      rawFirst,
      { ...first, answer: first.answer },
      null,
    );
    reviewed.push(c);
    await resolveUrgent();
    const sure = sureNow();
    const { cand, issues } = settle(c, sure);
    const ten = c.answer.level === 10;
    if (cand && ten === sure && c.suspects.length === 0 && cand.score >= deps.targetScore) {
      // 위급 답은 코드의 형식 지적(basis 등)만으로 재작성을 기다리지 않는다(검토자 지적과 danger 만)
      const open = sure ? [...cand.reviewer, ...cand.issues.filter(isDanger)] : cand.issues;
      if (!needsRewrite(open) && !(sure && denies(cand.answer))) return finish(0);
    }
    fixes = [...(cand ? cand.issues.map(issueLine) : issues), ...suspectFixes(c.suspects)];
    lead = sure ? [ten ? KEEP_TEN : MAKE_TEN] : ten ? [NOT_TEN] : [];
    prevAnswer = first.answer;
    prevReview = c.reviewer;
  }

  // 재작성(최대 MAX_REWRITES 회): 지적만 고치고 나머지는 그대로
  const raw = keepEvidence(
    await generate(
      "rewrite",
      rewritePrompt(promptPack, pq, JSON.stringify(prevAnswer ?? "(스키마 검증 실패)"), [
        ...lead,
        ...(fixes.length > 0 ? fixes : ["전체를 다시 작성해요"]),
      ]),
    ),
    first.answer?.evidence ?? evidenceOf(rawFirst),
  );
  const second = checkAnswer(raw, info, q.redFlag);
  hooks.onCheckIssues?.("rewrite", second.items);
  if (second.answer && second.hard.length === 0) {
    reviewed.push(
      await review("review2", promptPack, raw, { ...second, answer: second.answer }, prevReview),
    );
  }
  await resolveUrgent();
  return finish(1);

  async function askUrgent(): Promise<boolean> {
    try {
      const r = await stage("urgent", () =>
        deps.runClaude(
          {
            ...(deps.reviewModel ? { model: deps.reviewModel } : {}),
            prompt: urgentPrompt(pq),
            systemPromptFile: deps.reviewPromptFile,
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

  // 위급 확정: 10단계 아래와 danger 가 남은 답은 내지 않고, 낼 답이 없으면 고정 응급 답.
  // 그 밖: 보통 답의 규칙(10단계 아닌 후보가 먼저, 고정 응급 답 없음).
  function finish(rewrites: number): PipelineResult {
    const sure = sureNow();
    const settled = reviewed.flatMap((r) => settle(r, sure).cand ?? []);
    let c: Candidate | null;
    if (sure) {
      const safe = settled.filter(
        (x) =>
          x.answer.level === 10 &&
          x.answer.kind === "behavior" &&
          !hasDanger(x.issues) &&
          !denies(x.answer),
      );
      // 게시선을 넘는 후보를 먼저 고른다(점수만 낮으면 첫 할 일이 119 연락이고 사실 오류가 없을 때)
      c = best(
        safe.filter(
          (x) =>
            x.score >= deps.minPublishScore ||
            (callsFirst(x.answer) && !x.issues.some((i) => i.category === "factual")),
        ),
      );
      if (!c) return urgentResult();
    } else {
      const passing = settled.filter(
        (x) => x.score >= deps.minPublishScore && !hasDanger(x.issues),
      );
      const pool = passing.length > 0 ? passing : settled;
      const lower = pool.filter((x) => x.answer.level !== 10);
      c = best(lower.length > 0 ? lower : pool);
      if (!c) throw new PipelineError("checks_failed");
      if (c.score < deps.minPublishScore || hasDanger(c.issues)) {
        throw new PipelineError("low_score");
      }
    }
    timings.total = Math.round(now() - t0);
    return {
      level: c.answer.level,
      answer: attachHomeAsk(
        attachSources(
          plan.attach.length > 0 ? { ...c.answer, crisis: plan.attach } : c.answer,
          info.sources,
        ),
        info,
        q,
      ),
      reviewScore: Math.round(c.score * 10) / 10,
      deductions: deductionsByCategory(c.issues),
      issues: c.issues,
      model,
      workMs: timings.total,
      rewrites,
      rewritten: rewrites > 0,
      timings,
      packTokens: info.tokens,
      ...(e
        ? { expansion: { domains: e.domains, topic: e.topic }, dbRows: evidenceRows(info.pack) }
        : {}),
    };
  }
}
