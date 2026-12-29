import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { settle, stableShot, tallViewport } from "./helpers";

// T-U1: 가족이 함께 보는 화면(홈 「오늘」 카드, 이정표, 검진용 한 장, 알림장 후보·반응). FAKE mock API 의 합성 자료만.

const THEMES = ["basic", "crayon", "forest"] as const;
/** 판정 낱말·퍼센트(인계서 §1). 상담 안내 글에는 없어야 한다. */
const VERDICT =
  /정상|지연|늦|느[리린려]|빠[르른를]|빨[라랐리]|통과|미달|%|점수\s*\d|\d+\s*개(?!월)/;

async function login(page: Page, base = "") {
  // 「만든 날」·「1년 전 오늘」이 그림에 들어가므로 시각을 고정한다(목업의 오늘과 같은 날).
  await page.clock.setFixedTime(new Date("2021-03-06T03:00:00.000Z"));
  // 홈 「마지막 동기화」는 목업 서버의 실제 시각에서 와 고정 시각과 어긋난다: 같은 날 기준으로 맞춘다.
  await page.route("**/api/overview", async (route) => {
    const res = await route.fetch({ maxRetries: 3 });
    const body = (await res.json()) as { lastIngest: { at: string } | null };
    if (body.lastIngest) body.lastIngest.at = "2021-03-03T03:00:00.000Z";
    await route.fulfill({ response: res, json: body });
  });
  await page.goto(`${base}/`);
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "홈" })).toBeVisible();
}

async function prefs(page: Page, theme = "basic", large = false, recorder = true) {
  await page.addInitScript(
    ([t, l, r]) => {
      localStorage.setItem("yj.theme", t ?? "basic");
      if (l === "1") localStorage.setItem("yj.largeText", "1");
      if (r === "1") localStorage.setItem("yj.recorder", "엄마");
    },
    [theme, large ? "1" : "0", recorder ? "1" : "0"],
  );
}

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

async function noHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    ),
  ).toBeLessThanOrEqual(0);
}

const item = (page: Page, name: RegExp) => page.getByRole("article", { name });

test("홈: 채운 주 버튼은 하나, 오늘 하나에 답하면 고른 답과 「답 고치기」가 보인다", async ({
  page,
}) => {
  await prefs(page);
  await login(page);
  const card = page.getByRole("region", { name: "오늘 하나만" });
  await expect(card).toBeVisible();
  await expect(page.locator("main .btn-primary")).toHaveCount(1);
  await expect(page.locator("main .btn-primary")).toHaveText("오늘 기록하기");
  await expect(page.getByRole("link", { name: /1년 전 오늘/ })).toContainText("3월 6일");
  await expect(card.getByRole("link", { name: /CDC/ })).toHaveCount(0);
  await expect(card.getByText("답하는 사람: 엄마")).toBeVisible();
  const text = await card.locator(".ms-text").innerText();
  await card.getByRole("button", { name: "아직 못 봤어요" }).click();
  await expect(card.getByText("「아직 못 봤어요」로 적었어요")).toBeVisible();
  await expect(card.locator(".ms-text")).toHaveText(text);
  await expect(card.locator("div:focus .ms-text")).toHaveText(text);
  // 다시 연 홈은 한 줄과 링크다.
  await page.reload();
  await expect(card.getByText("오늘은 답했어요")).toBeVisible();
  await expect(card.getByRole("link", { name: "답 고치기" })).toHaveCount(0);
  await card.getByRole("link", { name: "이정표 모두 보기" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "발달 이정표" })).toBeVisible();
});

test("이정표 답은 다른 브라우저 문맥에서도 보인다", async ({ page, browser }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  const first = item(page, /그림책의 물건 이름/);
  await first.getByRole("radio", { name: "집에서 봤어요" }).click();
  await expect(first.getByTestId("ms-who")).toContainText("엄마");

  // 두 번째 기기: 같은 목업 서버 저장소(쿠키)를 본다.
  const other = await browser.newContext();
  await other.addCookies(await page.context().cookies());
  await other.addInitScript(() => {
    localStorage.setItem("yj.recorder", "아빠");
  });
  const second = await other.newPage();
  await second.goto("/milestones");
  const same = item(second, /그림책의 물건 이름/);
  await expect(same.getByRole("radio", { name: "집에서 봤어요" })).toBeChecked();
  await expect(same.getByTestId("ms-who")).toContainText("엄마");
  const cleared = second.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().includes("/api/milestones/"),
  );
  await same.getByRole("button", { name: "답 지우기" }).click();
  await cleared;
  await expect(same.getByRole("radio", { name: "집에서 봤어요" })).not.toBeChecked();
  await page.reload();
  await expect(first.getByRole("radio", { name: "집에서 봤어요" })).not.toBeChecked();

  // 화면을 다시 보면(포커스) 새로 고침 없이 다른 가족의 답을 읽는다.
  const answered = second.waitForResponse((r) => r.request().method() === "PUT");
  await same.getByRole("radio", { name: "아직 못 봤어요" }).click();
  await answered;
  await expect(first.getByRole("radio", { name: "아직 못 봤어요" })).not.toBeChecked();
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  await expect(first.getByRole("radio", { name: "아직 못 봤어요" })).toBeChecked();
  await expect(first.getByTestId("ms-who")).toContainText("아빠");
  await other.close();
});

