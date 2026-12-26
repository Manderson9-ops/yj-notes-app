import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { settle, tallViewport } from "./helpers";

// 질문 상세 대화 화면(T-CX1, docs/design/ask-thread.md §10): CX-1·2·4·5·6 을 360x740(큰 글씨 포함)에서 실제 좌표로 잰다.
// 목업 API(vite-plugins/mock/ask.ts): 1 완료(할 일의 크기 5) · 2 완료(할 일의 크기 1) · 3 위급(할 일의 크기 10) · 7 대화 예시(카드 4장) · 8 후속 10번 · 11 카드 정리 중(잠금). 합성 자료만.

const THEMES = ["basic", "crayon", "forest"] as const;
const VIEW = { width: 360, height: 740 };
test.describe.configure({ timeout: 120_000 });

async function login(page: Page) {
  await page.goto("/");
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "홈" })).toBeVisible();
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

/** 목업의 자료 찾기 모드(로그인한 뒤에만 쿠키를 받는다). */
async function researchMode(page: Page, mode: "off" | "family" | "admin") {
  await page.evaluate(`fetch("/api/research/__mode?mode=${mode}")`);
}

async function boxOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`${selector} 상자가 없어요`);
  return box;
}

async function setup(
  page: Page,
  theme: string,
  large: boolean,
  extra: Record<string, string> = {},
) {
  await page.addInitScript(
    ([t, l, more]) => {
      localStorage.setItem("yj.theme", t ?? "basic");
      localStorage.setItem("yj.recorder", "엄마");
      if (l === "1") localStorage.setItem("yj.largeText", "1");
      for (const [k, v] of Object.entries(JSON.parse(more ?? "{}") as Record<string, string>))
        localStorage.setItem(k, v);
    },
    [theme, large ? "1" : "0", JSON.stringify(extra)],
  );
  await page.setViewportSize(VIEW);
  await login(page);
}

for (const large of [false, true]) {
  for (const theme of THEMES) {
    test(`CX-1: 첫 화면에 한 문장 답·첫 할 일 (${theme}${large ? ", 큰 글씨" : ""})`, async ({
      page,
    }) => {
      await setup(page, theme, large);
      await page.goto("/ask/1");
      const card = page.getByRole("article", { name: "1번째 답" });
      await expect(card).toBeVisible();
      await settle(page);
      const dock = await boxOf(page, "[data-testid='ask-dock']");
      const floor = dock.y;
      const parts: [string, string][] = [
        ["한 문장 답", ".ask-ans .ask-one"],
        ["지금 해 볼 것", ".ask-ans h3 >> text=지금 해 볼 것"],
      ];
      const boxes: [string, { y: number; height: number }][] = [];
      for (const [name, sel] of parts) boxes.push([name, await boxOf(page, sel)]);
      // 첫 할 일은 글자만 잰다(아래의 할 말·까닭은 빼고)
      boxes.push([
        "첫 할 일 글",
        await page.evaluate<{ y: number; height: number }>(
          "(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector(\".ask-ans [data-sec='now'] li\").firstChild); const b = r.getBoundingClientRect(); return { y: b.y, height: b.height }; })()",
        ),
      ]);
      for (const [name, b] of boxes) {
        expect(b.y, `${name} 위쪽`).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height, `${name} 아래쪽(입력 줄 ${String(floor)} 위)`).toBeLessThanOrEqual(
          floor + 0.5,
        );
      }
    });
  }
}

