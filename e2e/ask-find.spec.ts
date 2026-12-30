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
  ["revising", 106, "자료를 찾아 답을 고치고 있어요"],
] as const;

for (const [status, id, line] of STATES) {
  test(`동시에 찾기 ${status}`, async ({ page }) => {
    await login(page);
    await page.request.get("/api/research/__mode?mode=family");
    await page.goto(`/ask/${String(id)}`);
    const capsule = page.getByTestId("ask-research");
    await expect(capsule).toContainText(line);
    const again = capsule.getByRole("button", { name: "다시 찾기" });
    const busy = ["searching", "deferred", "revising"].includes(status);
    await expect(again).toHaveCount(busy ? 0 : 1);
    if (status === "found" || status === "none") {
      await expect(capsule.locator('a[href$="synthetic-example-find"]')).toBeVisible();
    }
    // 목업의 찾은 자료에는 아직 안 읽은 것이 있다: 링크가 둘이어도 설명 줄은 한 번
    await expect(capsule.getByTestId("ask-unread-note")).toHaveCount(1);
    if (status === "none") await expect(capsule).toContainText("육아종합지원센터에 물어봐요");
  });
}

// 찾은 자료로 고친 답(T-K5, A14): 목업의 합성 질문 107.
test("고친 답은 바뀐 줄과 함께 제자리에 한 번만 놓이고 이전 답이 열린다", async ({ page }) => {
  await login(page);
  await page.goto("/ask/107");
  const chat = page.getByTestId("ask-chat");
  const second = chat.getByRole("article", { name: "2번째 답" });
  const third = chat.getByRole("article", { name: "3번째 답" });
  await expect(second).toHaveCount(1);
  await expect(third).toHaveCount(1);
  await expect(second).toContainText("할 일이 바뀌었어요");
  await expect(second.getByTestId("ask-revised")).toContainText("반만 먹어도 그날은 그대로 두어요");
  await expect(second.getByTestId("ask-source")).toContainText(
    "관리자가 확인하지 않은 자료 · 합성 기관",
  );
  await expect(second.getByRole("link", { name: "열기" })).toHaveAttribute(
    "href",
    /synthetic-example-revise$/,
  );
  await expect(second.locator("blockquote")).toContainText("Children may eat less");
  await expect(third).toContainText("카드를 고쳤어요");
  await expect(third).toContainText("빈 부분을 채웠어요");
  // 3번째 답은 짧은 답 아래, 2번째 답은 그 위
  const order = await chat.locator("ol.ask-flow > li").allTextContents();
  const at = (word: string) => order.findIndex((t) => t.includes(word));
  expect(at("할 일이 바뀌었어요")).toBeLessThan(at("저녁도 반만 먹어요"));
  expect(at("저녁도 반만 먹어요")).toBeLessThan(at("카드를 고쳤어요"));
  await second.getByRole("button", { name: "이전 답과 비교" }).click();
  await expect(page.getByTestId("ask-compare")).toContainText("1번째 답");
});

// 새로 찾은 내용(T-U3): 목업의 합성 질문 108. 「다」 자료는 링크만이다.
test("고친 답은 새로 찾은 내용을 꼬리표와 함께 보이고 링크 자료의 글은 보이지 않는다", async ({
  page,
}) => {
  await login(page);
  await page.goto("/ask/108");
  const second = page.getByTestId("ask-chat").getByRole("article", { name: "2번째 답" });
  const found = second.getByTestId("ask-found-content");
  await expect(found).toContainText("날마다 먹는 양이 다를 수 있어요");
  await expect(found).toContainText("관리자가 확인하지 않은 자료 · 합성 기관");
  await expect(found.getByRole("link", { name: "합성 기관 열기" })).toHaveAttribute(
    "href",
    /synthetic-example-open$/,
  );
  await expect(page.getByText("링크 자료의 요약은 보이지 않아요")).toHaveCount(0);
  await expect(second.getByTestId("ask-unread-note")).toHaveCount(1);
});
