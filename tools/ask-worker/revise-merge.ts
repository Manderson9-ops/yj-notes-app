// 첫 답에 통과한 문장만 끼워 넣는다(T-K5 §2-5 의 7). 순수 함수: 잠긴 줄과 가족 기록은 글자까지 첫 답이다.
import { LEVEL_TEMPLATES } from "../../shared/ask-levels.ts";
import { ASK_LIMITS, GENERAL_BASIS, type Answer } from "../../shared/ask-schema.ts";
import { CONFIRMED_PREFIX, UNCHECKED_PREFIX } from "./checks.ts";
import { levelTitle } from "./levels.ts";
import type { Draft } from "./revise-schema.ts";

const baseRef = (ref: string): string => ref.split("#")[0] ?? ref;

/** 상담 안내(T-K8)가 든 줄. 고쳐 쓰면서 지우지 않는다. */
const CARE_WORDS = /소아과|K-DST|K-SIED/;
const CARE_TOOL_WORDS = /K-DST|K-SIED/;

/**
 * 바꿀 수 있는 할 일 자리(1부터). 「일반 권고」이거나 직접 답이 아니라고 판정한 줄, 그리고 단계 틀의 빈자리.
 * 직접 답인 줄과 어느 쪽에도 없는 줄, 상담 안내가 든 줄은 잠근다.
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
    if (CARE_WORDS.test(`${t.action} ${t.say ?? ""}`)) return;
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
  /** false 면 단계를 올리지 않는다(단계·단계 이름·이유는 첫 답). 다른 잇는 문장은 살린다. */
  raise?: boolean;
  /** 실제로 카드에 들어간 자료 문장 번호를 여기에 담는다(비우고 채운다). */
  placed?: Set<string>;
}

/** 초안이 올리자는 단계(첫 답보다 높고 9 이하). 아니면 null. */
export function raisedLevel(draft: Pick<Draft, "level">, base: number): number | null {
  return draft.level !== null && draft.level > base && draft.level <= 9 ? draft.level : null;
}

const EVIDENCE_MAX = 3;
const LINES_MAX = 3;

const addLines = (base: readonly string[], first: string[], last: string[]): string[] => {
  const front = [...new Set(first)].filter((t) => !base.includes(t));
  // 3줄이 넘쳐도 상담 안내 줄 하나는 남긴다. 하나만 잠가야 더 이른 상담을 말하는 새 줄이 늘 들어간다
  const care = base.find((t) => CARE_TOOL_WORDS.test(t)) ?? base.find((t) => t.includes("소아과"));
  let room = care === undefined ? LINES_MAX : LINES_MAX - 1;
  const head = [...front, ...base].filter((t) => t === care || room-- > 0);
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
  const placed = ctx.placed ?? new Set<string>();
  placed.clear();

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
    placed.add(`tryNow.${String(slot)}`);
    return { action: t.action, ...(t.say ? { say: t.say } : {}), basis: ref };
  };
  next.tryNow = next.tryNow.map((t, i) => line(i + 1) ?? t);
  for (const slot of [...bySlot.keys()].sort((a, b) => a - b))
    if (slot > base.tryNow.length) {
      const added = line(slot);
      if (added) next.tryNow.push(added);
    }
  const actionRefs = new Set(used);
  // 첫 답의 한 문장은 첫 할 일을 두고 한 말일 수 있어, 첫 할 일이 달라지면 뺀다
  if (next.tryNow[0]?.action !== base.tryNow[0]?.action) delete next.oneLine;

  const passedLines = (name: "avoid" | "upIf", early: boolean): string[] =>
    draft[name].flatMap((l, i) => {
      const id = `${name}.${String(i + 1)}`;
      return passed.has(id) && ctx.earlier.has(id) === early && ctx.refOf(l.source) ? [l.text] : [];
    });
  next.avoid = addLines(base.avoid, [], passedLines("avoid", false));
  next.upIf = addLines(base.upIf, passedLines("upIf", true), passedLines("upIf", false));

  // 자리가 없어 밀린 줄과 첫 답에 이미 있던 글은 「들어간 문장」이 아니다
  for (const name of ["avoid", "upIf"] as const)
    draft[name].forEach((l, i) => {
      const id = `${name}.${String(i + 1)}`;
      if (passed.has(id) && ctx.refOf(l.source) && !base[name].includes(l.text))
        if (next[name].includes(l.text)) placed.add(id);
    });

  const added: Answer["evidence"] = [];
  const addedIds = new Map<string, string>();
  draft.evidence.forEach((e, i) => {
    const ref = ctx.refOf(e.source);
    if (!passed.has(`evidence.${String(i + 1)}`) || ref === undefined) return;
    if (added.some((a) => a.ref === ref)) return;
    const prefix = ctx.confirmed.has(ref) ? CONFIRMED_PREFIX : UNCHECKED_PREFIX;
    addedIds.set(ref, `evidence.${String(i + 1)}`);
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
  for (const e of added) if (kept.has(e)) placed.add(addedIds.get(e.ref) ?? "");

  if (ctx.linking === false) return next;
  const ok = (id: string, uses: readonly string[]): boolean =>
    passed.has(id) && uses.every((u) => placed.has(u));
  if (draft.summary && ok("summary", draft.summary.uses)) next.summary = draft.summary.text;
  // 단계 이유는 단계를 그대로 두는 때와, 실제로 올리는 때에만 바꾼다(낮춤·10 이상은 첫 답 글).
  // 올릴 때는 카드에 들어간 자료 문장에 기대야 한다
  const reason = draft.levelReason;
  const raised = raisedLevel(draft, base.level);
  if (reason && ok("levelReason", reason.uses)) {
    if (draft.level === null || draft.level === base.level) next.levelReason = reason.text;
    else if (raised !== null && ctx.raise !== false && reason.uses.length > 0) {
      next.levelReason = reason.text;
      next.level = raised;
      next.levelTitle = levelTitle(raised);
      // 첫 답의 한 문장은 낮은 단계의 말이라, 올린 답은 새 levelReason 이 첫 화면에 보이게 뺀다
      delete next.oneLine;
    }
  }
  if (draft.observe && ok("observe", draft.observe.uses)) {
    const { what, howLong, how } = draft.observe;
    // 올리자던 초안의 관찰 기간은 새 단계의 것이라, 단계가 안 오르면 첫 답의 것을 둔다
    const kept = raised === null ? howLong : (base.observe?.howLong ?? howLong);
    next.observe = { what, howLong: kept, how };
  }
  // 단계가 올랐으면 관찰 기간은 코드가 단계 틀의 말로 채운다
  const label = next.level > base.level ? LEVEL_TEMPLATES[next.level]?.howLongLabel : undefined;
  if (label && next.observe) next.observe = { ...next.observe, howLong: label };
  if (draft.downIf && ok("downIf", draft.downIf.uses)) next.downIf = draft.downIf.items.slice(0, 3);
  if (draft.limits && ok("limits", draft.limits.uses)) next.limits = draft.limits.text;
  return next;
}
