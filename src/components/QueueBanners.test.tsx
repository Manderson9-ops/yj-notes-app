import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SendingBanner } from "./QueueBanners";

const counts = vi.hoisted(() => ({ pending: 3 }));
vi.mock("../lib/logs/queue", () => ({
  useQueueCounts: () => ({ pending: counts.pending, failed: 0 }),
}));

function bar(container: HTMLElement) {
  const i = container.querySelector<HTMLElement>(".send-bar > i");
  return i ? [i.style.getPropertyValue("--from"), i.style.getPropertyValue("--to")] : null;
}

describe("SendingBanner 막대", () => {
  it("처음 건수를 기억해 보낸 건수만큼 차고, 다 보내면 사라진다", () => {
    counts.pending = 3;
    const { container, rerender } = render(<SendingBanner />);
    expect(screen.getByRole("status")).toHaveTextContent("보내지 않은 기록 3건을 보내는 중이에요.");
    expect(bar(container)).toEqual(["0", "0"]);
    counts.pending = 2;
    rerender(<SendingBanner />);
    expect(Number(bar(container)?.[0])).toBeCloseTo(0);
    expect(Number(bar(container)?.[1])).toBeCloseTo(1 / 3);
    counts.pending = 1;
    rerender(<SendingBanner />);
    expect(Number(bar(container)?.[0])).toBeCloseTo(1 / 3);
    expect(Number(bar(container)?.[1])).toBeCloseTo(2 / 3);
    counts.pending = 0;
    rerender(<SendingBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  it("보내는 도중 건수가 늘면 더 큰 건수를 기준으로 삼는다", () => {
    counts.pending = 2;
    const { container, rerender } = render(<SendingBanner />);
    counts.pending = 4;
    rerender(<SendingBanner />);
    counts.pending = 3;
    rerender(<SendingBanner />);
    expect(Number(bar(container)?.[1])).toBeCloseTo(1 / 4);
  });
});
