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

// 체크 칸(svg)에는 길이·횟수가 따로 없어 0s 로 재생되던 문제(M36-15)를 막는다: 진행 단계와 같은 모양을 끼워 넣어 본다.
for (const theme of THEMES) {
  test("진행 단계 체크가 한 번, 테마 길이로 재생된다 (" + theme + ")", async ({ page }) => {
    await openPreview(page, theme);
    const got = await page.evaluate(() => {
      const ol = document.createElement("ol");
      ol.className = "ask-progress";
      ol.innerHTML =
        '<li data-draw="1"><svg class="chip-check" width="16" height="16"><path d="M2 8l4 4 8-8" /></svg></li>';
      document.body.appendChild(ol);
      const s = getComputedStyle(ol.querySelector(".chip-check") ?? ol);
      const p = getComputedStyle(ol.querySelector("path") ?? ol);
      return {
        svg: [s.animationName, s.animationDuration, s.animationIterationCount],
        path: p.animationName,
      };
    });
    const dur = { basic: "0.15s", forest: "0.26s", crayon: "0.22s" }[theme];
    if (theme === "basic") {
      expect(got.path).toBe("m-draw");
    } else {
      expect(got.svg).toEqual([theme === "forest" ? "forest-rise" : "m-fade", dur, "1"]);
    }
  });
}

test("크레용 + 선명하게 보기에서도 저장 끝 표시가 비어 있지 않다", async ({ page }) => {
  await openPreview(page, "crayon");
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = "high";
  });
  const display = await page.evaluate(
    () =>
      getComputedStyle(document.querySelector(".done-mark .chip-check") ?? document.body).display,
  );
  expect(display).not.toBe("none");
  await expect(page.locator(".done-mark .chip-check")).toBeVisible();
});

// 하나만 고르는 칩 줄(M36-32): 실제 포인터 클릭으로 골라, 클래스가 붙었다가(기록) 끝나면 거둬지는지 둘 다 본다.
// 기본 테마는 고른 칩의 ::before 면이 m-seg 로, 크레용은 칩의 crayon-pop 이 끝날 때 거둔다.
for (const theme of ["basic", "crayon"] as const) {
  test("칩 줄 미끄러짐 (" + theme + ")", async ({ page }) => {
    await openPreview(page, theme);
    await page.evaluate(() => {
      const w = window as unknown as { __slid: string[] };
      w.__slid = [];
      // 붙였다 바로 거둔 경우도 놓치지 않게 이전 값(oldValue)까지 본다
      new MutationObserver((rs) => {
        for (const r of rs) {
          const el = r.target as HTMLElement;
          if (el.classList.contains("is-sliding") || r.oldValue?.includes("is-sliding")) {
            const chip = el.querySelector<HTMLElement>(".chip[aria-pressed='true']");
            w.__slid.push(chip ? getComputedStyle(chip, "::before").animationName : "?");
          }
        }
      }).observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
        attributeOldValue: true,
      });
    });
    await page.getByRole("button", { name: "전체", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __slid: string[] }).__slid.length))
      .toBeGreaterThan(0);
    if (theme === "basic") {
      expect(await page.evaluate(() => (window as unknown as { __slid: string[] }).__slid[0])).toBe(
        "m-seg",
      );
    }
    await expect(page.locator(".chip-row.is-sliding")).toHaveCount(0);
  });
}
