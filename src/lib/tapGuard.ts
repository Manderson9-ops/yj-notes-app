// 두 번 두드림 지키기: 첫 누름으로 화면이 다시 짜이거나 바뀌어 같은 자리에 다른 단추나 링크가 오면 뒤 누름을 받지 않는다.
import { useEffect, useLayoutEffect } from "react";

const GUARD_MS = 1_000;
/** 같은 자리로 보는 거리(px). 칩 하나의 높이보다 작다. */
const NEAR_PX = 30;
/** 이보다 오래된 누름은 새 화면을 연 누름이 아니다. */
const OPENED_MS = 10_000;
const PRESSABLE = "button, a, input, textarea, select, summary";

interface Press {
  el: Element;
  x: number;
  y: number;
  at: number;
  /** 누른 때 가까이 있던 단추·링크의 자리 */
  near: Map<Element, DOMRect>;
}

/** 화면을 옮겨도 이어지게 모듈에 둔다. */
let last: Press | undefined;
/** 지키는 화면의 수 */
let guards = 0;

function around(x: number, y: number) {
  const near = new Map<Element, DOMRect>();
  for (const el of document.querySelectorAll(PRESSABLE)) {
    const r = el.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    if (dx < NEAR_PX && dy < NEAR_PX) near.set(el, r);
  }
  return near;
}

const within = (r: DOMRect | undefined, x: number, y: number) =>
  r !== undefined && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/** 「이전 날」처럼 이어 누르는 줄의 같은 단추(날마다 새로 그려진다) */
const again = (a: Element, b: Element) =>
  a.closest("nav") !== null &&
  b.closest("nav") !== null &&
  a.getAttribute("data-fb") !== null &&
  a.getAttribute("data-fb") === b.getAttribute("data-fb");

function onClick(e: MouseEvent) {
  // 키보드·화면 낭독기의 누름은 자리가 없다.
  if (e.detail === 0 || (e.clientX === 0 && e.clientY === 0)) return;
  if (!(e.target instanceof Element)) return;
  const el = e.target.closest(PRESSABLE) ?? e.target;
  const { clientX: x, clientY: y } = e;
  const now = performance.now();
  if (
    guards > 0 &&
    last &&
    last.el !== el &&
    !again(last.el, el) &&
    now - last.at < GUARD_MS &&
    Math.hypot(x - last.x, y - last.y) < NEAR_PX &&
    // 앞 누름 때부터 그 자리에 있던 단추는 보고 고른 것이다.
    !within(last.near.get(el), x, y)
  ) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  last = { el, x, y, at: now, near: around(x, y) };
}

// 화면을 밀거나 자판으로 옮긴 뒤의 누름은 새로 고른 자리다.
function onMove(e: TouchEvent) {
  const t = e.touches[0];
  if (last && t && Math.hypot(t.clientX - last.x, t.clientY - last.y) >= NEAR_PX) last = undefined;
}
// 막대로 밀어도 다른 자리를 짚는다.
function onDown(e: PointerEvent) {
  if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) >= NEAR_PX) last = undefined;
}
function forget() {
  last = undefined;
}

/** 누른 자리를 기억하기 시작한다. 여러 번 불러도 한 번만 붙는다. */
export function watchTaps() {
  document.addEventListener("click", onClick, true);
  document.addEventListener("touchmove", onMove, { passive: true });
  document.addEventListener("wheel", forget, { passive: true });
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("keydown", forget, true);
}

/** 이 화면에서 지킨다. `ready` = 단추가 다 그려졌는가(늦게 온 화면도 그려진 때부터 1초를 센다). */
export function useTapGuard(ready = true) {
  // 떠난 화면이 다음 화면의 누름을 막지 않게 그리기 전에 센다.
  useLayoutEffect(() => {
    watchTaps();
    guards++;
    return () => {
      guards--;
    };
  }, []);
  useEffect(() => {
    const now = performance.now();
    if (ready && last && now - last.at < OPENED_MS) last.at = now;
  }, [ready]);
}