test("나이 칩은 주소에 남고 상담 안내는 늘 보인다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  await expect(page.getByRole("radio", { name: "30개월" })).toBeChecked();
  await expect(page.getByTestId("ms-consult")).toContainText("발달 선별검사를 대신하지 않아요");
  await page.getByRole("radio", { name: "36개월" }).click();
  await expect(page).toHaveURL(/\?age=36$/);
  await page.reload();
  await expect(page.getByRole("radio", { name: "36개월" })).toBeChecked();
  await expect(page.getByTestId("ms-consult")).toBeVisible();
});

test("검진용 한 장: 판정 낱말·퍼센트 0, 인쇄하면 A4 한 장", async ({ page }, info) => {
  await prefs(page);
  await login(page);
  await page.goto("/library/checkups");
  await page.getByRole("link", { name: "검진 때 가져갈 한 장" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "아직 답하지 않았어요" })).toBeVisible();
  for (const name of ["집에서 봤어요", "아직 못 봤어요", "잘 모르겠어요", "물어볼 것"])
    await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  expect(await page.locator("main").innerText()).not.toMatch(VERDICT);
  await page.getByRole("textbox", { name: "물어볼 것" }).fill("합성 질문: 잠드는 시간");
  if (info.project.name === "mobile-chromium") {
    await stableShot(page, "milestones-summary-basic-light", true);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".shell-header")).toBeHidden();
    await expect(page.locator(".tabbar")).toBeHidden();
    await expect(page.getByRole("button", { name: "인쇄하기" })).toBeHidden();
    await expect(page.locator(".ms-print-memo")).toHaveText("합성 질문: 잠드는 시간");
  }
});

/** 실제 목록 크기(한 월령 17개, 30자 안팎)의 합성 자료. */
const REAL_SIZE = {
  ageMonths: 31,
  noteDate: "2020-05-02",
  items: Array.from({ length: 17 }, (_, i) => ({
    id: `SYN-${String(i + 1)}`,
    domain: "언어",
    ageMonth: 30,
    text: `합성 이정표 ${String(i + 1)}: 그림책을 보며 아는 물건 이름을 말해요`,
    source: {
      name: "미국 질병통제예방센터(CDC)",
      url: "https://www.cdc.gov/act-early/milestones/30-months.html",
    },
    check: null,
    candidates: [],
  })),
};

test("검진용 한 장은 실제 크기의 목록도 A4 한 장이다", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-chromium", "page.pdf 는 Chromium 만");
  await page.route("**/api/milestones", (r) => r.fulfill({ json: REAL_SIZE }));
  // 가장 넓게 차지하는 조합: 숲 테마·큰 글씨·여백 1인치
  await prefs(page, "forest", true);
  await login(page);
  await page.goto("/milestones/summary");
  await expect(page.getByRole("listitem")).toHaveCount(17);
  const memo = [1, 2, 3, 4, 5].map((n) => `합성 질문 ${String(n)}: 잠드는 시간이 궁금해요`);
  await page.getByRole("textbox", { name: "물어볼 것" }).fill(memo.join("\n"));
  await page.emulateMedia({ media: "print" });
  const margin = { top: "1in", bottom: "1in", left: "1in", right: "1in" };
  const pdf = (await page.pdf({ format: "A4", margin })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

test("알림장 후보 칩은 그 이정표로 가고, 반응은 남기고 취소한다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/notes/2020-03-05");
  await expect(page.getByText("낱말이 비슷해서 고른 후보예요.")).toBeVisible();
  const heart = page.getByRole("button", { name: "마음 남기기" });
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("textbox", { name: "짧은 메모" }).fill("합성 메모");
  await page.getByRole("button", { name: "메모 남기기" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "합성 메모" })).toContainText("엄마");
  await page.reload();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await rest(page);
  await heart.click();
  await expect(heart).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("아직 남긴 사람이 없어요.")).toBeVisible();

  await page
    .getByRole("link", { name: /두 발을|다른 것처럼/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/milestones\?age=30#MS-30-4$/);
  await expect(page.locator("#MS-30-4")).toBeFocused();
  await expect(page.locator("#MS-30-4")).toBeInViewport();
});

test("먼저 열어 둔 상세의 하트는 다른 기기에서 남긴 메모를 지우지 않는다", async ({
  page,
  browser,
}) => {
  await prefs(page);
  await login(page);
  await page.goto("/notes/2020-03-05");
  const heart = page.getByRole("button", { name: "마음 남기기" });
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  // 같은 기록자의 다른 기기: 같은 목업 서버 저장소(쿠키)를 본다.
  const other = await browser.newContext();
  await other.addCookies(await page.context().cookies());
  await other.addInitScript(() => {
    localStorage.setItem("yj.recorder", "엄마");
  });
  const second = await other.newPage();
  await second.goto("/notes/2020-03-05");
  await second.getByRole("textbox", { name: "짧은 메모" }).fill("합성 다른 기기 메모");
  await second.getByRole("button", { name: "메모 남기기" }).click();
  const mine = second.getByRole("listitem").filter({ hasText: "합성 다른 기기 메모" });
  await expect(mine).toBeVisible();

  const put = page.waitForResponse((r) => r.request().method() === "PUT");
  await heart.click();
  await put;
  await second.reload();
  await expect(mine).toBeVisible();
  await expect(page.getByRole("textbox", { name: "짧은 메모" })).toHaveValue("합성 다른 기기 메모");
  await other.close();
});

