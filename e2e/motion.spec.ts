/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";

// T-MO1 모션 검사. `npm run dev:mock`(가짜 API, PIN "0000") 위에서 디자인 미리보기 한 화면으로 본다. 합성 자료만 쓴다.
const THEMES = ["basic", "forest", "crayon"] as const;
const PICKS: Record<string, string> = {
  newDot: ".new-dot",
  dots: ".step-dots > li.is-now",
  bar: ".send-bar > i",
  check: ".done-mark path",
  mark: ".done-mark .chip-check",
  star: ".done-mark .decor-star",
  result: ".result-line",
};

async function openPreview(page: Page, theme: string) {
  await page.addInitScript((t) => {
    localStorage.setItem("yj.theme", t);
  }, theme);
  await page.goto("/");
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("link", { name: "설정", exact: true }).click();
  await page.getByRole("link", { name: "디자인 미리보기" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "디자인 미리보기" })).toBeVisible();
}

async function probe(page: Page) {
  return page.evaluate((picks) => {
    const out: Record<string, string[]> = {};
    for (const [k, sel] of Object.entries(picks)) {
      const el = document.querySelector(sel);
      if (!el) {
        out[k] = ["(없음)"];
        continue;
      }
      const s = getComputedStyle(el);
      out[k] = [s.animationName, s.animationDuration, s.animationIterationCount];
    }
    return out;
  }, PICKS);
}

// 테마별 기대값: [애니메이션 이름, 길이]. 모두 한 번만(반복 1) 재생된다.
const EXPECT: Record<string, Record<string, [string, string]>> = {
  basic: {
    newDot: ["m-fade", "0.15s"],
    dots: ["m-pill", "0.15s"],
    bar: ["m-bar", "0.15s"],
    check: ["m-draw", "0.4s"],
    result: ["m-fade", "0.15s"],
  },
  forest: {
    newDot: ["forest-rise", "0.26s"],
    dots: ["forest-rise", "0.26s"],
    bar: ["m-bar", "0.26s"],
    mark: ["forest-rise", "0.26s"],
    result: ["forest-rise", "0.26s"],
  },
  crayon: {
    newDot: ["m-fade", "0.22s"],
    dots: ["m-fade", "0.22s"],
    bar: ["m-fade", "0.22s"],
    star: ["m-pop", "0.4s"],
    result: ["m-fade", "0.22s"],
  },
};

for (const theme of THEMES) {
  test("motion plays once with the " + theme + " timing", async ({ page }) => {
    await openPreview(page, theme);
    const got = await probe(page);
    for (const [k, [name, dur]] of Object.entries(EXPECT[theme] ?? {})) {
      expect(got[k], theme + " " + k).toEqual([name, dur, "1"]);
    }
    for (const [k, v] of Object.entries(got)) {
      if (v[0] !== "none" && v[0] !== "(없음)") expect(v[2], theme + " " + k + " 반복").toBe("1");
    }
  });

  test("숫자 맞추기 값은 바뀔 때 한 번 나타난다 (" + theme + ")", async ({ page }) => {
    await openPreview(page, theme);
    const val = page.locator(".stepper-val");
    await expect(val).toHaveText("3번");
    await expect(val.locator("span")).not.toHaveClass(/num-/);
    await page.getByRole("button", { name: "숫자 늘리기" }).click();
    await expect(val).toHaveText("4번");
    const anim = await val.locator("span").evaluate((e) => {
      const s = getComputedStyle(e);
      return [s.animationName, s.animationIterationCount];
    });
    expect(anim[0]).not.toBe("none");
    expect(anim[1]).toBe("1");
  });

  test("줄이기 설정이면 움직임이 하나도 재생되지 않는다 (" + theme + ")", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPreview(page, theme);
    await page.getByRole("button", { name: "숫자 늘리기" }).click();
    const got = await probe(page);
    for (const [k, v] of Object.entries(got)) {
      expect(v[0], theme + " " + k).toMatch(/^(none|\(없음\))$/);
    }
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
}
