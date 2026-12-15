import { expect, test, type Locator, type Page } from "@playwright/test";

// T-MO1b: 실제 화면의 상태 로직(지움 안내 줄·숫자 −/+·진행 단계 체크)을 가짜 API(dev-mock, 합성 자료)로 끝까지 본다.
test.describe.configure({ timeout: 90_000 });

async function login(page: Page) {
  await page.goto("/");
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "홈" })).toBeVisible();
}

/** 안내 줄이 절 제목 바로 아래, 목록(카드·빈 안내) 위에 있다. */
async function expectAboveList(section: Locator, text: string) {
  const got = await section.evaluate((sec, t) => {
    const kids = [...sec.children];
    const i = kids.findIndex((k) => k.textContent.includes(t));
    const line = kids[i];
    const next = kids[i + 1];
    return {
      i,
      above:
        line && next ? line.getBoundingClientRect().top < next.getBoundingClientRect().top : false,
    };
  }, text);
  expect(got).toEqual({ i: 1, above: true });
}

const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function askOne(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("yj.recorder", "엄마");
  });
  await page.goto("/ask");
  await page.getByLabel("궁금한 것").fill("합성 질문: 낮잠 전에 인형을 꼭 안아요");
  await btn(page, "보내기").click();
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible({ timeout: 30_000 });
}

// CI e2e 30분 예산(.github/workflows/ci.yml e2e timeout-minutes)을 넘어 취소돼서, 실제 흐름 시험은 로컬 chromium 에서만 돈다(PR 전에 E2E_PORT 로 직접 돌린다).
// 모션 CSS 의 webkit 확인은 motion.spec.ts 가 맡는다.
test.skip(
  ({ browserName }) => browserName !== "chromium" || !!process.env.CI,
  "흐름 시험은 로컬 chromium 에서만(CI e2e 30분 예산 — 스크린샷 비교처럼 로컬 확인)",
);

test("기록을 지우면 목록 위에 안내 줄이 뜨고, 다음 누름에 닫힌다", async ({ page }) => {
  await login(page);
  await page.goto("/logs/new");
  await btn(page, "저녁 식사").click();
  for (const a of ["O", "달래서 옴", "5분", "없음", "조금", "없음", "X", "없음"]) {
    await btn(page, a).click();
  }
  await btn(page, "엄마").click();
  await btn(page, "저장").click();
  await expect(page.getByRole("heading", { level: 2, name: "저장했어요" })).toBeVisible();
  await page.getByRole("link", { name: "기록 목록" }).click();
  await page.getByRole("button", { name: /기록 지우기$/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "지우기" }).click();
  const recent = page.locator('section[aria-labelledby="lg-recent"]');
  const line = recent.getByText("기록을 지웠어요", { exact: true });
  await expect(line).toBeVisible();
  await expectAboveList(recent, "기록을 지웠어요");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(line).toBeHidden();
});

test("질문을 지우면 질문 목록 위에 안내 줄이 뜬다", async ({ page }) => {
  await login(page);
  await askOne(page);
  await btn(page, "메뉴").click();
  await btn(page, "질문 지우기").click();
  await page.getByRole("dialog").getByRole("button", { name: "지우기" }).click();
  const recent = page.locator('section[aria-labelledby="ask-recent"]');
  await expect(recent.getByText("질문을 지웠어요", { exact: true })).toBeVisible();
  await expectAboveList(recent, "질문을 지웠어요");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(recent.getByText("질문을 지웠어요", { exact: true })).toBeHidden();
});