test("홈 답을 두 번 두드려도 두 번째 누름이 다른 화면으로 가지 않는다", async ({ page }) => {
  await prefs(page);
  await login(page);
  const card = page.getByRole("region", { name: "오늘 하나만" });
  const link = card.getByRole("link", { name: "이정표 모두 보기" });
  await settle(page);
  for (const name of ["집에서 봤어요", "아직 못 봤어요", "잘 모르겠어요"])
    await expect(card.getByRole("button", { name })).toBeVisible();
  await link.scrollIntoViewIfNeeded();
  const before = await link.boundingBox();
  const button = card.getByRole("button", { name: "아직 못 봤어요" });
  const pressed = await button.boundingBox();
  await button.click();
  await expect(card.getByText("「아직 못 봤어요」로 적었어요")).toBeVisible();
  // 카드가 줄지 않아 아래 링크들이 누른 자리로 올라오지 않는다.
  expect(await link.boundingBox()).toEqual(before);
  // 새 「답 고치기」도 방금 누른 자리에 오지 않는다(스크롤이 그대로인 화면 좌표).
  const edit = card.getByRole("link", { name: "답 고치기" });
  const fix = await edit.boundingBox();
  expect(fix?.height).toBeGreaterThanOrEqual(47.5);
  expect(fix?.y).toBeGreaterThanOrEqual((pressed?.y ?? 0) + (pressed?.height ?? Infinity));
  await edit.click();
  await expect(page).toHaveURL(/\/milestones#MS-/);
  const id = new URL(page.url()).hash.slice(1);
  await expect(page.locator(`#${id}`)).toBeFocused();
  await expect(page.locator(`#${id}`)).toBeInViewport();
});

const scrollY = (page: Page) => page.evaluate<number>("window.scrollY");
/** 두 번 두드림으로 보지 않을 만큼 기다린다. */
const rest = (page: Page) => page.waitForTimeout(1_100);
const toBottom = (page: Page) =>
  page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)");

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("홈에서 답하고 저장 전에 옮겨 가도 목록이 나온다", async ({ page }) => {
  await page.route("**/api/milestones**", async (route) => {
    await later(600);
    await route.continue();
  });
  await prefs(page);
  await login(page);
  const card = page.getByRole("region", { name: "오늘 하나만" });
  await card.getByRole("button", { name: "집에서 봤어요" }).click();
  await page.waitForTimeout(200);
  await card.getByRole("link", { name: "이정표 모두 보기" }).click();
  await expect(page.getByRole("article")).not.toHaveCount(0);
  await expect(item(page, /그림책의 물건 이름/).getByTestId("ms-who")).toContainText("엄마");
});

test("깨진 # 주소도 화면이 나온다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones#%");
  await expect(page.getByRole("heading", { level: 1, name: "발달 이정표" })).toBeVisible();
  await expect(page.getByRole("article")).not.toHaveCount(0);
});

test("저장 실패는 화면을 옮겨도 보이고 그 항목으로 간다", async ({ page }) => {
  let fail = true;
  await page.route("**/api/milestones/*", async (route) => {
    if (!fail) return route.continue();
    await later(600);
    await route.fulfill({ status: 500, json: { error: "x", message: "합성 오류" } });
  });
  await prefs(page);
  await login(page);
  const card = page.getByRole("region", { name: "오늘 하나만" });
  await card.getByRole("button", { name: "집에서 봤어요" }).click();
  await card.getByRole("link", { name: "이정표 모두 보기" }).click();
  const unsaved = page.getByText("저장하지 못한 답이 있어요");
  await expect(unsaved).toBeVisible();
  await page.getByRole("link", { name: "검진 때 가져갈 한 장" }).click();
  await expect(unsaved).toBeVisible();
  await page.getByRole("link", { name: "그 항목 보기" }).click();
  const target = item(page, /그림책의 물건 이름/);
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  const close = page.getByRole("button", { name: "닫기" });
  expect((await close.boundingBox())?.height).toBeGreaterThanOrEqual(48);
  await noHorizontalOverflow(page);
  // 아래 탭에 반쯤 가린 칩이 걸리지 않게 화면을 길게 편 뒤 본다.
  const size = page.viewportSize();
  await tallViewport(page);
  expect(await seriousViolations(page)).toEqual([]);
  if (size) await page.setViewportSize(size);
  fail = false;
  await target.getByRole("radio", { name: "집에서 봤어요" }).click();
  await expect(unsaved).toHaveCount(0);
  await expect(target.getByTestId("ms-who")).toContainText("엄마");
});