for (const large of [false, true]) {
  test(`CX-2: 입력 줄은 비었을 때 64px 이하, 화면 맨 아래에 붙고, 누르는 곳은 48px 이상 (${large ? "큰 글씨" : "보통"})`, async ({
    page,
  }) => {
    await setup(page, "basic", large);
    for (const path of ["/ask/2", "/ask/7"]) {
      await page.goto(path);
      await expect(page.getByTestId("ask-dock")).toBeVisible();
      await settle(page);
      const dock = await boxOf(page, "[data-testid='ask-dock']");
      expect(dock.height, `${path} 입력 줄 높이`).toBeLessThanOrEqual(64.5);
      // 본문이 짧아도, 길어서 스크롤해도 화면 맨 아래
      expect(Math.abs(dock.y + dock.height - VIEW.height), `${path} 맨 아래`).toBeLessThanOrEqual(
        1,
      );
      await page.evaluate("window.scrollTo(0, 0)");
      const top = await boxOf(page, "[data-testid='ask-dock']");
      expect(
        Math.abs(top.y + top.height - VIEW.height),
        `${path} 맨 위로 스크롤`,
      ).toBeLessThanOrEqual(1);
      await page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");
      const bottom = await boxOf(page, "[data-testid='ask-dock']");
      expect(
        Math.abs(bottom.y + bottom.height - VIEW.height),
        `${path} 맨 아래로 스크롤`,
      ).toBeLessThanOrEqual(1);
      for (const sel of [".ask-dock-btn", ".ask-dock-field"]) {
        for (const loc of await page.locator(sel).all()) {
          const b = await loc.boundingBox();
          expect(b?.height ?? 0, `${path} ${sel}`).toBeGreaterThanOrEqual(47.5);
          expect(b?.width ?? 0, `${path} ${sel} 너비`).toBeGreaterThanOrEqual(47.5);
        }
      }
    }
    // 하단 탭은 이 화면에 없다
    await expect(page.locator("nav.tabbar")).toHaveCount(0);
  });
}

test("CX-2: 가로 넘침 없음(360px, 큰 글씨)", async ({ page }) => {
  await setup(page, "crayon", true);
  for (const path of ["/ask/1", "/ask/7", "/ask/8"]) {
    await page.goto(path);
    await expect(page.getByTestId("ask-dock")).toBeVisible();
    const wide = await page.evaluate(
      "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1",
    );
    expect(wide, `${path} 가로 넘침`).toBe(false);
  }
});

test("CX-4: 위급은 붉은 줄이 스크롤해도 남고, 답 전체가 펼쳐지고, 자료 찾기는 없다", async ({
  page,
}) => {
  await setup(page, "basic", false);
  await researchMode(page, "family");
  await page.goto("/ask/3");
  const bar = page.getByTestId("ask-red-top");
  await expect(bar).toBeVisible();
  await expect(page.getByText("지금 할 일의 크기 10", { exact: true })).toBeVisible();
  // 첫 화면용 짧은 카드가 아니라 전체 구획이 펼쳐진다
  await expect(page.locator("article h3 >> text=자세한 상황")).toBeVisible();
  await expect(page.locator("article h3 >> text=지켜볼 것")).toBeVisible();
  await expect(page.getByTestId("ask-research")).toHaveCount(0);
  await page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");
  await settle(page);
  const b = await boxOf(page, "[data-testid='ask-red-top']");
  expect(Math.abs(b.y), "붉은 줄은 화면 맨 위에 붙어 있다").toBeLessThanOrEqual(1);
});

test("CX-4: 잠금 중에도 위급 글은 보낼 수 있고, 일반 글은 보낼 수 없다", async ({ page }) => {
  await setup(page, "basic", false);
  await page.goto("/ask/11");
  const field = page.getByRole("textbox", { name: "이어서 궁금한 것" });
  const send = page.getByRole("button", { name: "보내기", exact: true });
  await expect(page.getByTestId("ask-chat-lock")).toHaveText(/카드를 정리하는 중/);
  await field.fill("이어서 묻고 싶은 것");
  await expect(send).toBeDisabled();
  await field.fill("자다가 경련을 했어요");
  await expect(send).toBeEnabled();
  await expect(page.getByText(/지금 바로 119/).first()).toBeVisible();
});

