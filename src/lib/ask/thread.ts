// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 대화(T-Q5·T-CX1) 화면이 쓰는 순수 계산: 대화 줄기 순서·입력 잠금 종류·한도·위급 여부·카드 갱신 전후 단계·새 질문 초안. 화면과 시험이 같이 쓴다.
import { ASK_TURN_MAX, type Answer } from "../../../shared/ask-schema";
import type { Revision } from "../../../shared/research-view.ts";
import type { AskDetail, AskTurn, AskVoteItem } from "./api";

/** 집 PC가 일하는 중인 짧은 답 단계(턴 status). */
const REPLY_ACTIVE = ["pending", "claimed", "answering", "reviewing"] as const;

export const isReplyActive = (t: Pick<AskTurn, "status">): boolean =>
  (REPLY_ACTIVE as readonly string[]).includes(t.status);

/** 카드 단계가 도는 중인 턴(짧은 답은 끝났거나 필요 없음). */
export const isCardActive = (t: Pick<AskTurn, "status" | "cardStatus">): boolean =>
  t.status === "done" && t.cardStatus === "pending";

/** 입력 잠금 종류. 우선순위는 first > reply > card > limit. */
export type LockKind = "first" | "failed" | "reply" | "card" | "limit";

/**
 * 입력 잠금 종류. first = 질문이 아직 done 이 아님, failed = 질문이 실패함(새 질문으로 물어야 한다), reply = 짧은 답을 만드는 중, card = 카드를 다시 정리하는 중,
 * limit = 이어서 묻기 10번을 다 씀, null = 잠금 없음. 위급 신호가 있는 글은 어떤 잠금에서도 보낼 수 있다(화면이 가른다).
 * 서버가 threadActive 를 켰는데 턴 목록에서 이유를 못 찾으면(낡은 목록) reply 로 둔다.
 */
export function lockKind(
  d: Pick<AskDetail, "status" | "turns" | "threadActive" | "turnsUsed">,
): LockKind | null {
  if (d.status === "failed") return "failed";
  if (d.status !== "done") return "first";
  if (d.turns.some(isReplyActive)) return "reply";
  if (d.turns.some(isCardActive)) return "card";
  if (d.threadActive) return "reply";
  return turnLimitReached(d) ? "limit" : null;
}

/** 위급이 아닌 턴 수가 한도(10번)에 이르렀는가. */
export const turnLimitReached = (d: Pick<AskDetail, "turnsUsed">): boolean =>
  d.turnsUsed >= ASK_TURN_MAX;

/** 위급 턴의 카드를 끝내 만들지 못했는가(홈의 위급 미처리와 같은 뜻 — 정상 종료로 다루지 않는다). */
export const hasRedCardFailed = (d: Pick<AskDetail, "turns">): boolean =>
  d.turns.some((t) => t.redFlag && t.cardStatus === "failed");

/** 위급 질문인가: 질문 자체가 위급이거나, 위급 잠금이 켜졌거나, 위급 턴의 카드를 못 만들었다. */
export const isUrgent = (d: Pick<AskDetail, "redFlag" | "redLock" | "turns">): boolean =>
  d.redFlag || d.redLock || hasRedCardFailed(d);

/** 지금 답이 위기 안내뿐인가(표·공유·자료 캡슐이 없다). */
export const isCrisisAnswer = (d: Pick<AskDetail, "answer">): boolean =>
  d.answer?.answer.kind === "crisis";

/** 「양육 질문으로 답 받기」를 보일 수 있는가: 위기 안내 답, 위급 잠금 없음, 카드 갱신·이어 묻기 횟수가 남음. */
export const canAskAsParenting = (
  d: Pick<AskDetail, "answer" | "redFlag" | "redLock" | "cardUpdates" | "turnsUsed">,
): boolean =>
  isCrisisAnswer(d) && !d.redFlag && !d.redLock && !cardLimitReached(d) && !turnLimitReached(d);

/** 지금 답에 대한 표만(다시 답변 전의 표는 이전 답에 대한 것이라 뺀다). */
export function currentVotes(
  detail: Pick<AskDetail, "answer" | "history" | "votes">,
): AskVoteItem[] {
  const since = detail.answer?.createdAt;
  if (detail.history.length === 0 || since === undefined) return detail.votes;
  return detail.votes.filter((v) => v.updatedAt >= since);
}

/**
 * 지금 답의 번호. 이력(history)은 서버가 못 읽는 항목을 빼서 번호가 건너뛸 수 있으므로 길이가 아니라 번호로 센다:
 * max(이력 번호 최댓값, 완료된 턴이 만든 카드 번호 최댓값 - 1) + 1. 카드 순서·카드 소유 턴·단계 변화가 모두 이 번호를 쓴다.
 */
