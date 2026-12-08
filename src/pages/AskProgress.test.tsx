import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Progress } from "./AskDetailPage";

const drawn = (c: HTMLElement) =>
  [...c.querySelectorAll("ol > li")].flatMap((li, i) => (li.hasAttribute("data-draw") ? [i] : []));
const done = (c: HTMLElement) => c.querySelectorAll('ol > li[data-state="done"]').length;

describe("Progress 체크 그리기", () => {
  it("이미 끝난 채로 처음 그리면 체크는 그대로 보이고 그리지 않는다", () => {
    const { container } = render(<Progress status="reviewing" reasking={false} />);
    expect(done(container)).toBe(2);
    expect(drawn(container)).toEqual([]);
  });

  it("단계가 끝날 때마다 새로 끝난 단계에만 그린다", () => {
    const { container, rerender } = render(<Progress status={"pending"} reasking={false} />);
    expect(drawn(container)).toEqual([]);
    rerender(<Progress status="answering" reasking={false} />);
    expect(drawn(container)).toEqual([0]);
    rerender(<Progress status="reviewing" reasking={false} />);
    expect(drawn(container)).toEqual([1]);
    rerender(<Progress status="done" reasking={false} />);
    expect(drawn(container)).toEqual([2, 3]);
  });

  it("같은 단계로 다시 그려도 새로 그리지 않고, 다시 답변하면 다시 그린다", () => {
    const { container, rerender } = render(<Progress status="answering" reasking={false} />);
    rerender(<Progress status="answering" reasking />);
    expect(drawn(container)).toEqual([]);
    rerender(<Progress status="done" reasking={false} />);
    expect(drawn(container)).toEqual([1, 2, 3]);
    rerender(<Progress status="answering" reasking />);
    expect(drawn(container)).toEqual([]);
    rerender(<Progress status="done" reasking />);
    expect(drawn(container)).toEqual([1, 2, 3]);
  });
});