for (const theme of THEMES) {
  for (const scheme of ["light", "dark"] as const) {
    for (const contrast of ["normal", "high"] as const) {
      test(`CX-5: 질문 상세·메뉴 시트 axe 심각 0 (${theme} ${scheme} ${contrast})`, async ({
        browser,
      }) => {
        const ctx = await browser.newContext({ colorScheme: scheme, viewport: VIEW });
        const page = await ctx.newPage();
        await setup(page, theme, false, contrast === "high" ? { "yj.contrast": "high" } : {});
        await page.goto("/ask/7");
        await expect(page.getByTestId("ask-dock")).toBeVisible();
        await tallViewport(page);
        expect(await seriousViolations(page)).toEqual([]);
        await page.setViewportSize(VIEW);
        await page.getByRole("button", { name: "메뉴", exact: true }).click();
        await expect(page.getByRole("button", { name: "질문 지우기" })).toBeVisible();
        expect(await seriousViolations(page)).toEqual([]);
        for (const loc of await page.locator(".ask-sheet .menu-item, .ask-sheet .btn").all()) {
          if (!(await loc.isVisible())) continue;
          const b = await loc.boundingBox();
          expect(b?.height ?? 0).toBeGreaterThanOrEqual(47.5);
        }
        await ctx.close();
      });
    }
  }
}

test("CX-6: 가족 기기는 /research/found 를 부르지 않고 검토 단추도 없다", async ({ page }) => {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/research/found")) urls.push(r.url());
  });
  await setup(page, "basic", false);
  await researchMode(page, "family");
  await page.goto("/ask/1");
  await expect(page.getByTestId("ask-research")).toBeVisible();
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  await expect(page.getByRole("button", { name: "질문 지우기" })).toBeVisible();
  await expect(page.getByRole("button", { name: "찾은 자료 검토하기" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "바로 검토하기" })).toHaveCount(0);
  expect(urls).toEqual([]);
});

test("CX-6: 관리자 기기만 시트를 열 때 /research/found 를 부르고 그 자리에서 결정한다", async ({
  page,
}) => {
  const urls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/research/found")) urls.push(r.url());
  });
  await setup(page, "basic", false);
  await researchMode(page, "admin");
  await page.goto("/ask/1");
  const review = page.getByRole("button", { name: "바로 검토하기" });
  await expect(review).toBeVisible();
  expect(urls).toEqual([]);
  await review.click();
  await expect(page.getByTestId("found-review")).toBeVisible();
  expect(urls.length).toBeGreaterThan(0);
});

test("처음 자리: 목록을 내린 채 끝난 질문을 누르면 카드 첫 줄이 보이는 자리에 선다", async ({
  page,
}) => {
  await setup(page, "basic", true);
  await page.goto("/ask");
  await expect(page.locator("a.ask-row")).toHaveCount(6);
  await page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");
  expect(Number(await page.evaluate("window.scrollY"))).toBeGreaterThan(0);
  await page.locator("a.ask-row[href='/ask/2']").click();
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible();
  await settle(page);
  const dock = await boxOf(page, "[data-testid='ask-dock']");
  const badge = await boxOf(page, ".ask-ans .ask-level");
  expect(badge.y).toBeGreaterThanOrEqual(0);
  expect(badge.y + badge.height).toBeLessThanOrEqual(dock.y + 0.5);
});

test("처음 자리: 아직 답이 없는 질문을 누르면 맨 위부터 보인다", async ({ page }) => {
  await setup(page, "basic", true);
  await page.goto("/ask");
  await page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");
  await page.locator("a.ask-row[href='/ask/4']").click();
  await expect(page.getByRole("heading", { level: 1, name: "질문" })).toBeVisible();
  await settle(page);
  expect(Number(await page.evaluate("window.scrollY"))).toBe(0);
});

for (const large of [false, true]) {
  test(`CX-4: 위급 질문을 열면 단계 배지가 붉은 줄에 가리지 않고, 행동 구획이 먼저다 (${large ? "큰 글씨" : "보통"})`, async ({
    page,
  }) => {
    await setup(page, "basic", large);
    await page.goto("/ask/3");
    await expect(page.getByText("지금 할 일의 크기 10", { exact: true })).toBeVisible();
    await settle(page);
    const bar = await boxOf(page, "[data-testid='ask-red-top']");
    const badge = await boxOf(page, "article .ask-level");
    expect(badge.y, "배지는 붉은 줄 아래").toBeGreaterThanOrEqual(bar.y + bar.height - 0.5);
    const heads = await page.locator("article h3").allTextContents();
    expect(heads.slice(0, 3)).toEqual(["지금 해 볼 것", "피할 것", "상의할 때"]);
    await expect(page.getByText("아래 답변은 연락한 뒤에 읽어 주세요.")).toBeVisible();
  });
}

