import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FbId } from "../../shared/feedback-anchors";
import * as MC from "../lib/motionCopy";
import { Notice } from "./Notice";

// T-MO1 모션 조각 모음(Skeleton·ResultLine·NewDot·ChangeNum·Stepper). 한 파일로 묶어 조각마다 따로 내려받는 낭비를 줄인다.

/**
 * 불러오는 동안의 자리 표시(T-MO1, M36-02): 움직이지 않는 회색 막대 3줄. 반복 모션(시머·스피너)은 쓰지 않는다.
 * 보조기기에는 「불러오는 중」 글이 그대로 읽힌다(role="status"). card: 카드 한 장 높이, 아니면 글 줄 높이.
 */
export function Skeleton({ card = false }: { card?: boolean }) {
  return (
    <div className="skeleton" role="status" data-card={card ? "1" : undefined}>
      <span className="sr-only">불러오는 중</span>
      {[0, 1, 2].map((i) => (
        <i key={i} aria-hidden="true" />
      ))}
    </div>
  );
}

/**
 * 화면에 보이는 동안 바뀌는 값(T-MO1, M36-29): 값이 바뀌면 한 번만 4px 올라오며(rise) 또는 나타나며(fade) 바뀐다. 처음 그릴 때는 움직이지 않는다.
 * 값은 호출한 쪽이 자료에서 세어 넘긴다(P3). 중간 값을 거치지 않는다.
 */
export function ChangeNum({
  value,
  kind = "rise",
}: {
  value: string | number;
  kind?: "rise" | "fade";
}) {
  const [prev, setPrev] = useState(value);
  const [n, setN] = useState(0);
  if (value !== prev) {
    setPrev(value);
    setN(n + 1);
  }
  return (
    <span key={n} className={n > 0 ? `num-${kind}` : undefined}>
      {String(value)}
    </span>
  );
}

/**
 * 아직 열지 않은 새 알림장 표시(T-MO1, M36-11): 숫자 없는 점. on 이 되면 나타나고, 한 번 보인 뒤 off 가 되면 사라진다.
 * 화면 낭독은 점 대신 「(새 글)」 글자를 읽는다.
 */
export function NewDot({ on }: { on: boolean }) {
  const [shown, setShown] = useState(on);
  if (on && !shown) setShown(true);
  if (!shown) return null;
  return (
    <>
      <span className={on ? "new-dot" : "new-dot is-out"} aria-hidden="true" />
      {on && <span className="sr-only"> {MC.newNoteSr}</span>}
    </>
  );
}

/**
 * 한 일의 결과를 알리는 줄(T-MO1, M36-22). 한 번 나타나고, 저절로 사라지지 않는다 — 다음 동작(누르기·키)이나 화면 이동 때 닫힌다.
 * 알림 칸(role="status")은 늘 떠 있어야 읽힌다. 되돌리기는 없다(지우기 전에 확인 대화상자가 있다).
 */
export function ResultLine({ text, onClear }: { text: string | null; onClear: () => void }) {
  useEffect(() => {
    if (text === null) return;
    const off = () => {
      onClear();
    };
    document.addEventListener("click", off, true);
    document.addEventListener("keydown", off, true);
    return () => {
      document.removeEventListener("click", off, true);
      document.removeEventListener("keydown", off, true);
    };
  }, [text, onClear]);
  return (
    <div role="status">
      {text !== null && (
        <div className="result-line">
          <Notice tone="info">{text}</Notice>
        </div>
      )}
    </div>
  );
}

/**
 * 숫자 − / + 단추(T-MO1, M36-36): 정해 둔 간격만큼 늘고 줄며, 범위 끝에서는 단추가 잠긴다. 값이 바뀌면 숫자가 한 번 나타난다.
 * value 가 null 이면 아직 고르지 않은 것이다(+ 를 누르면 가장 작은 값에서 시작).
 */
/** − / + 한 번에 움직이는 크기: 미리 정한 칩 사이의 가장 작은 간격(질문 정의에 간격 칸이 없다). 칩이 없으면 1. */
export function stepOf(presets: readonly number[]): number {
  const s = [...presets].sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < s.length; i++) gap = Math.min(gap, (s[i] ?? 0) - (s[i - 1] ?? 0));
  return Number.isFinite(gap) && gap > 0 ? gap : 1;
}