export function currentNo(d: Pick<AskDetail, "history" | "turns">): number {
  const hist = d.history.reduce((m, h) => Math.max(m, h.version), 0);
  const made = d.turns.reduce(
    (m, t) =>
      t.cardStatus === "done" && t.cardVersion !== null ? Math.max(m, t.cardVersion - 1) : m,
    0,
  );
  return Math.max(hist, made) + 1;
}

/** 카드 갱신 횟수가 한도에 이르렀는가(다시 답변 막힘). */
export const cardLimitReached = (d: Pick<AskDetail, "cardUpdates">): boolean =>
  d.cardUpdates.used >= d.cardUpdates.max;

/**
 * 이 턴이 카드를 새로 만들었을 때의 단계 변화. 카드 번호(cardVersion = 이 턴이 만든 카드의 번호)로 이력(history)에서 앞뒤 카드를 찾는다:
 * 앞 카드 = 번호 cardVersion-1, 새 카드 = 번호 cardVersion(이력에 없으면 지금 카드 = answer).
 * cardVersion 이 없으면 가장 최근 갱신으로 보고 「이력의 마지막 단계 → 지금 단계」로 본다.
 * 카드를 갱신하지 않았으면 null. 단계가 없는 카드(행동 질문이 아님)는 숫자를 null 로 둔다.
 */
export function cardChange(
  d: Pick<AskDetail, "history" | "answer" | "turns">,
  turn: Pick<AskTurn, "id" | "cardStatus" | "cardVersion">,
): { from: number | null; to: number | null } | null {
  if (turn.cardStatus !== "done") return null;
  const levelOfHistory = (version: number): number | null => {
    const h = d.history.find((x) => x.version === version);
    return h && h.answer.kind !== "crisis" ? (h.level ?? h.answer.level) : null;
  };
  const now =
    d.answer && d.answer.answer.kind !== "crisis"
      ? (d.answer.level ?? d.answer.answer.level)
      : null;
  const last = d.history.at(-1);
  const v = turn.cardVersion;
  if (v === null) {
    const latestDone = [...d.turns].reverse().find((t) => t.cardStatus === "done");
    if (latestDone?.id !== turn.id || last === undefined) return null;
    return { from: levelOfHistory(last.version), to: now };
  }
  const from = levelOfHistory(v - 1);
  const to = v >= currentNo(d) ? now : levelOfHistory(v);
  return { from, to };
}

/** 한도 뒤 「새 질문으로 이어가기」: 원 질문 링크를 붙인 새 질문 초안. */
export function continueDraft(questionId: number, origin: string): string {
  return `이어서 물어요 (이전 질문: ${origin}/ask/${String(questionId)})\n`;
}

/** 의견과 함께 보내는 「보고 있던 답의 판」. 1판도 싣는다(빠지면 서버가 지금 판으로 적는다). */
export function versionSeen(d: Pick<AskDetail, "history" | "turns">): { version: number } {
  return { version: currentNo(d) };
}

/** 대화 줄기에 놓이는 답 카드 하나. no = 몇 번째 답(이력은 history[].version, 지금 답은 currentNo). */
export interface ThreadCard {
  no: number;
  level: number;
  answer: Answer;
  createdAt: string;
  current: boolean;
  reviewScore: number | null;
  /** 찾은 자료로 고친 답이면(T-K5) 머리줄·바뀐 줄·출처. */
  revision?: Revision | undefined;
}

/** 모든 카드(이력 + 지금 답)를 번호 순서로. */
export function cardsOf(
  d: Pick<AskDetail, "history" | "answer" | "turns" | "revisions">,
): ThreadCard[] {
  const cards: ThreadCard[] = d.history.map((h) => ({
    no: h.version,
    level: h.level ?? h.answer.level,
    answer: h.answer,
    createdAt: h.createdAt,
    current: false,
    reviewScore: null,
  }));
  if (d.answer)
    cards.push({
      no: currentNo(d),
      level: d.answer.level ?? d.answer.answer.level,
      answer: d.answer.answer,
      createdAt: d.answer.createdAt,
      current: true,
      reviewScore: d.answer.reviewScore ?? null,
    });
  const revised = new Map((d.revisions ?? []).map((r) => [r.version, r]));
  return cards
    .map((c) => (revised.has(c.no) ? { ...c, revision: revised.get(c.no) } : c))
    .sort((a, b) => a.no - b.no);
}