test("근거와 한계: 접혀 있다가 펼치면 「열기」가 48x48 이상이고, 큰 글씨에서 가로로 넘치지 않는다", async ({
  page,
}) => {
  await setup(page, "basic", true);
  await page.goto("/ask/1");
  const basis = page.locator(".ask-ans details.ask-basis");
  await expect(basis).toBeVisible();
  const open = basis.locator("a.ask-open").first();
  await expect(open).toBeHidden();
  await basis.locator("summary").click();
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  const b = await boxOf(page, ".ask-ans details.ask-basis a.ask-open");
  expect(b.width).toBeGreaterThanOrEqual(47.5);
  expect(b.height).toBeGreaterThanOrEqual(47.5);
  const wide = await page.evaluate(
    "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1",
  );
  expect(wide, "가로 넘침").toBe(false);
});

test("자료 캡슐: 「열기」는 48x48 이상, 확보할 자료에는 펼침 쐐기가 있다", async ({ page }) => {
  await setup(page, "basic", false);
  await researchMode(page, "admin");
  await page.goto("/ask/1");
  const open = page.locator(".ask-capsule a.ask-open").first();
  await expect(open).toBeVisible();
  const b = await boxOf(page, ".ask-capsule a.ask-open");
  expect(b.width).toBeGreaterThanOrEqual(47.5);
  expect(b.height).toBeGreaterThanOrEqual(47.5);
  await expect(page.locator(".ask-needs svg.chevron")).toHaveCount(1);
  await page.getByRole("button", { name: "바로 검토하기" }).click();
  const o2 = await boxOf(page, "[data-testid='found-review'] a.ask-open");
  expect(o2.width).toBeGreaterThanOrEqual(47.5);
  expect(o2.height).toBeGreaterThanOrEqual(47.5);
  const buttons = page.locator("[data-testid='found-review'] .ask-decide .btn");
  const n = await buttons.count();
  if (n >= 2) {
    const x = await buttons.nth(0).boundingBox();
    const y = await buttons.nth(1).boundingBox();
    expect((y?.x ?? 0) - ((x?.x ?? 0) + (x?.width ?? 0))).toBeGreaterThanOrEqual(4);
  }
});

test("조각을 못 받는 오프라인에서도 /ask/3 의 붉은 줄·메뉴·헤더가 남는다", async ({
  page,
  context,
}) => {
  await setup(page, "basic", false);
  await page.goto("/ask/3");
  await expect(page.getByTestId("ask-red-top")).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  await expect(page.getByTestId("ask-sheet")).toBeVisible();
  await expect(page.getByTestId("ask-red-top")).toBeVisible();
  await page.getByRole("button", { name: "닫기" }).click();
  // 오프라인에서 「의견」을 눌러도 화면이 남는다(짚기 조각을 못 받아도 앱이 멈추지 않고, 짚기 모드에 갇히지 않는다)
  await page.getByTestId("feedback-open").click();
  await expect(page.getByTestId("ask-red-top")).toBeVisible();
  await expect(page.getByTestId("feedback-open")).toBeVisible();
  await expect(page.getByTestId("ask-dock")).toBeVisible();
});

