// 첫 답에 통과한 문장만 끼워 넣는다(T-K5 §2-5 의 7). 순수 함수: 잠긴 줄과 가족 기록은 글자까지 첫 답이다.
import { LEVEL_TEMPLATES } from "../../shared/ask-levels.ts";
import { ASK_LIMITS, GENERAL_BASIS, type Answer } from "../../shared/ask-schema.ts";
import { CONFIRMED_PREFIX, UNCHECKED_PREFIX } from "./checks.ts";
import { levelTitle } from "./levels.ts";
import type { Draft } from "./revise-schema.ts";

const baseRef = (ref: string): string => ref.split("#")[0] ?? ref;

/**
 * 바꿀 수 있는 할 일 자리(1부터). 「일반 권고」이거나 직접 답이 아니라고 판정한 줄, 그리고 단계 틀의 빈자리.
 * 직접 답인 줄과 어느 쪽에도 없는 줄은 잠근다.
 */
export function openSlots(
  base: Pick<Answer, "level" | "tryNow">,
  direct: readonly string[],
  notDirect: readonly string[],
): Set<number> {
  const locked = new Set(direct.map(baseRef));
  const open = new Set(notDirect.map(baseRef));
  const slots = new Set<number>();
  base.tryNow.forEach((t, i) => {
    const ref = baseRef(t.basis);
    if (t.basis === GENERAL_BASIS || (open.has(ref) && !locked.has(ref))) slots.add(i + 1);
  });
  const max = LEVEL_TEMPLATES[base.level]?.tryNow[1] ?? base.tryNow.length;
  for (let s = base.tryNow.length + 1; s <= max; s++) slots.add(s);
  return slots;
}

export interface MergeContext {
  /** 자료 번호(N1…) → 화면에 보일 ref. */
  refOf: (id: string) => string | undefined;
  /** 관리자가 확인한 ref. */
  confirmed: ReadonlySet<string>;
  /** 정식 DB 보다 이른 상담을 말하는 upIf 문장 번호: 맨 앞에 넣는다. */
  earlier: ReadonlySet<string>;
  open: ReadonlySet<number>;
  /** false 면 잇는 문장과 단계를 첫 답 그대로 둔다. */
  linking?: boolean;
}

const EVIDENCE_MAX = 3;
const LINES_MAX = 3;

const addLines = (base: readonly string[], first: string[], last: string[]): string[] => {
  const front = [...new Set(first)].filter((t) => !base.includes(t));
  const head = [...front, ...base].slice(0, LINES_MAX);
  return [...new Set([...head, ...last])].slice(0, LINES_MAX);
};

export function mergeRevision(
  base: Answer,
  draft: Draft,
  passed: ReadonlySet<string>,
  ctx: MergeContext,
): Answer {
  const next: Answer = structuredClone(base);
  const used = new Set<string>();

  const bySlot = new Map(
    draft.tryNow
      .filter((t) => ctx.open.has(t.slot) && passed.has(`tryNow.${String(t.slot)}`))
      .map((t) => [t.slot, t]),
  );
  const line = (slot: number): Answer["tryNow"][number] | undefined => {
    const t = bySlot.get(slot);
    const ref = t && ctx.refOf(t.source);
    if (!t || ref === undefined) return undefined;
    used.add(ref);
    return { action: t.action, ...(t.say ? { say: t.say } : {}), basis: ref };
  };
  next.tryNow = next.tryNow.map((t, i) => line(i + 1) ?? t);
  for (const slot of [...bySlot.keys()].sort((a, b) => a - b))
    if (slot > base.tryNow.length) {
      const added = line(slot);
      if (added) next.tryNow.push(added);
    }
  const actionRefs = new Set(used);

  const passedLines = (name: "avoid" | "upIf", early: boolean): string[] =>
    draft[name].flatMap((l, i) => {
      const id = `${name}.${String(i + 1)}`;
      return passed.has(id) && ctx.earlier.has(id) === early && ctx.refOf(l.source) ? [l.text] : [];
    });
  next.avoid = addLines(base.avoid, [], passedLines("avoid", false));
  next.upIf = addLines(base.upIf, passedLines("upIf", true), passedLines("upIf", false));

  const added: Answer["evidence"] = [];
  draft.evidence.forEach((e, i) => {
    const ref = ctx.refOf(e.source);
    if (!passed.has(`evidence.${String(i + 1)}`) || ref === undefined) return;
    if (added.some((a) => a.ref === ref)) return;
    const prefix = ctx.confirmed.has(ref) ? CONFIRMED_PREFIX : UNCHECKED_PREFIX;
    added.push({ ref, point: `${prefix} ${e.point}`.slice(0, ASK_LIMITS.point) });
  });
  const addedRefs = new Set(added.map((e) => e.ref));
  const old = base.evidence.filter((e) => !addedRefs.has(e.ref));
  const relied = new Set(next.tryNow.map((t) => t.basis));
  // 자리가 모자라면: 새 할 일의 근거, 아직 기대는 옛 근거, 다른 새 근거, 아무도 안 기대는 옛 근거 순으로 남긴다
  const all = [...old, ...added];
  const rank = (e: Answer["evidence"][number]): number =>
    addedRefs.has(e.ref) ? (actionRefs.has(e.ref) ? 0 : 2) : relied.has(e.ref) ? 1 : 3;
  const kept = new Set([...all].sort((a, b) => rank(a) - rank(b)).slice(0, EVIDENCE_MAX));
  next.evidence = all.filter((e) => kept.has(e));

  if (ctx.linking === false) return next;
  const ok = (id: string, uses: readonly string[]): boolean =>
    passed.has(id) && uses.every((u) => passed.has(u));
  if (draft.summary && ok("summary", draft.summary.uses)) next.summary = draft.summary.text;
  const reason = draft.levelReason;
  const lower = draft.level !== null && draft.level < base.level;
  if (reason && !lower && ok("levelReason", reason.uses)) {
    next.levelReason = reason.text;
    if (draft.level !== null && draft.level > base.level && draft.level <= 9) {
      next.level = draft.level;
      next.levelTitle = levelTitle(draft.level);
    }
  }
  if (draft.observe && ok("observe", draft.observe.uses)) {
    const { what, howLong, how } = draft.observe;
    next.observe = { what, howLong, how };
  }
  if (draft.downIf && ok("downIf", draft.downIf.uses)) next.downIf = draft.downIf.items.slice(0, 3);
  if (draft.forAsker && ok("forAsker", draft.forAsker.uses)) next.forAsker = draft.forAsker.text;
  if (draft.limits && ok("limits", draft.limits.uses)) next.limits = draft.limits.text;
  return next;
}