test("마음을 취소해도 쓰던 메모는 남는다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/notes/2020-03-05");
  const heart = page.getByRole("button", { name: "마음 남기기" });
  await heart.click();
  await expect(page.getByRole("listitem").filter({ hasText: "엄마" })).toBeVisible();
  const memo = page.getByRole("textbox", { name: "짧은 메모" });
  await memo.fill("합성 메모");
  await rest(page);
  await heart.click();
  await expect(page.getByText("아직 남긴 사람이 없어요.")).toBeVisible();
  await expect(memo).toHaveValue("합성 메모");
});

for (const large of [false, true]) {
  for (const theme of THEMES) {
    for (const scheme of ["light", "dark"] as const) {
      test.describe(`가족 화면 ${theme} ${scheme}${large ? " 큰 글씨" : ""}`, () => {
        test.use({ colorScheme: scheme });
        test.setTimeout(90_000);
        test("axe 0, 터치 48px, 가로 넘침 없음", async ({ page }, info) => {
          await prefs(page, theme, large, false);
          await login(page);
          const check = async (name: string, shot = true) => {
            await settle(page);
            await noHorizontalOverflow(page);
            for (const loc of await page.locator("main :is(.chip, .btn, .ms-chip, a.card)").all()) {
              const box = await loc.boundingBox();
              if (box) expect(box.height, name).toBeGreaterThanOrEqual(47.5);
            }
            await tallViewport(page);
            expect(await seriousViolations(page), name).toEqual([]);
            if (shot && info.project.name === "mobile-chromium" && !large && scheme === "light")
              await stableShot(page, `${name}-${theme}-${scheme}`, true);
            await page.setViewportSize({ width: 360, height: 740 });
          };
          await expect(page.getByRole("region", { name: "오늘 하나만" })).toBeVisible();
          await check("home-today");
          await page.goto("/milestones");
          await expect(item(page, /두 발을 모아/)).toBeVisible();
          await check("milestones");
          await page.goto("/milestones/summary");
          await expect(page.getByRole("button", { name: "인쇄하기" })).toBeVisible();
          await check("milestones-summary-empty-recorder");
          await page.goto("/notes/2020-03-05");
          await expect(page.getByRole("heading", { level: 2, name: "가족 반응" })).toBeVisible();
          await page.getByRole("radio", { name: "할머니" }).click();
          await page.getByRole("button", { name: "마음 남기기" }).click();
          await expect(page.getByRole("listitem").filter({ hasText: "할머니" })).toBeVisible();
          await check("note-family");

          // 답한 상태: 홈의 「답 고치기」, 이정표의 「답 지우기」·지켜봐요, 채워진 요약.
          await page.evaluate('localStorage.setItem("yj.recorder", "엄마")');
          await page.goto("/");
          const today = page.getByRole("region", { name: "오늘 하나만" });
          await today.getByRole("button", { name: "아직 못 봤어요" }).click();
          await expect(today.getByRole("link", { name: "답 고치기" })).toBeVisible();
          await check("home-answered", false);
          await page.goto("/milestones");
          await expect(page.getByRole("button", { name: "답 지우기" }).first()).toBeVisible();
          await expect(page.getByRole("link", { name: "물어보기" }).first()).toBeVisible();
          await check("milestones-answered", false);
          await page.goto("/milestones/summary");
          await expect(
            page.getByRole("listitem").filter({ hasText: "합성 이정표" }),
          ).not.toHaveCount(0);
          await check("milestones-summary-filled", false);
        });
      });
    }
  }
}

/** 앱 앞에 두는 작은 중계 서버: 첫 저장(PUT)만 4초 늦춘다. 화면이 닫혀도 받은 요청은 끝까지 넘긴다. */
async function slowFirstPut(target: string) {
  const upstream = new URL(target);
  let puts = 0;
  let finished: () => void = () => undefined;
  const delayed = new Promise<void>((r) => (finished = r));
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const first = req.method === "PUT" && puts++ === 0;
      const forward = () => {
        const out = request(
          {
            host: upstream.hostname,
            port: upstream.port,
            method: req.method,
            path: req.url,
            headers: req.headers,
          },
          (from) => {
            res.writeHead(from.statusCode ?? 502, from.headers);
            from.pipe(res);
            if (first) from.on("end", finished);
          },
        );
        out.on("error", () => res.destroy());
        out.end(Buffer.concat(chunks));
      };
      if (first) setTimeout(forward, 4_000);
      else forward();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url, delayed, close };
}

async function answerOf(page: Page, base: string, id: string) {
  const res = await page.request.get(`${base}/api/milestones`);
  const body = (await res.json()) as { items: { id: string; check: { answer: string } | null }[] };
  return body.items.find((i) => i.id === id)?.check?.answer ?? null;
}