test("글자를 쳐도 화면이 밀리지 않고, Tab 으로 옮긴 버튼은 입력 줄 위에 있다", async ({
  page,
  browserName,
}) => {
  await setup(page, "basic", false);
  await page.goto("/ask/7");
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible();
  await settle(page);
  await page.evaluate("window.scrollTo(0, 300)");
  const before = Number(await page.evaluate("window.scrollY"));
  expect(before).toBe(300);
  await page.getByRole("textbox", { name: "이어서 궁금한 것" }).focus();
  await page.evaluate("window.scrollTo(0, 300)");
  await page.keyboard.type("가나다라마바사아자차");
  expect(Number(await page.evaluate("window.scrollY"))).toBe(300);
  // Tab 이동: 줄기 안 포커스가 입력 줄에 가려지지 않는다(크로미움만 잰다 — 웹킷은 포커스 이동 스크롤이 scroll-margin 을 따르지 않고 늦게 움직여 같은 잣대로 잴 수 없다)
  if (browserName !== "chromium") return;
  await page.evaluate("window.scrollTo(0, 0)");
  await page.evaluate("document.activeElement && document.activeElement.blur()");
  let seen = 0;
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate<{ bottom: number; dockTop: number } | null>(`(() => {
      const a = document.activeElement;
      const dock = document.querySelector(".ask-dock");
      if (!a || !dock || !a.closest(".ask-flow")) return null;
      return { bottom: a.getBoundingClientRect().bottom, dockTop: dock.getBoundingClientRect().top };
    })()`);
    if (r) {
      seen++;
      expect(r.bottom, "포커스 버튼은 입력 줄 위").toBeLessThanOrEqual(r.dockTop + 0.5);
    }
  }
  expect(seen).toBeGreaterThan(3);
});

test("시트에서 다시 답변을 보내면 시트가 닫힌 다음 「대화」 제목으로 포커스가 간다", async ({
  page,
}) => {
  await setup(page, "basic", false);
  await page.goto("/ask/2");
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible();
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  await page.getByRole("button", { name: "가족 의견·공유" }).click();
  await page.getByRole("button", { name: "도움이 안 됐어요", exact: true }).click();
  await page.getByRole("radio", { name: "이미 해 봤어요", exact: true }).click();
  await page.getByRole("button", { name: "다시 답변 받기" }).click();
  await expect(page.getByTestId("ask-sheet")).toBeHidden();
  await expect(page.locator("#ask-chat")).toBeFocused();
  await expect(page.getByTestId("ask-announce")).toContainText("다시 답변을 요청했어요");
});

test("오프라인에서 「비슷한 알림장·자료」를 열면 빈 시트 대신 이유가 보인다", async ({
  page,
  context,
}) => {
  await setup(page, "basic", false);
  await page.goto("/ask/1");
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("button", { name: "메뉴", exact: true }).click();
  await page.getByRole("button", { name: "비슷한 알림장·자료" }).click();
  await expect(page.getByTestId("ask-instant-error")).toHaveText("연결을 확인해 주세요");
});

test("아래에 새 글이 오면 불투명한 버튼이 뜨고, 누르면 그 글로 포커스가 간다", async ({ page }) => {
  let more = false;
  await page.route("**/api/ask/11", async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { turns: Record<string, unknown>[] };
    const last = body.turns.at(-1);
    if (more && last)
      body.turns.push({
        ...last,
        id: 9001,
        seq: Number(last.seq) + 1,
        body: "새로 온 말 (합성)",
        status: "done",
        reply: "새로 온 짧은 답 (합성)",
        cardStatus: "none",
        cardVersion: null,
      });
    await route.fulfill({ response: res, json: body });
  });
  await setup(page, "basic", false);
  await page.goto("/ask/11");
  await expect(page.getByTestId("ask-dock")).toBeVisible();
  await settle(page);
  await page.evaluate("window.scrollTo(0, 0)");
  more = true;
  const btn = page.getByTestId("ask-newbelow");
  await expect(btn).toBeVisible({ timeout: 15_000 });
  expect(Number(await page.evaluate("window.scrollY"))).toBe(0);
  const bg = await btn.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).not.toMatch(/transparent|rgba\(.*, 0\)/);
  expect((await btn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
  await btn.click();
  await expect(btn).toBeHidden();
  await expect(page.locator(".ask-flow > li:focus")).toContainText("새로 온 말 (합성)");
});
