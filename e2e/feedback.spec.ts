import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { stableElementShot, stableShot, tallViewport } from "./helpers";

// 앱 의견(T-FB1): 헤더 버튼(모든 주요 화면·터치 48px·간격 8px·큰 글씨 가로 스크롤 0), 보내기 흐름(route 에 ?·# 없음),
// 설정 절·반영 안내, 3테마 × 라이트/다크 × 큰 글씨 axe 0. 목업 API(vite-plugins/mock/feedback.ts), 합성 자료만.
// 360px 스크린샷: e2e/__screenshots__/fb-<화면>-<테마>-<scheme>.png (mobile-chromium 만).

const THEMES = ["basic", "crayon", "forest"] as const;
const ROUTES = ["/", "/logs", "/notes", "/library", "/ask", "/settings"] as const;
test.describe.configure({ timeout: 120_000 });

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map(
      (v) =>
        `${v.id}: ${v.help} (${String(v.nodes.length)}) ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`,
    );
}

async function login(page: Page) {
  await page.goto("/");
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "홈" })).toBeVisible();
}

const open = (page: Page) => page.getByRole("button", { name: "앱 의견", exact: true });

// T-FB2: 헤더 「앱 의견」은 짚기 모드를 열고, 배너의 「화면 전체」가 시트를 연다.
async function openSheet(page: Page) {
  await open(page).click();
  await page.getByRole("button", { name: "화면 전체", exact: true }).click();
}

async function fill(page: Page, kind: string, text: string) {
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("radio", { name: kind, exact: true }).click();
  await dlg.getByRole("textbox").fill(text);
  return dlg;
}

for (const large of [false, true]) {
  test(`헤더 버튼: 모든 주요 화면에서 48px·간격 8px·가로 스크롤 0${large ? " (큰 글씨)" : ""}`, async ({
    page,
  }) => {
    await page.addInitScript((l) => {
      if (l) localStorage.setItem("yj.largeText", "1");
    }, large);
    await login(page);
    for (const route of ROUTES) {
      await page.goto(route);
      const btn = open(page);
      await expect(btn).toBeVisible();
      const b = await btn.boundingBox();
      const s = await page.getByRole("link", { name: "설정", exact: true }).boundingBox();
      expect(b?.height ?? 0, route).toBeGreaterThanOrEqual(47.5);
      expect(b?.width ?? 0, route).toBeGreaterThanOrEqual(47.5);
      expect((s?.x ?? 0) - ((b?.x ?? 0) + (b?.width ?? 0)), route).toBeGreaterThanOrEqual(8);
      const over = await page.evaluate(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth",
      );
      expect(over, `${route} 가로 스크롤`).toBeLessThanOrEqual(0);
      if (large) await expect(btn.locator(".fb-label-short")).toBeVisible();
    }
  });
}