for (const leave of ["새로 고침", "다른 주소 이동"] as const) {
  test(`앞 저장이 느려도 뒤에 누른 답이 남는다: 바로 ${leave}`, async ({ page, baseURL }) => {
    const relay = await slowFirstPut(baseURL ?? "");
    try {
      await prefs(page);
      await login(page, relay.url);
      await page.goto(`${relay.url}/milestones`);
      const target = item(page, /그림책의 물건 이름/);
      await target.getByRole("radio", { name: "집에서 봤어요" }).click();
      await target.getByRole("radio", { name: "아직 못 봤어요" }).click();
      if (leave === "새로 고침") await page.reload();
      else {
        await page.goto(`${relay.url}/library`);
        await page.goto(`${relay.url}/milestones`);
      }
      await relay.delayed;
      expect(await answerOf(page, relay.url, "MS-30-1")).toBe("not_yet");
      await expect(target.getByRole("radio", { name: "아직 못 봤어요" })).toBeChecked({
        timeout: 10_000,
      });
    } finally {
      relay.close();
    }
  });
}

test("저장이 끝나기 전에 새로 고쳐도 화면이 저절로 맞춰진다", async ({ page, baseURL }) => {
  const relay = await slowFirstPut(baseURL ?? "");
  try {
    await prefs(page);
    await login(page, relay.url);
    await page.goto(`${relay.url}/milestones`);
    const radio = item(page, /그림책의 물건 이름/).getByRole("radio", { name: "집에서 봤어요" });
    await radio.click();
    await page.reload();
    await expect(radio).not.toBeChecked();
    await expect(radio).toBeChecked({ timeout: 10_000 });
  } finally {
    relay.close();
  }
});

test("새 화면은 맨 위에서 시작하고, 나이만 바꾸면 자리를 지킨다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await expect(page.getByRole("region", { name: "오늘 하나만" })).toBeVisible();
  await settle(page);
  await toBottom(page);
  await page.getByRole("link", { name: "이정표 모두 보기" }).click();
  await expect(page.getByRole("article")).not.toHaveCount(0);
  expect(await scrollY(page)).toBe(0);

  await toBottom(page);
  await page.getByRole("link", { name: "검진 때 가져갈 한 장" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "검진 때 가져갈 한 장" })).toBeVisible();
  expect(await scrollY(page)).toBe(0);

  await page.goto("/milestones");
  const ask = page.getByRole("link", { name: "물어보기" }).first();
  await ask.scrollIntoViewIfNeeded();
  expect(await scrollY(page)).toBeGreaterThan(0);
  await ask.click();
  await expect(page.getByRole("textbox").first()).toHaveValue(/항목은 아직 못 봤어요/);
  expect(await scrollY(page)).toBe(0);

  await page.goto("/milestones");
  const age = page.getByRole("radio", { name: "36개월" });
  await expect(age).toBeVisible();
  await page.evaluate("window.scrollTo(0, 40)");
  await age.click();
  await expect(page).toHaveURL(/age=36/);
  expect(await scrollY(page)).toBe(40);
});

test("못 본 메모가 있으면 취소하지 않고 알리며, 한 번 더 누르면 지운다", async ({
  page,
  browser,
}) => {
  await prefs(page);
  await login(page);
  await page.goto("/notes/2020-03-05");
  const heart = page.getByRole("button", { name: "마음 남기기" });
  await heart.click();
  await expect(page.getByRole("listitem").filter({ hasText: "엄마" })).toBeVisible();

  const other = await browser.newContext();
  await other.addCookies(await page.context().cookies());
  await other.addInitScript(() => {
    localStorage.setItem("yj.recorder", "엄마");
  });
  const second = await other.newPage();
  await second.goto("/notes/2020-03-05");
  await second.getByRole("textbox", { name: "짧은 메모" }).fill("합성 다른 기기 메모");
  await second.getByRole("button", { name: "메모 남기기" }).click();
  await expect(second.getByRole("listitem").filter({ hasText: "합성 다른 기기" })).toBeVisible();

  await heart.click();
  await expect(page.getByRole("alert")).toContainText("지우지 않았어요");
  await expect(page.getByRole("textbox", { name: "짧은 메모" })).toHaveValue("합성 다른 기기 메모");
  await rest(page);
  await heart.click();
  await expect(page.getByText("아직 남긴 사람이 없어요.")).toBeVisible();
  await other.close();
});

