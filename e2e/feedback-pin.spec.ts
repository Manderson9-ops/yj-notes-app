import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { settle, stableElementShot, tallViewport } from "./helpers";

// 짚기 모드(T-FB2): A1 배너·표시·큰 글씨·axe, A2 평소 동작 막기, A3 화면 덮임 점검, A5 화면 글자 비전송,
// A6 화면 쪽 자르기, A8 설정 목록 「짚은 곳」. 목업 API(vite-plugins/mock), 합성 자료만.

const THEMES = ["basic", "crayon", "forest"] as const;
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

const header = (page: Page) => page.getByRole("button", { name: "앱 의견", exact: true });
const banner = (page: Page) => page.getByText("고칠 곳을 눌러 주세요");

async function startPin(page: Page) {
  await header(page).click();
  await expect(banner(page)).toBeVisible();
  await expect(page.locator(".fb-pin").first()).toBeVisible();
}

async function hscroll(page: Page) {
  return Number(
    await page.evaluate(
      "document.documentElement.scrollWidth - document.documentElement.clientWidth",
    ),
  );
}

/** 모든 시험 공통 상태: 큰 글씨·테마·기록자를 먼저 심는다. */
async function prefs(page: Page, theme = "basic", large = false) {
  await page.addInitScript(
    ([t, l]) => {
      localStorage.setItem("yj.theme", t);
      localStorage.setItem("yj.recorder", "엄마");
      if (l) localStorage.setItem("yj.largeText", "1");
    },
    [theme, large] as const,
  );
}

test.describe("A1 배너와 표시", () => {
  for (const large of [false, true]) {
    test(`배너·점선 상자·핀: 360px 가로 스크롤 0, 버튼 48px${large ? " (큰 글씨)" : ""}`, async ({
      page,
    }) => {
      await prefs(page, "basic", large);
      await login(page);
      for (const route of ["/", "/logs", "/notes", "/library", "/ask", "/settings"]) {
        await page.goto(route);
        await startPin(page);
        await expect(banner(page).locator("xpath=..")).toHaveAttribute("class", /fb-banner/);
        await expect(banner(page)).toHaveAttribute("aria-live", "polite");
        for (const name of ["화면 전체", "그만"]) {
          const b = await page.getByRole("button", { name, exact: true }).boundingBox();
          expect(b?.height ?? 0, `${route} ${name}`).toBeGreaterThanOrEqual(47.5);
          expect(b?.width ?? 0, `${route} ${name}`).toBeGreaterThanOrEqual(47.5);
        }
        expect(await page.locator(".fb-box").count(), route).toBeGreaterThan(0);
        expect(await page.locator(".fb-pin").count(), route).toBeGreaterThan(0);
        for (const p of await page.locator(".fb-pin").all()) {
          const b = await p.boundingBox();
          expect(b?.width ?? 0).toBeGreaterThanOrEqual(24);
          expect(b?.height ?? 0).toBeGreaterThanOrEqual(24);
        }
        expect(await hscroll(page), `${route} 가로 스크롤`).toBeLessThanOrEqual(0);
        await page.getByRole("button", { name: "그만", exact: true }).click();
        await expect(banner(page)).toHaveCount(0);
      }
    });
  }

  for (const large of [false, true]) {
    for (const theme of THEMES) {
      for (const scheme of ["light", "dark"] as const) {
        test.describe(`${theme} ${scheme}${large ? " 큰 글씨" : ""}`, () => {
          test.use({ colorScheme: scheme });
          test("짚기 모드 axe serious/critical 0", async ({ page }) => {
            await prefs(page, theme, large);
            await login(page);
            for (const route of ["/notes", "/settings"]) {
              await page.goto(route);
              await expect(page.locator("main [data-fb]").first()).toBeAttached();
              await startPin(page);
              await tallViewport(page);
              await expect(page.locator(".fb-pin").first()).toBeVisible();
              expect(await seriousViolations(page), route).toEqual([]);
              await page.setViewportSize({ width: 360, height: 740 });
              await page.keyboard.press("Escape");
              await expect(banner(page)).toHaveCount(0);
            }
          });
        });
      }
    }
  }
});

