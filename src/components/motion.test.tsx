import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeNum, ResultLine, SEEN_KEY, Stepper, markSeen, stepOf, useSeen } from "./motion";

beforeEach(() => {
  localStorage.clear();
});

function Seen() {
  return <p data-testid="seen">{useSeen() ?? "없음"}</p>;
}

describe("markSeen / useSeen", () => {
  it("쓰면 보는 쪽이 바로 바뀌고, 더 옛 날짜로는 되돌아가지 않는다", () => {
    render(<Seen />);
    expect(screen.getByTestId("seen")).toHaveTextContent("없음");
    act(() => {
      markSeen("2020-01-10");
    });
    expect(screen.getByTestId("seen")).toHaveTextContent("2020-01-10");
    act(() => {
      markSeen("2020-01-05");
    });
    expect(screen.getByTestId("seen")).toHaveTextContent("2020-01-10");
    act(() => {
      markSeen("2020-01-12");
    });
    expect(localStorage.getItem(SEEN_KEY)).toBe("2020-01-12");
  });

  it("저장소를 못 써도 던지지 않는다", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("막힘");
    });
    expect(() => {
      markSeen("2020-01-10");
    }).not.toThrow();
    set.mockRestore();
  });
});

describe("stepOf", () => {
  it("칩 사이 가장 작은 간격, 없거나 하나면 1", () => {
    expect(stepOf([1, 3, 6, 10])).toBe(2);
    expect(stepOf([10, 0, 5])).toBe(5);
    expect(stepOf([4])).toBe(1);
    expect(stepOf([])).toBe(1);
    expect(stepOf([2, 2])).toBe(1);
  });
});

describe("Stepper", () => {
  function Host({ start }: { start: number | null }) {
    const [v, setV] = useState<number | null>(start);
    return (
      <Stepper value={v} min={1} max={3} step={1} unit="번" fb="design.step" onChange={setV} />
    );
  }

  it("값이 없으면 줄이기는 잠기고, 늘리기는 가장 작은 값에서 시작한다", async () => {
    const user = userEvent.setup();
    render(<Host start={null} />);
    expect(screen.getByRole("button", { name: "숫자 줄이기" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "숫자 늘리기" }));
    expect(screen.getByText("1번")).toBeInTheDocument();
  });

  it("범위 끝에서 단추가 잠기면 포커스가 반대쪽 단추로 옮겨 간다", async () => {
    const user = userEvent.setup();
    render(<Host start={2} />);
    await user.click(screen.getByRole("button", { name: "숫자 늘리기" }));
    expect(screen.getByText("3번")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "숫자 늘리기" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "숫자 줄이기" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "숫자 줄이기" }));
    await user.click(screen.getByRole("button", { name: "숫자 줄이기" }));
    expect(screen.getByText("1번")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "숫자 줄이기" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "숫자 늘리기" })).toHaveFocus();
  });
});

describe("Stepper 한 번에 끝에서 끝", () => {
  it("값이 0 에서 5 로 바로 가도 포커스가 반대쪽 단추에 남는다", async () => {
    const user = userEvent.setup();
    function Jump() {
      const [v, setV] = useState<number | null>(0);
      return <Stepper value={v} min={0} max={5} step={5} fb="design.step" onChange={setV} />;
    }
    render(<Jump />);
    await user.click(screen.getByRole("button", { name: "숫자 늘리기" }));
    expect(screen.getByRole("button", { name: "숫자 늘리기" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "숫자 줄이기" })).toHaveFocus();
  });
});

describe("ChangeNum", () => {
  it("처음 그릴 때는 움직임 클래스가 없고, 값이 바뀌면 붙는다", () => {
    const { rerender } = render(<ChangeNum value={3} />);
    expect(screen.getByText("3")).not.toHaveAttribute("class");
    rerender(<ChangeNum value={2} />);
    expect(screen.getByText("2")).toHaveClass("num-rise");
  });
});

describe("ResultLine", () => {
  it("글이 있으면 알림 칸에 보이고, 다음 누르기나 키에서 닫힌다", () => {
    function Host() {
      const [t, setT] = useState<string | null>("기록을 지웠어요");
      return (
        <ResultLine
          text={t}
          onClear={() => {
            setT(null);
          }}
        />
      );
    }
    const { unmount } = render(<Host />);
    expect(screen.getByRole("status")).toHaveTextContent("기록을 지웠어요");
    fireEvent.click(document.body);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    unmount();
    render(<Host />);
    fireEvent.keyDown(document.body, { key: "a" });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