for (const first of ["메모 남기기", "마음 남기기", "취소"]) {
  for (const second of ["마음 남기기", "메모 남기기"]) {
    const what = first === "취소" ? "취소" : `${first}로 남기기`;
    test(`${what}가 거절된 뒤 「${second}」를 누른다`, async ({ page, browser }) => {
      const cancel = first === "취소";
      await prefs(page);
      await login(page);
      await page.goto("/notes/2020-03-05");
      const heart = page.getByRole("button", { name: "마음 남기기" });
      const memo = page.getByRole("textbox", { name: "짧은 메모" });
      const mine = page.getByRole("listitem").filter({ hasText: "엄마" });
      if (cancel) {
        await heart.click();
        await expect(mine).toBeVisible();
      }
      await expect(memo).toBeVisible();

      // 누르기 전에 이 화면이 다시 읽지 않게 잡아 둔다(창 포커스로 먼저 읽으면 거절이 아니라 본 메모다).
      let holding = true;
      await page.route("**/api/notes/2020-03-05", (route) =>
        holding ? undefined : route.continue(),
      );
      // 같은 서버를 보는 다른 기기가 그사이 메모를 남긴다.
      const other = await browser.newContext();
      await other.addCookies(await page.context().cookies());
      await other.addInitScript(() => {
        localStorage.setItem("yj.recorder", "엄마");
      });
      const there = await other.newPage();
      await there.goto("/notes/2020-03-05");
      await there.getByRole("textbox", { name: "짧은 메모" }).fill("합성 다른 기기 메모");
      await there.getByRole("button", { name: "메모 남기기" }).click();
      await expect(there.getByRole("listitem").filter({ hasText: "합성 다른 기기" })).toBeVisible();
      await other.close();

      if (!cancel) await memo.fill("합성 내 메모");
      await (cancel ? heart : page.getByRole("button", { name: first })).click();
      holding = false;
      await expect(page.getByRole("alert")).toContainText("이 화면에 없던 메모가 있어");
      await expect(mine).toContainText("합성 다른 기기 메모");
      if (cancel && second === "메모 남기기") await memo.fill("합성 내 메모");
      await rest(page);
      await page.getByRole("button", { name: second }).click();
      if (cancel && second === "마음 남기기")
        await expect(page.getByText("아직 남긴 사람이 없어요.")).toBeVisible();
      else await expect(mine).toContainText("합성 내 메모");
      await expect(page.getByRole("alert")).toHaveCount(0);
      // 새로 고쳐도 서버에 같은 것이 남아 있다.
      await page.reload();
      if (cancel && second === "마음 남기기")
        await expect(page.getByText("아직 남긴 사람이 없어요.")).toBeVisible();
      else await expect(mine).toContainText("합성 내 메모");
    });
  }
}

test("「답 지우기」를 빠르게 두 번 눌러도 아래 링크가 눌리지 않는다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  const last = page.getByRole("article").last();
  await last.getByRole("radio", { name: "집에서 봤어요" }).click();
  await expect(last.getByTestId("ms-who")).toBeVisible();
  const clear = last.getByRole("button", { name: "답 지우기" });
  // 아래에 더 넘길 것이 있는 자리에서 누른다(맨 끝에서는 줄어든 만큼 화면이 따라 올라간다).
  await page.evaluate(
    "scrollTo(0, [...document.querySelectorAll('[data-fb=\"milestones.clear\"]')].at(-1).getBoundingClientRect().top + scrollY - 300)",
  );
  const link = page.getByRole("link", { name: "검진 때 가져갈 한 장" });
  const before = await link.boundingBox();
  const box = await clear.boundingBox();
  // 방금 답한 누름과 같은 자리일 수 있다.
  await rest(page);
  const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
  const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
  await page.mouse.click(x, y);
  await expect(clear).toHaveCount(0);
  expect(await link.boundingBox()).toEqual(before);
  await page.mouse.click(x, y);
  await expect(page).toHaveURL(/\/milestones$/);
  // 1초 뒤에는 잡아 둔 높이를 푼다.
  await expect(last).not.toHaveAttribute("style", /min-height/);
});

// 같은 자리를 빠르게 두 번 두드린다: 응답(왕복 rtt)이 두 번째 누름(gap)보다 먼저 온다.
for (const rtt of [60, 150]) {
  for (const gap of [200, 300]) {
    for (const what of ["내 메모", "남기기 거절", "취소 거절"] as const) {
      test(`하트 두 번 두드림(왕복 ${String(rtt)}ms, 간격 ${String(gap)}ms): ${what}`, async ({
        page,
        browser,
      }) => {
        await prefs(page);
        await login(page);
        await page.goto("/notes/2020-03-05");
        const heart = page.getByRole("button", { name: "마음 남기기" });
        const memo = page.getByRole("textbox", { name: "짧은 메모" });
        const saved = async () => {
          const res = await page.request.get("/api/notes/2020-03-05");
          return ((await res.json()) as { reactions: { note: string | null }[] }).reactions.map(
            (r) => r.note,
          );
        };
        await expect(memo).toBeVisible();
        if (what === "취소 거절") {
          await heart.click();
          await expect(page.getByRole("listitem").filter({ hasText: "엄마" })).toBeVisible();
          await rest(page);
        }
        let holding = what !== "내 메모";
        if (holding) {
          // 이 화면이 다시 읽지 않은 사이에 다른 기기가 메모를 남긴다.
          await page.route("**/api/notes/2020-03-05", (route) =>
            holding ? undefined : route.continue(),
          );
          const other = await browser.newContext();
          await other.addCookies(await page.context().cookies());
          const there = await other.newPage();
          await there.goto("/notes/2020-03-05");
          await there.getByRole("radio", { name: "엄마" }).click();
          await there.getByRole("textbox", { name: "짧은 메모" }).fill("합성 다른 기기 메모");
          await there.getByRole("button", { name: "메모 남기기" }).click();
          await expect(
            there.getByRole("listitem").filter({ hasText: "합성 다른 기기" }),
          ).toBeVisible();
          await other.close();
        }
        await page.route("**/api/notes/2020-03-05/reaction**", async (route) => {
          await new Promise((r) => setTimeout(r, rtt));
          await route.continue();
        });
        if (what !== "취소 거절") await memo.fill("합성 내 메모");
        await heart.scrollIntoViewIfNeeded();
        const box = await heart.boundingBox();
        const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
        const y = (box?.y ?? 0) + (box?.height ?? 0) / 2;
        await page.touchscreen.tap(x, y);
        holding = false;
        await page.waitForTimeout(gap);
        await page.touchscreen.tap(x, y);
        await page.waitForTimeout(rtt + 500);
        expect(await saved()).toEqual([
          what === "내 메모" ? "합성 내 메모" : "합성 다른 기기 메모",
        ]);
      });
    }
  }
}