test.describe("A2 평소 동작 막기", () => {
  test("짚기 모드 중 누르기·탭은 이동·저장·포커스·열림을 일으키지 않는다", async ({ page }) => {
    const posts: string[] = [];
    await prefs(page);
    await login(page);
    page.on("request", (r) => {
      if (r.method() !== "GET" && !r.url().includes("/api/feedback")) posts.push(r.url());
    });

    const probe = async (action: "click" | "tap") => {
      // 탭 링크
      await page.goto("/notes");
      await startPin(page);
      const before = page.url();
      const tab = page.getByRole("link", { name: "자료", exact: true });
      // 덮개를 거치지 않고 요소에 곧장 닿는 이벤트(문서 capture 단계 막기)
      await tab.dispatchEvent("click");
      await tab.dispatchEvent("pointerdown");
      expect(page.url(), `${action} 탭 링크 직접 이벤트`).toBe(before);
      await tab[action]({ force: true });
      expect(page.url(), `${action} 탭 링크`).toBe(before);
      await page.keyboard.press("Escape"); // 시트가 열렸다면 닫는다
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(banner(page)).toHaveCount(0);

      // 입력칸
      await page.goto("/notes");
      const search = page
        .getByRole("searchbox")
        .or(page.locator("input[type=search], input.field").first());
      await startPin(page);
      await search.first()[action]({ force: true });
      expect(await page.evaluate("document.activeElement?.tagName"), `${action} 입력칸`).not.toBe(
        "INPUT",
      );
      await page.keyboard.press("Escape");

      // 선택칸
      await page.goto("/notes");
      const select = page.locator("select").first();
      const was = await select.inputValue();
      await startPin(page);
      await select[action]({ force: true });
      expect(await page.evaluate("document.activeElement?.tagName"), `${action} 선택칸`).not.toBe(
        "SELECT",
      );
      expect(await select.inputValue()).toBe(was);
      await page.keyboard.press("Escape");

      // 저장(보내기) 버튼: 글을 써 둔 질문 화면에서 보내기가 일어나지 않는다
      await page.goto("/ask");
      await page.getByRole("button", { name: "엄마", exact: true }).click();
      await page.locator("#ask-body").fill("합성 질문 글");
      const send = page.getByRole("button", { name: "보내기", exact: true });
      await expect(send).toBeEnabled();
      await startPin(page);
      await send.dispatchEvent("click");
      await page.locator("form[aria-label='질문 쓰기']").dispatchEvent("submit");
      await send[action]({ force: true });
      await page.keyboard.press("Escape");
      expect(page.url(), `${action} 보내기`).toMatch(/\/ask$/);
      await expect(page.locator("#ask-body")).toHaveValue("합성 질문 글");

      // 접힌 글(summary)
      await page.goto("/library/doc/guide-routine");
      const sum = page.locator("details > summary").first();
      await expect(sum).toBeVisible();
      await startPin(page);
      await sum[action]({ force: true });
      await page.keyboard.press("Escape");
      expect(
        await page
          .locator("details")
          .first()
          .evaluate((d) => (d as { open?: boolean }).open === true),
        `${action} 접힌 글`,
      ).toBe(false);
    };
    await probe("click");
    await probe("tap");
    expect(posts).toEqual([]);
  });

  test("「그만」과 Escape 뒤에는 평소대로 동작한다", async ({ page }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    await startPin(page);
    await page.getByRole("button", { name: "그만", exact: true }).click();
    await expect(header(page)).toBeFocused();
    await page.getByRole("link", { name: "자료", exact: true }).click();
    await expect(page).toHaveURL(/\/library$/);

    await page.goto("/library/doc/guide-routine");
    await startPin(page);
    await page.keyboard.press("Escape");
    await expect(banner(page)).toHaveCount(0);
    const sum = page.locator("details > summary").first();
    await sum.click();
    await expect(page.locator("details").first()).toHaveAttribute("open", "");
    await page.getByRole("link", { name: "홈", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test("짚기 모드 중 화면 이동(뒤로 가기)이 있으면 모드가 끝난다", async ({ page }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    await page.getByRole("link", { name: "자료", exact: true }).click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(page.getByRole("heading", { level: 1, name: "자료" })).toBeVisible();
    await startPin(page);
    await page.goBack();
    await expect(banner(page)).toHaveCount(0);
  });
});

/** A3: 화면 안의 조작 요소가 어느 아이디로 잡히는지 읽는다(문자열 실행: e2e tsconfig 에는 DOM 타입이 없다). */
const SCAN = String.raw`(() => {
  const SEL = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], summary';
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  };
  const name = (el) => el.tagName.toLowerCase() + ' "' + (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().slice(0, 24) + '"';
  const bad = [];
  const owners = new Map();
  const ids = new Map();
  for (const el of document.querySelectorAll('[data-fb]')) {
    const id = el.getAttribute('data-fb');
    if (!ids.has(id)) ids.set(id, []);
    ids.get(id).push(el);
  }
  for (const el of document.querySelectorAll(SEL)) {
    if (!seen(el) || el.closest('.fb-ui, [aria-hidden=true]')) continue;
    const o = el.closest('[data-fb]');
    const id = o ? o.getAttribute('data-fb') : null;
    if (!id) { bad.push('아이디 없음: ' + name(el)); continue; }
    if (!id.includes('.')) { bad.push('화면 아이디로 잡힘(' + id + '): ' + name(el)); continue; }
    if (o !== el) {
      if (!owners.has(o)) owners.set(o, []);
      owners.get(o).push(el);
    }
  }
  for (const [o, list] of owners) {
    if (list.length >= 2) bad.push('한 아이디(' + o.getAttribute('data-fb') + ')가 조작 요소 ' + list.length + '개를 덮음: ' + list.map(name).join(', '));
  }
  for (const [id, els] of ids) {
    if (els.length < 2 || !id.includes('.')) continue;
    const tags = new Set(els.map((e) => e.tagName));
    if (tags.size > 1) bad.push('같은 아이디(' + id + ')가 서로 다른 종류 요소에 붙음: ' + [...tags].join(','));
    for (const a of els) for (const b of els) if (a !== b && a.contains(b)) bad.push('같은 아이디(' + id + ')가 겹쳐 붙음');
  }
  return bad;
})()`;

/** 수를 3개 이하로 묶은 예외: 화면에서 이유가 있어 아이디를 못 붙이는 것만 여기에 적는다. */
const EXCEPTIONS: { re: RegExp; reason: string }[] = [];

const LOG_ID = "01926f4a-0000-7000-8000-0000000000b1";

test.describe("A3 덮임 점검", () => {
  test("모든 경로(기본·빈 상태): 조작 요소의 가장 가까운 data-fb 는 화면 아이디가 아니다", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "mobile-chromium", "chromium 프로젝트에서만");
    await prefs(page);
    await login(page);
    const found: string[] = [];
    const scan = async (route: string, state: string) => {
      await page.goto(route);
      await expect(page.locator("main [data-fb]").first()).toBeAttached();
      await page.waitForLoadState("networkidle");
      await settle(page);
      const bad = await page.evaluate<string[]>(SCAN);
      for (const b of bad)
        if (!EXCEPTIONS.some((x) => x.re.test(`${route} ${b}`)))
          found.push(`${route} [${state}] ${b}`);
    };

    // 빈 상태(기록 없음·검색 결과 없음·없는 날짜·없는 질문)
    await scan("/logs", "빈");
    await scan("/notes?q=zzzz없는말", "빈");
    await scan("/notes/2019-01-01", "없음");
    await scan("/ask/999", "없음");

    // 기본 상태(합성 기록 1건 + 목업 알림장·질문·자료)
    const put = await page.request.put(`/api/logs/${LOG_ID}`, {
      data: {
        type: "cry",
        occurredOn: "2020-01-14",
        recorder: "엄마",
        payload: { trigger: "밴드", minutes: 5, soothed_by: "안아줌", place: "집" },
        deviceId: "e2e",
      },
    });
    expect(put.ok()).toBe(true);
    for (const route of [
      "/",
      "/logs",
      "/logs/new",
      `/logs/${LOG_ID}/edit`,
      "/ask",
      "/ask/1",
      "/ask/2",
      "/ask/7",
      "/notes",
      "/notes/2020-03-05",
      "/library",
      "/library/doc/guide-routine",
      "/library/doc/wiki-terms",
      "/library/checkups",
      "/library/growth",
      "/milestones",
      "/milestones/summary",
      "/settings",
      "/settings/design",
    ])
      await scan(route, "기본");

    expect(EXCEPTIONS.length).toBeLessThanOrEqual(3);
    expect(found).toEqual([]);
  });

  test("대조군: 아이디 없는 단추·한 아이디가 덮은 두 단추·화면 아이디로 잡히는 단추를 잡아낸다", async ({
    page,
  }) => {
    await prefs(page);
    await login(page);
    await page.goto("/settings");
    await expect(page.locator("main [data-fb]").first()).toBeAttached();
    await page.evaluate(
      `(() => {
        const main = document.querySelector('main');
        const box = document.createElement('div');
        box.innerHTML = '<button id="c1">없음</button>'
          + '<div data-fb="settings.theme"><button id="c2">하나</button><button id="c3">둘</button></div>'
          + '<a href="#x" id="c4" data-fb="settings">화면</a>';
        main.append(box);
      })()`,
    );
    const bad = await page.evaluate<string[]>(SCAN);
    expect(bad.some((b) => b.startsWith("아이디 없음") && b.includes("없음"))).toBe(true);
    expect(bad.some((b) => b.includes("조작 요소 2개를 덮음"))).toBe(true);
    expect(bad.some((b) => b.startsWith("화면 아이디로 잡힘"))).toBe(true);
  });

  test("키보드: Tab 으로 핀에 닿고 Enter 로 시트가 열린다(짚은 곳 줄이 보인다)", async ({
    page,
  }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    await startPin(page);
    // 배너(포커스) → 화면 전체 → 그만 → 첫 핀
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "화면 전체", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "그만", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator(".fb-pin").first()).toBeFocused();
    const label = await page.locator(".fb-pin").first().getAttribute("aria-label");
    expect(label).toBeTruthy();
    await page.keyboard.press("Enter");
    const dlg = page.getByRole("dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("fb-where")).toContainText("짚은 곳:");
    await expect(dlg.getByTestId("fb-where")).toContainText(label ?? "");
    await expect(banner(page)).toHaveCount(0);
  });
});

test.describe("A5 화면 글자는 보내지 않는다", () => {
  test("알림장 카드를 짚어 보내도 카드 글자는 body 밖 어디에도 없다", async ({ page }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    const card = page.locator('[data-fb="common.note.row"]').first();
    await expect(card).toBeVisible();
    const text = (await card.innerText()).replace(/\s+/g, " ").trim();
    const marker = text.split(" ").sort((a, b) => b.length - a.length)[0] ?? "";
    expect(marker.length).toBeGreaterThanOrEqual(3);

    await startPin(page);
    await page.getByRole("button", { name: "알림장 카드", exact: true }).first().click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByTestId("fb-where")).toContainText("알림장 카드");
    await dlg.getByRole("radio", { name: "불편해요", exact: true }).click();
    await dlg.getByRole("textbox").fill("합성 의견 글");
    await dlg.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(dlg.getByText("받았어요.")).toBeVisible();

    const sent = (await (await page.request.get("/api/feedback/__sent")).json()) as {
      sent: Record<string, unknown>[];
    };
    expect(sent.sent).toHaveLength(1);
    const { body, ...rest } = sent.sent[0] ?? {};
    expect(body).toBe("합성 의견 글");
    expect(JSON.stringify(rest)).not.toContain(marker);
    expect(JSON.stringify(rest)).not.toContain(text);
    const ctx = rest.context as { anchorId?: string; trail: string[]; itemIndex?: number };
    expect(ctx.anchorId).toBe("common.note.row");
    expect(ctx.trail.length).toBeGreaterThan(0);
    expect(typeof ctx.itemIndex).toBe("number");
    // 보낸 뒤 짚기 모드는 끝나 있다
    await expect(banner(page)).toHaveCount(0);
  });
});

test.describe("A6 화면 쪽 자르기", () => {
  test("viewportH 는 10000 으로 잘리고, 화면 전체에는 anchorId 가 없다", async ({ page }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    await page.setViewportSize({ width: 360, height: 12000 });
    await header(page).click();
    await page.getByRole("button", { name: "화면 전체", exact: true }).click();
    const dlg = page.getByRole("dialog");
    await expect(dlg.getByText("이 화면 전체")).toBeVisible();
    await dlg.getByRole("radio", { name: "안 돼요", exact: true }).click();
    await dlg.getByRole("textbox").fill("합성 의견 글");
    await dlg.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(dlg.getByText("받았어요.")).toBeVisible();
    const sent = (await (await page.request.get("/api/feedback/__sent")).json()) as {
      sent: { context: Record<string, unknown> }[];
    };
    const ctx = sent.sent[0]?.context ?? {};
    expect(ctx.viewportH).toBe(10000);
    expect(ctx).not.toHaveProperty("anchorId");
    expect(ctx.trail).toEqual([]);
    expect(ctx).toMatchObject({
      theme: "basic",
      scheme: expect.stringMatching(/^(light|dark)$/),
      contrast: false,
      largeText: false,
    });
  });
});

test.describe("A8 설정 목록의 짚은 곳", () => {
  test("보낸 뒤 설정 목록 줄에 「짚은 곳: <이름>」이 보이고, 반영 안내는 그대로 뜬다", async ({
    page,
  }) => {
    await prefs(page);
    await login(page);
    await page.goto("/notes");
    await startPin(page);
    await page.getByRole("button", { name: "알림장 검색칸", exact: true }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("radio", { name: "안 돼요", exact: true }).click();
    await dlg.getByRole("textbox").fill("검색칸이 안 눌려요 (합성)");
    await dlg.getByRole("button", { name: "보내기", exact: true }).click();
    await expect(dlg.getByText("받았어요.")).toBeVisible();
    await dlg.getByRole("button", { name: "닫기", exact: true }).click();

    await page.goto("/settings");
    const row = page
      .getByTestId("feedback-list")
      .getByRole("listitem")
      .filter({ hasText: "검색칸이 안 눌려요 (합성)" });
    await expect(row.getByTestId("feedback-where")).toHaveText("짚은 곳: 알림장 검색칸");
    // 짚지 않은 시드 줄에는 「짚은 곳」 줄이 없다
    await expect(page.getByTestId("feedback-where")).toHaveCount(1);

    await page.request.post("/api/feedback/__done", { data: {} });
    await page.reload();
    await expect(page.getByRole("dialog", { name: "남겨 주신 의견을 고쳤어요" })).toBeVisible();
  });
});

// S91 디자인 미리보기: 배너·점선 상자·핀·고른 곳(실선) 예시를 세 테마 × 라이트/다크로 본다.
// 요소 스냅샷: e2e/__screenshots__/fb-pin-demo-<테마>-<scheme>.png (mobile-chromium 만).
for (const theme of THEMES) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`S91 짚기 예시 ${theme} ${scheme}`, () => {
      test.use({ colorScheme: scheme });

      test("배너·핀·고른 곳이 보이고 axe 0", async ({ page }, info) => {
        await prefs(page, theme);
        await login(page);
        await page.goto("/settings/design");
        const demo = page.locator(".fb-demo");
        await demo.scrollIntoViewIfNeeded();
        await expect(demo.getByText("고칠 곳을 눌러 주세요")).toBeVisible();
        await expect(demo.getByRole("button", { name: "화면 전체", exact: true })).toBeVisible();
        await expect(demo.getByRole("button", { name: "그만", exact: true })).toBeVisible();
        await expect(demo.locator(".fb-pin")).toBeVisible();
        const style = (sel: string, prop: string) =>
          page.evaluate(`getComputedStyle(document.querySelector('${sel}')).${prop}`);
        expect(await style(".fb-demo [data-fb-pick]", "outlineStyle")).toBe("solid");
        expect(await style(".fb-demo .fb-demo-box", "borderTopStyle")).toBe("dashed");
        await tallViewport(page);
        expect(await seriousViolations(page)).toEqual([]);
        await page.setViewportSize({ width: 360, height: 740 });
        if (info.project.name === "mobile-chromium")
          await stableElementShot(page, demo, `fb-pin-demo-${theme}-${scheme}`);
      });
    });
  }
}
