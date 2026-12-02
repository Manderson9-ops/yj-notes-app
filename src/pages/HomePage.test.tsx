import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../lib/queryClient";
import HomePage from "./HomePage";

// R1-6: 적재 중·실패 배너 (자료 판정이 아니라 상태 안내).
const overview = (
  ingestState: "idle" | "running" | "failed",
  feedback?: { new: number; broken: number },
) => ({
  noteDays: 0,
  reports: 0,
  comments: 0,
  range: null,
  ingestState,
  security: { lastGlobalLockAt: null, failures7d: 0 },
  lastIngest: null,
  ask: { pending: 0, worker: { online: true, seenAt: null }, medianTotalMs7d: null },
  ...(feedback ? { feedback } : {}),
  milestones: { observed: 0, unobserved: 0 },
  recentNotes: [],
  recentLogs: [],
});

function renderHome(
  state: "idle" | "running" | "failed",
  feedback?: { new: number; broken: number },
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(overview(state, feedback)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("HomePage ingest banner (R1-6)", () => {
  it("running: asks to check again later", async () => {
    renderHome("running");
    const first = await screen.findByText("자료를 갱신하는 중이에요.");
    expect(first.parentElement?.textContent).toBe(
      "자료를 갱신하는 중이에요. 잠시 뒤 다시 확인해 주세요.",
    );
  });
  it("failed: says the last update failed", async () => {
    renderHome("failed");
    expect(await screen.findByText("마지막 갱신이 실패했어요.")).toBeInTheDocument();
    expect(screen.getByText("관리자에게 알려 주세요.")).toBeInTheDocument();
  });
  it("상단에 물어보기 큰 버튼이 있다", async () => {
    renderHome("idle");
    const link = await screen.findByRole("link", { name: "물어보기" });
    expect(link).toHaveAttribute("href", "/ask");
  });
  it("idle: no banner", async () => {
    renderHome("idle");
    await screen.findByText("아직 알림장이 없어요.");
    expect(screen.queryByText(/갱신/)).toBeNull();
  });

  it("앱 의견 중 안 돼요가 1 이상이면 한 줄과 설정 절 링크가 보여요", async () => {
    renderHome("idle", { new: 2, broken: 2 });
    const line = await screen.findByTestId("home-feedback");
    expect(line).toHaveTextContent("앱 의견 중 안 돼요 2건");
    expect(within(line).getByRole("link")).toHaveAttribute("href", "/settings#set-feedback");
  });
  it("안 돼요가 0 이거나 필드가 없으면 한 줄이 없어요", async () => {
    renderHome("idle", { new: 1, broken: 0 });
    await screen.findByText("아직 알림장이 없어요.");
    expect(screen.queryByTestId("home-feedback")).toBeNull();
  });
});
