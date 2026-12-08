import { afterEach, describe, expect, it } from "vitest";
import { startSegSlide } from "./segSlide";

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
  document.body.innerHTML = "";
});

function row() {
  document.body.innerHTML =
    '<div class="chip-row is-sliding"><button class="chip" aria-pressed="true">가<svg class="chip-check"></svg></button><button class="chip" aria-pressed="false">나</button></div>';
  stop = startSegSlide();
  const el = document.querySelector<HTMLElement>(".chip-row");
  const chip = document.querySelector<HTMLElement>(".chip");
  const svg = document.querySelector<SVGElement>("svg");
  if (!el || !chip || !svg) throw new Error("setup");
  return { el, chip, svg };
}
const fire = (t: Element, type: string) => {
  t.dispatchEvent(new Event(type, { bubbles: true }));
};

describe("startSegSlide 끝 처리", () => {
  it("고른 칩의 끝·취소에서만 거두고, 다른 자손(체크 svg)이 먼저 끝나도 남긴다", () => {
    const { el, chip, svg } = row();
    fire(svg, "animationend");
    expect(el.classList.contains("is-sliding")).toBe(true);
    fire(chip, "animationend");
    expect(el.classList.contains("is-sliding")).toBe(false);
    el.classList.add("is-sliding");
    fire(svg, "animationcancel");
    expect(el.classList.contains("is-sliding")).toBe(true);
    fire(chip, "animationcancel");
    expect(el.classList.contains("is-sliding")).toBe(false);
  });

  it("고르지 않은 칩의 끝은 무시한다", () => {
    const { el } = row();
    const other = el.querySelectorAll(".chip")[1];
    if (!other) throw new Error("setup");
    fire(other, "animationend");
    expect(el.classList.contains("is-sliding")).toBe(true);
  });

  it("선택만 풀린 줄은 클래스를 거둔다", async () => {
    const { el, chip } = row();
    chip.setAttribute("aria-pressed", "false");
    await Promise.resolve();
    await Promise.resolve();
    expect(el.classList.contains("is-sliding")).toBe(false);
  });
});