const WIDTHS = [320, 344, 360, 375, 390, 414];
const twice = async (page: Page, x: number, y: number) => {
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(150);
  await page.touchscreen.tap(x, y);
};
const middle = async (el: Locator) => {
  const box = await el.boundingBox();
  if (!box) throw new Error("보이지 않는다");
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};

// 고른 칩이 넓어지거나 좁아져 줄이 다시 나뉘면 누른 자리에 다른 단추가 온다(걸리는 폭은 글꼴마다 다르다).
for (const large of [false, true]) {
  test(`답과 기록자를 두 번 두드려도 다른 단추가 눌리지 않는다${large ? "(큰 글씨)" : ""}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await prefs(page, "basic", large);
    await login(page);
    const sent: (string | null)[] = [];
    page.on("request", (r) => {
      if (r.method() === "PUT" && r.url().includes("/api/milestones/"))
        sent.push((r.postDataJSON() as { answer: string | null }).answer);
    });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 740 });
      await page.goto("/");
      const card = page.getByRole("region", { name: "오늘 하나만" });
      await card.getByRole("button", { name: "바꾸기" }).click();
      for (const name of ["이모", "할머니"]) {
        const chip = card.getByRole("radio", { name, exact: true });
        await chip.scrollIntoViewIfNeeded();
        await rest(page);
        await twice(page, ...(await middle(chip)));
        await expect(chip).toBeChecked();
      }
      expect(sent, `홈 ${String(width)}`).toEqual([]);
    }
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 740 });
      await page.goto("/milestones");
      const first = page.getByRole("article").first();
      await first.getByRole("radio", { name: "아직 못 봤어요" }).click();
      await expect(first.getByTestId("ms-who")).toBeVisible();
      const unsure = first.getByRole("radio", { name: "잘 모르겠어요" });
      await unsure.scrollIntoViewIfNeeded();
      await rest(page);
      sent.length = 0;
      await twice(page, ...(await middle(unsure)));
      await expect(unsure).toBeChecked();
      await expect(first.getByTestId("ms-who")).toBeVisible();
      expect(sent, `이정표 ${String(width)}`).toEqual(["unsure"]);
    }
  });
}

test("화면을 여는 링크를 두 번 두드려도 새 화면의 단추가 눌리지 않는다", async ({ page }) => {
  test.setTimeout(120_000);
  await prefs(page);
  await login(page);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/api/milestones/")) sent.push(r.url());
  });
  const card = page.getByRole("region", { name: "오늘 하나만" });
  const chip = page
    .getByRole("region", { name: "이 날 글에서 찾은 이정표 후보" })
    .getByRole("link");
  for (const [path, link] of [
    ["/", card.getByRole("link", { name: "이정표 모두 보기" })],
    ["/notes/2020-04-28", chip.first()],
  ] as const) {
    // 누르는 높이마다 새 화면에서 닿는 것이 다르다.
    for (const top of [140, 260, 320, 380, 440, 500]) {
      await page.goto(path);
      await expect(link).toBeVisible();
      await link.evaluate((el, y) => {
        window.scrollBy({ top: el.getBoundingClientRect().top - y, behavior: "instant" });
      }, top);
      await rest(page);
      await twice(page, ...(await middle(link)));
      await expect(page.getByRole("heading", { level: 1, name: "발달 이정표" })).toBeVisible();
      await page.waitForTimeout(400);
      expect(sent, `${path} ${String(top)}`).toEqual([]);
      expect(new URL(page.url()).pathname).toBe("/milestones");
    }
  }
  await page.goto("/milestones/summary");
  const back = page.getByRole("link", { name: "← 발달 이정표" });
  await rest(page);
  await twice(page, ...(await middle(back)));
  await page.waitForTimeout(600);
  expect(new URL(page.url()).pathname).toBe("/milestones");
});

test("알림장의 이전 날은 이어 눌러도 누른 만큼 넘어간다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/notes/2020-04-28");
  const prev = page.getByRole("link", { name: /이전 날/ }).first();
  await rest(page);
  const title = page.getByRole("heading", { level: 1 });
  for (let n = 1; n <= 4; n++) {
    const day = await title.textContent();
    await page.touchscreen.tap(...(await middle(prev)));
    await expect(title).not.toHaveText(day ?? "");
    // 새 날이 그려지고 1초가 되기 전에 다시 누른다.
    await page.waitForTimeout(250);
  }
});

test("맞붙은 답을 바로 고쳐 누르면 뒤 답이 저장된다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  const first = page.getByRole("article").first();
  const notYet = first.getByRole("radio", { name: "아직 못 봤어요" });
  const unsure = first.getByRole("radio", { name: "잘 모르겠어요" });
  await unsure.scrollIntoViewIfNeeded();
  await rest(page);
  const a = await notYet.boundingBox();
  const b = await unsure.boundingBox();
  if (!a || !b) throw new Error("보이지 않는다");
  // 위아래로 붙었으면 겹치는 폭의 가운데에서 위 칩의 아래 끝과 아래 칩의 위 끝, 옆으로 붙었으면 오른쪽 끝과 왼쪽 끝.
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const below = b.y > a.y + a.height / 2;
  test.skip(below && right - left < 20, "이 글꼴에서는 두 칩이 맞붙지 않는다");
  const [from, to] = below
    ? [
        { x: (left + right) / 2, y: a.y + a.height - 5 },
        { x: (left + right) / 2, y: b.y + 5 },
      ]
    : [
        { x: a.x + a.width - 5, y: a.y + 20 },
        { x: b.x + 5, y: b.y + 20 },
      ];
  await page.touchscreen.tap(from.x, from.y);
  await expect(notYet).toBeChecked();
  await page.waitForTimeout(300);
  const now = await unsure.boundingBox();
  test.skip(now?.x !== b.x || now.y !== b.y, "이 글꼴에서는 고른 뒤 줄이 다시 나뉜다");
  await page.touchscreen.tap(to.x, to.y);
  await expect(unsure).toBeChecked();
});

test("이정표의 물어보기를 두 번 두드려도 질문이 보내지지 않는다", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await prefs(page);
  await login(page);
  let posts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/ask")) posts++;
  });
  await page.goto("/milestones");
  await page.getByRole("link", { name: "물어보기" }).first().click();
  const send = page.getByRole("button", { name: /보내기/ });
  await rest(page);
  const [x, y] = await middle(send);
  const pressed = await page.getByRole("button", { pressed: true }).allTextContents();
  for (const gap of [150, 250, 400]) {
    await page.goto("/milestones");
    // 보내기 단추가 올 자리에 링크를 둔다.
    const link = page.getByRole("link", { name: "물어보기" }).last();
    await link.evaluate((el, top) => {
      const r = el.getBoundingClientRect();
      window.scrollBy({ top: r.top + r.height / 2 - top, behavior: "instant" });
    }, y);
    await rest(page);
    const at = await middle(link);
    expect(Math.abs(at[1] - y)).toBeLessThan(20);
    await page.touchscreen.tap(...at);
    await page.waitForTimeout(gap);
    await page.touchscreen.tap(...at);
    await expect(page.getByRole("textbox").first()).toHaveValue(/항목은/);
    await page.waitForTimeout(500);
    expect(posts, `${String(gap)}ms x=${String(x)}`).toBe(0);
    expect(await page.getByRole("button", { pressed: true }).allTextContents()).toEqual(pressed);
  }
});

test("물어보기에서 고친 초안은 다녀와도 남는다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  await page.getByRole("link", { name: "물어보기" }).first().click();
  const body = page.getByRole("textbox").first();
  await expect(body).toHaveValue(/항목은/);
  await body.fill("고친 합성 질문");
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "발달 이정표" })).toBeVisible();
  await page.goForward();
  await expect(body).toHaveValue("고친 합성 질문");
});

test("주소의 나이와 # 번호가 어긋나면 그 항목으로 간다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones?age=24#MS-30-1");
  await expect(page.locator("#MS-30-1")).toBeFocused();
  await page.getByRole("radio", { name: "24개월" }).click();
  await expect(page.locator("#MS-30-1")).toHaveCount(0);
});

test("물어보기에서 보낸 뒤 뒤로 가면 보낸 초안이 다시 채워지지 않는다", async ({ page }) => {
  await prefs(page);
  await login(page);
  await page.goto("/milestones");
  await page.getByRole("link", { name: "물어보기" }).first().click();
  const body = page.getByRole("textbox").first();
  await expect(body).toHaveValue(/항목은/);
  await page.getByRole("button", { name: "보내기", exact: true }).click();
  await expect(page).toHaveURL(/\/ask\/\d+$/);
  // 상세 화면이 그려진 뒤에 돌아간다(받아 오는 동안에는 앞 화면이 그대로 있다).
  await expect(page.getByRole("heading", { name: "최근 질문" })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "최근 질문" })).toBeVisible();
  await expect(page).toHaveURL(/\/ask$/);
  await expect(body).toHaveValue("");
});

test("어두운 화면에서 인쇄해도 종이 바탕이 희다", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await prefs(page);
  await login(page);
  // 곧바로 옮겨 가므로, 아직 받는 중인 홈의 응답 고치기는 버린다.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("/milestones/summary");
  await expect(page.getByRole("button", { name: "인쇄하기" })).toBeVisible();
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  const root = await page.evaluate(
    "(({ backgroundColor, colorScheme }) => [backgroundColor, colorScheme])(getComputedStyle(document.documentElement))",
  );
  expect(root).toEqual(["rgb(255, 255, 255)", "light"]);
});
