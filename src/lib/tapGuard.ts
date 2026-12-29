// 두 번 두드림 지키기: 첫 누름으로 화면이 다시 짜여 같은 자리에 다른 단추나 링크가 오면 뒤 누름을 받지 않는다.
import { useEffect } from "react";

const GUARD_MS = 1_000;
/** 같은 자리로 보는 거리(px). 칩 하나의 높이보다 작다. */
const NEAR_PX = 30;

export function useTapGuard() {
  useEffect(() => {
    let last: { el: Element; x: number; y: number; at: number } | undefined;
    const onClick = (e: MouseEvent) => {
      // 키보드·화면 낭독기의 누름은 자리가 없다.
      if (e.detail === 0 || (e.clientX === 0 && e.clientY === 0)) return;
      if (!(e.target instanceof Element)) return;
      const el = e.target.closest("button, a, input, textarea, select, summary") ?? e.target;
      const now = performance.now();
      if (
        last &&
        last.el !== el &&
        now - last.at < GUARD_MS &&
        Math.hypot(e.clientX - last.x, e.clientY - last.y) < NEAR_PX
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      last = { el, x: e.clientX, y: e.clientY, at: now };
    };
    // 화면을 밀어 옮긴 뒤의 누름은 새로 고른 자리다.
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (last && t && Math.hypot(t.clientX - last.x, t.clientY - last.y) >= NEAR_PX)
        last = undefined;
    };
    const onWheel = () => {
      last = undefined;
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("wheel", onWheel);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
}
