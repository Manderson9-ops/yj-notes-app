import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskDetail } from "../../lib/ask/api";
import { WorkerStatus } from "./WorkerStatus";

const T0 = Date.parse("2020-06-01T03:00:00.000Z");

// 화면이 쓰는 필드만 채운 합성 상세(나머지는 쓰지 않는다)
const detail = (over: Partial<AskDetail>): AskDetail =>
  ({
    status: "pending",
    workerOnline: true,
    workerSeenAt: null,
    claimedAt: null,
    waitSince: new Date(T0).toISOString(),
    progressAt: null,
    ...over,
  }) as AskDetail;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("WorkerStatus 시간 흐름", () => {
  it("1초마다 다시 그려 기다린 시간·확인 시각이 흐른다", () => {
    render(<WorkerStatus detail={detail({})} medianTotalMs={null} checkedAt={T0} />);
    expect(screen.getByText("기다린 시간 0초")).toBeInTheDocument();
    expect(screen.getByTestId("ask-checked")).toHaveTextContent("0초 전 확인 · 5초마다 새로 봐요");
    act(() => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByText("기다린 시간 1분")).toBeInTheDocument();
    expect(screen.getByTestId("ask-checked")).toHaveTextContent("1분 전 확인");
  });

  it("작업 중의 집 PC 마지막 응답 초가 올라간다", () => {
    const progressAt = new Date(T0 - 10_000).toISOString();
    render(
      <WorkerStatus
        detail={detail({ status: "answering", progressAt })}
        medianTotalMs={null}
        checkedAt={T0}
      />,
    );
    expect(screen.getByText("집 PC 마지막 응답 10초 전")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("집 PC 마지막 응답 15초 전")).toBeInTheDocument();
  });

  it("옛 서버 응답(시각 필드 null)이면 시간 줄을 그리지 않고 켜짐 안내와 확인 줄만", () => {
    // 옛 서버라도 상세를 받았으니 dataUpdatedAt 은 0 보다 크다
    render(
      <WorkerStatus detail={detail({ waitSince: null })} medianTotalMs={null} checkedAt={T0} />,
    );
    expect(screen.getByText("집 PC가 켜져 있어요. 차례가 되면 가져가요.")).toBeInTheDocument();
    expect(screen.queryByText(/기다린 시간/)).toBeNull();
    expect(screen.getByTestId("ask-checked")).toBeInTheDocument();
  });

  it("nowMs 를 주면 시간이 흘러도 그 시각에 고정된다(S91 미리보기)", () => {
    render(
      <WorkerStatus detail={detail({})} medianTotalMs={null} checkedAt={T0} nowMs={T0 + 120_000} />,
    );
    expect(screen.getByText("기다린 시간 2분")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(600_000);
    });
    expect(screen.getByText("기다린 시간 2분")).toBeInTheDocument();
  });

  it("시계가 어긋나 미래 시각이 와도 0초로 센다", () => {
    const waitSince = new Date(T0 + 30_000).toISOString();
    render(<WorkerStatus detail={detail({ waitSince })} medianTotalMs={null} checkedAt={T0} />);
    expect(screen.getByText("기다린 시간 0초")).toBeInTheDocument();
  });
});
