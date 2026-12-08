// font-subset: skip

const PICKED = '.chip:is([aria-pressed="true"], [aria-checked="true"])';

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
      if (from && !to) row.classList.remove("is-sliding"); // 선택만 풀린 줄은 미끄러질 곳이 없다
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
  // 고른 칩(또는 그 ::before)의 끝·취소만 받는다. 줄 안 다른 자손의 애니메이션은 건드리지 않는다
  const end = (e: AnimationEvent) => {
    const chip = e.target;
    if (!(chip instanceof HTMLElement) || !chip.matches(PICKED)) return;
    chip.closest(".chip-row.is-sliding")?.classList.remove("is-sliding");
  };
  document.addEventListener("animationend", end);
  document.addEventListener("animationcancel", end);
  mo.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-pressed", "aria-checked"],
    attributeOldValue: true,
  });
  return () => {
    document.removeEventListener("animationend", end);
    document.removeEventListener("animationcancel", end);
    mo.disconnect();
  };
}