test("보내기 → 받았어요 → 설정 목록 → 반영 안내 → 아직 안 돼요 → 받았어요로 돌아감", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("yj.recorder", "엄마");
  });
  await login(page);
  // 쿼리가 있는 알림장 검색 화면에서 보낸다(A2: route 에 ?·# 가 없어야 한다)
  await page.goto("/notes?q=%ED%95%A9%EC%84%B1#top");
  await openSheet(page);
  const dlg = await fill(page, "안 돼요", "저장 단추가 눌리지 않아요 (합성)");
  await dlg.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(dlg.getByText("받았어요.")).toBeVisible();
  await expect(dlg.getByRole("textbox")).toHaveValue("");
  await dlg.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(open(page)).toBeFocused();

  const sent = (await (await page.request.get("/api/feedback/__sent")).json()) as {
    sent: { route: string; kind: string; viewportW: number; appVersion: string }[];
  };
  expect(sent.sent).toHaveLength(1);
  expect(sent.sent[0]?.route).toBe("/notes");
  expect(sent.sent[0]?.route).not.toMatch(/[?#]/);
  expect(sent.sent[0]?.kind).toBe("broken");
  expect(sent.sent[0]?.viewportW).toBe(360);

  await page.getByRole("link", { name: "설정", exact: true }).click();
  const list = page.getByTestId("feedback-list");
  await expect(list.getByText("저장 단추가 눌리지 않아요 (합성)")).toBeVisible();
  await expect(page.getByTestId("feedback-counts")).toHaveText("새 의견 2 · 안 돼요 1");

  // 홈 한 줄
  await page.getByRole("link", { name: "홈", exact: true }).click();
  await expect(page.getByTestId("home-feedback")).toContainText("앱 의견 중 안 돼요 1건");
  await page.getByTestId("home-feedback").getByRole("link").click();
  await expect(page.getByRole("heading", { level: 2, name: "앱 의견" })).toBeInViewport();

  // 운영 쪽이 done 으로 바꾼 의견: 앱을 다시 열면 안내 상자가 하나 뜬다
  await page.request.post("/api/feedback/__done", { data: {} });
  await page.reload();
  const box = page.getByRole("dialog", { name: "남겨 주신 의견을 고쳤어요" });
  await expect(box).toBeVisible();
  await expect(box.getByText("저장 단추가 눌리지 않아요 (합성)")).toBeVisible();
  await box.getByRole("button", { name: "아직 안 돼요", exact: true }).click();
  await expect(box.getByText("다시 받았어요.")).toBeVisible();
  await box.getByRole("button", { name: "닫기", exact: true }).click();

  await page.goto("/settings");
  const row = page.getByTestId("feedback-list").getByRole("listitem").filter({
    hasText: "저장 단추가 눌리지 않아요 (합성)",
  });
  await expect(row.getByTestId("feedback-status")).toHaveText("받았어요");
  // 다시 열어도 같은 안내는 뜨지 않는다(이미 봤다)
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "설정" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("429 와 실패: 문구를 보이고 쓴 글은 남는다", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("yj.recorder", "아빠");
  });
  await login(page);
  await openSheet(page);
  const dlg = await fill(page, "불편해요", "글자가 작아요 (합성)");
  await page.request.post("/api/feedback/__fail", { data: { n: 1, status: 429 } });
  await dlg.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(dlg.getByText("오늘은 의견을 더 받을 수 없어요.")).toBeVisible();
  await expect(dlg.getByRole("textbox")).toHaveValue("글자가 작아요 (합성)");
  await page.request.post("/api/feedback/__fail", { data: { n: 1, status: 503 } });
  await dlg.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(dlg.getByText("보내지 못했어요.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openSheet(page);
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue("글자가 작아요 (합성)");
});

for (const large of [false, true]) {
  for (const theme of THEMES) {
    for (const scheme of ["light", "dark"] as const) {
      test.describe(`${theme} ${scheme}${large ? " 큰 글씨" : ""}`, () => {
        test.use({ colorScheme: scheme });

        test("시트·설정 절·반영 안내: axe 0 + 스크린샷", async ({ page }, info) => {
          await page.addInitScript(
            ([t, l]) => {
              localStorage.setItem("yj.theme", t);
              localStorage.setItem("yj.recorder", "엄마");
              if (l) localStorage.setItem("yj.largeText", "1");
            },
            [theme, large] as const,
          );
          const suffix = `${theme}-${scheme}${large ? "-large" : ""}`;
          const shot = async (name: string) => {
            if (info.project.name !== "mobile-chromium") return;
            if (large || !(scheme === "light" || theme === "basic")) return;
            await stableShot(page, `fb-${name}-${suffix}`);
          };
          const check = async () => {
            await tallViewport(page);
            const found = await seriousViolations(page);
            await page.setViewportSize({ width: 360, height: 740 });
            expect(found).toEqual([]);
          };
          await login(page);

          await openSheet(page);
          await fill(page, "있으면 좋겠어요", "사진을 크게 보고 싶어요 (합성)");
          await expect(page.getByRole("dialog")).toBeVisible();
          await check();
          await shot("sheet");
          await page.keyboard.press("Escape");

          await page.goto("/settings");
          await expect(page.getByTestId("feedback-list")).toBeVisible();
          await page.getByTestId("feedback-section").scrollIntoViewIfNeeded();
          await check();
          if (
            info.project.name === "mobile-chromium" &&
            !large &&
            (scheme === "light" || theme === "basic")
          )
            await stableElementShot(
              page,
              page.getByTestId("feedback-section"),
              `fb-settings-${suffix}`,
            );

          await page.request.post("/api/feedback/__done", { data: { id: 3 } });
          await page.reload();
          await expect(
            page.getByRole("dialog", { name: "남겨 주신 의견을 고쳤어요" }),
          ).toBeVisible();
          await check();
          await shot("notice");
        });
      });
    }
  }
}
