import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ASK_LEVELS } from "../../../shared/ask-levels";
import type { Answer } from "../../../shared/ask-schema";
import { TryNowList } from "./AnswerCard";
import { LevelBadge } from "./LevelBadge";
import { RedFlagCard } from "./RedFlagCard";

describe("LevelBadge", () => {
  it.each(ASK_LEVELS)(
    "단계 $level 은 숫자와 제목이 글자로 보인다(색만으로 구분하지 않는다)",
    (l) => {
      const { container } = render(<LevelBadge level={l.level} />);
      expect(container).toHaveTextContent(`지금 할 일의 크기 ${String(l.level)}`);
      expect(container).toHaveTextContent(l.title);
      expect(container.querySelector("svg")).not.toBeNull();
      expect(container.querySelector(".ask-level")?.getAttribute("data-band")).toBe(l.band);
    },
  );

  it("compact 는 숫자만 보인다", () => {
    const { container } = render(<LevelBadge level={7} compact />);
    expect(container).toHaveTextContent("할 일 크기 7");
    expect(container).not.toHaveTextContent("어린이집");
  });
});

describe("RedFlagCard", () => {
  it("진지한 영역 안에 119 안내를 먼저 보여 준다", () => {
    render(<RedFlagCard />);
    const text = screen.getByText(/119/);
    expect(text.closest("[data-tone='serious']")).not.toBeNull();
    expect(text.closest(".notice")?.getAttribute("data-tone")).toBe("alert");
  });
});

describe("TryNowList 의 찾은 자료 출처", () => {
  const answer = { tryNow: [{ action: "합성 할 일", basis: "합성 ref" }] } as unknown as Answer;

  it("관리자가 뺀 자료는 꼬리표만 보이고 「열기」가 없다", () => {
    const sources = [{ ref: "합성 ref", tag: "관리자가 뺀 자료", url: null, quote: null }];
    render(<TryNowList answer={answer} sources={sources} />);
    expect(screen.getByTestId("ask-source")).toHaveTextContent("관리자가 뺀 자료");
    expect(screen.queryByRole("link")).toBeNull();
  });
});