export type ThreadItem =
  | { kind: "origin"; id: number }
  | { kind: "question" }
  | {
      kind: "card";
      card: ThreadCard;
      prev: ThreadCard | null;
      /** 카드를 다시 만드는 중인 지금 카드 */
      redo: boolean;
      /** 아래에 더 새 답 카드가 실제로 있는가(다시 답변 중이라 아직 없으면 false) */
      newer: boolean;
    }
  | { kind: "turn"; turn: AskTurn; change: { from: number | null; to: number | null } | null }
  | { kind: "waiting" }
  | { kind: "failed" }
  | { kind: "noAnswer" }
  | { kind: "votes" }
  | { kind: "research" }
  | { kind: "offline" }
  | { kind: "limit" }
  | { kind: "count" };

/** 줄기의 본문 항목(꼬리 안내가 아닌 것). 처음 자리와 「내가 보낸 글」 따라가기가 마지막 본문 항목을 쓴다. */
export const isBodyItem = (i: ThreadItem): boolean =>
  i.kind === "card" ||
  i.kind === "turn" ||
  i.kind === "waiting" ||
  i.kind === "failed" ||
  i.kind === "question";

/**
 * 대화 줄기의 순서(설계 §3). 모든 카드는 정확히 한 번 나온다.
 * 어떤 턴이 만든 카드(cardVersion, 없으면 cardChange 와 같은 규칙으로 가장 최근 갱신)는 그 턴 바로 아래에 두고,
 * 어떤 턴도 만들지 않은 카드(1번째 답·옛 방식의 다시 답변)는 턴보다 앞에 번호 순서로 둔다.
 */
export function threadItems(d: AskDetail): ThreadItem[] {
  const cards = cardsOf(d);
  const byNo = new Map(cards.map((c) => [c.no, c]));
  const turns = [...d.turns].sort((a, b) => a.seq - b.seq);
  const latestDone = [...turns].reverse().find((t) => t.cardStatus === "done");
  const owner = new Map<number, number>(); // 카드 번호 -> 만든 턴 id
  // 고친 카드는 서버가 정한 턴 아래에 둔다(없으면 턴보다 앞). 턴의 갱신 카드로 다시 잡지 않는다
  const revisedNos = new Set<number>();
  for (const c of cards) {
    const after = c.revision?.afterTurnId;
    if (c.revision) revisedNos.add(c.no);
    if (after !== undefined && after !== null && turns.some((t) => t.id === after))
      owner.set(c.no, after);
  }
  for (const t of turns) {
    if (t.cardStatus !== "done") continue;
    const no =
      t.cardVersion ??
      (t.id === latestDone?.id && d.history.length > 0 && d.answer ? currentNo(d) : null);
    if (no !== null && byNo.has(no) && !owner.has(no) && !revisedNos.has(no)) owner.set(no, t.id);
  }
  const redo = d.turns.some(isCardActive);
  const cardItem = (c: ThreadCard): ThreadItem => ({
    kind: "card",
    card: c,
    prev: byNo.get(c.no - 1) ?? null,
    redo: redo && c.current,
    newer: cards.some((x) => x.no > c.no),
  });
  const items: ThreadItem[] = [];
  if (d.originQuestionId !== null) items.push({ kind: "origin", id: d.originQuestionId });
  items.push({ kind: "question" });
  for (const c of cards) if (!owner.has(c.no)) items.push(cardItem(c));
  for (const t of turns) {
    items.push({ kind: "turn", turn: t, change: cardChange(d, t) });
    for (const [no, id] of [...owner].sort(([a], [b]) => a - b)) {
      const c = byNo.get(no);
      if (id === t.id && c) items.push(cardItem(c));
    }
  }
  if (d.status === "failed") items.push({ kind: "failed" });
  else if (d.status !== "done") items.push({ kind: "waiting" });
  else {
    if (!d.answer) items.push({ kind: "noAnswer" });
    else if (!isCrisisAnswer(d)) items.push({ kind: "votes" });
    if (d.research && !isUrgent(d)) items.push({ kind: "research" });
    if (!d.workerOnline) items.push({ kind: "offline" });
    if (turnLimitReached(d)) items.push({ kind: "limit" });
    items.push({ kind: "count" });
  }
  return items;
}

const actionsOf = (a: Answer): string[] => a.tryNow.map((t) => t.action);

/** 앞 답과 지금 답 비교: 단계 앞뒤와 「지금 해 볼 것」 앞뒤(새로 생긴 줄은 isNew). 행동 질문이 아닌 답이 끼면 null. */
export function compareCards(
  prev: Pick<ThreadCard, "level" | "answer">,
  cur: Pick<ThreadCard, "level" | "answer">,
): {
  from: number;
  to: number;
  before: string[];
  after: { text: string; isNew: boolean }[];
} | null {
  if (prev.answer.kind !== "behavior" || cur.answer.kind !== "behavior") return null;
  const before = actionsOf(prev.answer);
  return {
    from: prev.level,
    to: cur.level,
    before,
    after: actionsOf(cur.answer).map((text) => ({ text, isNew: !before.includes(text) })),
  };
}