export function Stepper({
  value,
  min,
  max,
  step,
  unit = "",
  fb,
  onChange,
}: {
  value: number | null;
  min: number;
  max: number;
  step: number;
  unit?: string;
  /** 짚을 곳 아이디(− 와 + 가 같은 아이디, docs/06 §2-4) */
  fb: FbId;
  onChange: (next: number) => void;
}) {
  const minus = useRef<HTMLButtonElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const nudge = (dir: 1 | -1) => {
    const next = value === null ? min : Math.min(max, Math.max(min, value + dir * step));
    onChange(next);
  };
  // 끝에 닿아 누른 단추가 잠기면 포커스가 사라지므로, 값이 반영된 뒤 반대쪽 단추로 옮긴다
  useEffect(() => {
    const on = document.activeElement;
    if (on === minus.current && minus.current?.disabled) plus.current?.focus();
    else if (on === plus.current && plus.current?.disabled) minus.current?.focus();
  });
  return (
    <div className="stepper" role="group" aria-label={MC.stepGroup}>
      <button
        ref={minus}
        type="button"
        className="btn"
        data-fb={fb}
        aria-label={MC.stepDown}
        disabled={value === null || value <= min}
        onClick={() => {
          nudge(-1);
        }}
      >
        −
      </button>
      <output className="stepper-val" aria-label={value === null ? MC.stepEmpty : undefined}>
        {value === null ? "–" : <ChangeNum kind="fade" value={`${String(value)}${unit}`} />}
      </output>
      <button
        ref={plus}
        type="button"
        className="btn"
        data-fb={fb}
        aria-label={MC.stepUp}
        disabled={value !== null && value >= max}
        onClick={() => {
          nudge(1);
        }}
      >
        +
      </button>
    </div>
  );
}

/**
 * 알림장 「읽음」 표시(T-MO1): 이 기기에서 연 가장 새 알림장 날짜(YYYY-MM-DD)를 localStorage 에 둔다. 기기별 값이라 서버에 보내지 않는다.
 * 표시가 없는 기기(처음 쓰는 기기)는 새 알림장을 세지 않고, 처음 받은 자료의 가장 새 날짜로 표시를 시작한다(NotesBadge).
 */
export const SEEN_KEY = "yj.notes.seen";

const subs = new Set<() => void>();

function read(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

/** 이 날짜까지 봤다고 적는다(더 옛 날짜로는 되돌리지 않는다). */
export function markSeen(date: string): void {
  const prev = read();
  if (prev !== null && prev >= date) return;
  try {
    localStorage.setItem(SEEN_KEY, date);
  } catch {
    /* 저장소를 못 쓰면 표시 없이 동작 */
  }
  subs.forEach((f) => {
    f();
  });
}

export function useSeen(): string | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    read,
    () => null,
  );
}

/**
 * 하나만 고르는 칩 줄의 강조 면 미끄러짐(T-MO1, M36-32). 칩의 선택 표시(aria-pressed·aria-checked)가 바뀌면
 * 앞 칩에서 새 칩까지의 거리를 CSS 변수로 줄에 적고 `is-sliding` 클래스를 켠다. 움직임 자체는 CSS 애니메이션이라
 * 줄이기 설정·선명하게 보기·진지한 영역이 그대로 끈다. 칩이 둘 미만이거나 여러 줄로 접힌 줄에는 넣지 않는다.
 */
export function startSegSlide(): () => void {
  const mo = new MutationObserver((records) => {
    const rows = new Map<HTMLElement, { from?: HTMLElement; to?: HTMLElement }>();
    for (const r of records) {
      const chip = r.target as HTMLElement;
      const row = chip.closest<HTMLElement>(".chip-row");
      if (!row || !chip.classList.contains("chip")) continue;
      const now = chip.getAttribute(r.attributeName ?? "") === "true";
      if (now === (r.oldValue === "true")) continue;
      const entry = rows.get(row) ?? {};
      if (now) entry.to = chip;
      else entry.from = chip;
      rows.set(row, entry);
    }
    for (const [row, { from, to }] of rows) {
      const chips = Array.from(row.querySelectorAll<HTMLElement>(":scope > .chip"));
      const first = chips[0];
      if (!from || !to || !first || chips.length < 2) continue;
      if (chips.some((c) => c.offsetTop !== first.offsetTop)) continue;
      row.style.setProperty("--seg-dx", `${String(from.offsetLeft - to.offsetLeft)}px`);
      row.style.setProperty("--seg-sx", String(from.offsetWidth / Math.max(1, to.offsetWidth)));
      row.classList.remove("is-sliding");
      // 같은 줄에서 다시 골라도 처음부터 재생되게 레이아웃을 한 번 읽어 클래스 제거를 반영한다
      row.getBoundingClientRect();
      row.classList.add("is-sliding");
      // 움직임이 꺼진 경우(크레용·줄이기·선명하게 보기·진지한 영역)는 끝 이벤트가 없으니 바로 거둔다
      // (크레용은 ::before 를 숨겨 이름만 남으므로 display 도 본다)
      const face = getComputedStyle(to, "::before");
      const moves =
        (face.display !== "none" && face.animationName !== "none") ||
        getComputedStyle(to).animationName !== "none";
      if (!moves) row.classList.remove("is-sliding");
    }
  });
  const end = (e: AnimationEvent) => {
    (e.target as Element).closest(".chip-row.is-sliding")?.classList.remove("is-sliding");
  };
  document.addEventListener("animationend", end);
  mo.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-pressed", "aria-checked"],
    attributeOldValue: true,
  });
  return () => {
    document.removeEventListener("animationend", end);
    mo.disconnect();
  };
}
