// 동시에 찾기(T-K4, A4·A5): 자료 캡슐의 다섯 상태 글자와 단추. 목업의 합성 질문(101~105)만 쓴다.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/");
  for (const d of "0000") await page.getByRole("button", { name: d, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "홈" })).toBeVisible();
}

const STATES = [
  ["searching", 101, "아는 것부터 답하고, 없는 자료는 찾고 있어요"],
  ["found", 102, "자료를 찾았어요"],
  ["none", 103, "이 기관들에서 찾았지만 바로 쓸 자료가 없었어요"],
  ["deferred", 104, "오늘은 더 찾지 못해요. 적어 두었다가 찾으면 알려 드릴게요"],
  ["failed", 105, "자료를 찾다가 멈췄어요"],
] as const;

for (const [status, id, line] of STATES) {
  test(`동시에 찾기 ${status}`, async ({ page }) => {
    await login(page);
    await page.request.get("/api/research/__mode?mode=family");
    await page.goto(`/ask/${String(id)}`);
    const capsule = page.getByTestId("ask-research");
    await expect(capsule).toContainText(line);
    const again = capsule.getByRole("button", { name: "다시 찾기" });
    await expect(again).toHaveCount(status === "searching" || status === "deferred" ? 0 : 1);
    if (status === "found" || status === "none") {
      await expect(capsule.locator('a[href$="synthetic-example-find"]')).toBeVisible();
    }
    if (status === "none") await expect(capsule).toContainText("육아종합지원센터에 물어봐요");
  });
}