test("숫자 질문의 −/+ 는 입력칸만 바꾸고 「다음」에서 그 값으로 확정된다", async ({ page }) => {
  await login(page);
  await page.goto("/logs/new");
  await btn(page, "저녁 식사").click();
  await btn(page, "O").click();
  await btn(page, "달래서 옴").click();
  await expect(page.getByRole("button", { name: "숫자 늘리기" })).toBeVisible();
  await page.getByRole("button", { name: "숫자 늘리기" }).click();
  const input = page.getByLabel(/^직접 입력/);
  const first = Number(await input.inputValue());
  await page.getByRole("button", { name: "숫자 늘리기" }).click();
  const second = Number(await input.inputValue());
  expect(second).toBeGreaterThan(first);
  await page.getByRole("button", { name: "숫자 줄이기" }).click();
  await expect(input).toHaveValue(String(first));
  // 아직 확정 전: 다음 질문으로 넘어가지 않았다
  await expect(page.getByRole("heading", { level: 2, name: "떼쓴 시간" })).toBeVisible();
  await btn(page, "다음").click();
  await expect(page.getByRole("heading", { level: 2, name: "떼쓴 시간" })).toBeHidden();
  for (const a of ["없음", "조금", "없음", "X", "없음"]) await btn(page, a).click();
  await expect(page.getByRole("heading", { level: 2, name: "저녁 식사 확인" })).toBeVisible();
  await expect(page.getByText(new RegExp(String(first) + "\\s*분"))).toBeVisible();
});

test("진행 중 화면에서 단계가 끝나 가면 체크가 그려진다(바뀐 때만 그리는지는 단위 시험이 본다)", async ({
  page,
}) => {
  await login(page);
  await page.addInitScript(() => {
    localStorage.setItem("yj.recorder", "엄마");
  });
  await page.goto("/ask");
  await page.getByLabel("궁금한 것").fill("합성 질문: 낮잠 전에 인형을 꼭 안아요");
  await btn(page, "보내기").click();
  // 단계가 끝나 가면서 체크가 그려진다(「바뀐 때만」은 AskProgress.test.tsx 가 본다. 목업이 빠르면 첫 확인 전에 그려질 수 있어 0개 단언은 두지 않는다).
  const steps = page.locator(".ask-progress > li");
  await expect(steps.first()).toBeVisible();
  await expect(page.locator(".ask-progress > li[data-draw]").first()).toBeAttached({
    timeout: 30_000,
  });
  await expect(page.getByRole("article", { name: "1번째 답" })).toBeVisible({ timeout: 30_000 });
});

test("새 알림장 배지가 뜨면 아래 탭 「알림장」 이름 뒤에 「새 알림장 n개」가 붙는다", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("yj.notes.seen", "2000-01-01");
  });
  await login(page);
  await expect(page.locator(".tab-badge")).toBeVisible();
  // 배지가 접근 이름에 「새 알림장 n개」를 붙이므로 정확한 이름 "알림장" 찾기는 맞지 않는다(보고 사항). 앞부분으로 찾는다.
  const tab = page.getByRole("navigation").getByRole("link", { name: /^알림장/ });
  await expect(tab).toHaveAccessibleName(/^알림장 .*새 알림장 \d+/);
  await tab.click();
  await expect(page.getByRole("heading", { level: 1, name: "알림장" })).toBeVisible();
});

for (const mode of ["reduce", "high"] as const) {
  test(
    "움직임이 꺼진 설정(" + mode + ")에서 틀린 숫자를 넣어도 흔들림 클래스가 남지 않는다",
    async ({ page }) => {
      if (mode === "reduce") await page.emulateMedia({ reducedMotion: "reduce" });
      if (mode === "high") {
        // 화면을 새로 열면 initContrast() 가 기기 저장값만 읽으므로, 속성이 아니라 저장값을 넣는다.
        await page.addInitScript(() => {
          localStorage.setItem("yj.contrast", "high");
        });
      }
      await login(page);
      await page.goto("/logs/new");
      if (mode === "high")
        await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
      await btn(page, "저녁 식사").click();
      await btn(page, "O").click();
      await btn(page, "달래서 옴").click();
      await page.getByRole("button", { name: "숫자 늘리기" }).click();
      await page.getByLabel(/^직접 입력/).fill("999");
      await btn(page, "다음").click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(page.locator(".field.is-shaking")).toHaveCount(0);
    },
  );
}
