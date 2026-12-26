import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach } from "vitest";
import { DesignPreview } from "./DesignPreview";

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.theme;
});

function renderPreview() {
  return render(
    <MemoryRouter>
      <DesignPreview />
    </MemoryRouter>,
  );
}

describe("DesignPreview", () => {
  it("shows the theme picker and all thirteen sample sections", () => {
    renderPreview();
    expect(screen.getByRole("heading", { level: 1, name: "디자인 미리보기" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "화면 테마" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "화면 밝기" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "선명하게 보기" })).toBeInTheDocument();
    const h2 = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(h2).toEqual([
      "홈",
      "기록 입력",
      "알림장 검색",
      "자료",
      "발달 이정표",
      "물어보기",
      "집 PC 상태",
      "대화",
      "앱 의견",
      "안내 상자",
      "검진",
      "상태 표시",
      "빈 상태",
      "버튼과 배지",
    ]);
  });

  it("has four notices, a serious checkup card, and highlighted matches", () => {
    const { container } = renderPreview();
    // 안내 상자 4개 + 물어보기의 위급 경고 카드 1개 + 집 PC 상태 시안의 경고 상자 1개(대기·꺼짐)
    // + 대화 시안의 카드 갱신·한도 안내 2개 + 상태 표시의 지운 결과 한 줄 1개 + 위기 안내 카드 1개(T-K1)
    expect(container.querySelectorAll(".notice")).toHaveLength(10);
    expect(container.querySelector('.card[data-tone="serious"]')).not.toBeNull();
    expect(container.querySelectorAll("mark").length).toBeGreaterThanOrEqual(2);
  });

  it("chips are toggle buttons with exactly one pressed per group", async () => {
    const user = userEvent.setup();
    renderPreview();
    const meal = screen.getByRole("button", { name: "보통" });
    expect(meal).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "많이" }));
    expect(screen.getByRole("button", { name: "많이" })).toHaveAttribute("aria-pressed", "true");
    expect(meal).toHaveAttribute("aria-pressed", "false");
  });

  it("uses only synthetic names and marks sample values", () => {
    const { container } = renderPreview();
    const text = container.textContent;
    expect(text).toContain("테스트아이");
    expect(text).toContain("예시");
    const dates = text.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    expect(dates.length).toBeGreaterThan(0);
    for (const d of dates) expect(d.startsWith("2020-01-")).toBe(true);
  });

  it("changes decor with the theme but keeps the same text", async () => {
    const user = userEvent.setup();
    const { container } = renderPreview();
    const empty = container.querySelector<HTMLElement>(".empty");
    if (!empty) throw new Error("empty state missing");
    expect(within(empty).queryByText("아직 기록이 없어요 (예시)")).toBeInTheDocument();
    expect(empty.querySelector("svg")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "크레용" }));
    const svgs = empty.querySelectorAll("svg");
    expect(svgs.length).toBeGreaterThan(0);
    for (const s of svgs) {
      expect(s).toHaveAttribute("aria-hidden", "true");
      expect(s).toHaveAttribute("focusable", "false");
    }
    expect(within(empty).queryByText("아직 기록이 없어요 (예시)")).toBeInTheDocument();
  });
});

describe("DesignPreview 대화 시안", () => {
  it("말풍선 3턴 + 입력창 둘(자유·잠금) — id 가 겹치지 않고 잠금 문구가 보인다", () => {
    const { container } = renderPreview();
    expect(container.querySelectorAll(".ask-turn")).toHaveLength(3);
    const ids = [...container.querySelectorAll("[id]")].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      screen.getByText("카드를 정리하는 중이에요 · 끝나면 이어서 물어볼 수 있어요"),
    ).toBeVisible();
    expect(screen.getByText("카드가 새로 정리됐어요 (할 일의 크기 5 → 4)")).toBeInTheDocument();
    expect(screen.getByText("카드를 다시 정리하는 중이에요")).toBeInTheDocument();
    expect(screen.getByText("카드는 세 번까지 다시 만들 수 있어요")).toBeInTheDocument();
  });
});
