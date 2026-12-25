// 고친 답이 앞 답과 무엇이 다른지(T-K5). 서버와 워커가 같은 함수를 쓴다. zod 를 쓰지 않는다.
export interface ChangeInput {
  tryNow: readonly { action: string; say?: string | undefined }[];
  upIf: readonly string[];
}

export const CHANGED_MAX = 6;

/** 새 답의 할 일(say 만 달라도 그 action)과 올라가는 신호 가운데 앞 답에 없던 글. 하나라도 있으면 action. */
export function reviseChange(
  base: ChangeInput,
  next: ChangeInput,
): { change: "action" | "fill"; changed: string[] } {
  const had = new Map(base.tryNow.map((t) => [t.action, t.say ?? ""]));
  const signals = new Set(base.upIf);
  const changed = [
    ...next.tryNow.filter((t) => had.get(t.action) !== (t.say ?? "")).map((t) => t.action),
    ...next.upIf.filter((s) => !signals.has(s)),
  ];
  const unique = [...new Set(changed)].slice(0, CHANGED_MAX);
  return { change: unique.length > 0 ? "action" : "fill", changed: unique };
}
