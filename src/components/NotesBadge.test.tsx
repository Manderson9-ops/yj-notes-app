import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import NotesBadge from "./NotesBadge";
import { SEEN_KEY } from "./motion";

const overview = vi.hoisted(() => ({ dates: [] as string[] }));
vi.mock("../lib/notesApi", () => ({
  useOverview: () => ({ data: { recentNotes: overview.dates.map((date) => ({ date })) } }),
}));

beforeEach(() => {
  localStorage.clear();
  overview.dates = ["2020-01-15", "2020-01-14", "2020-01-10"];
});

describe("NotesBadge", () => {
  it("표시가 없는 기기는 배지 없이 가장 새 날짜로 표시를 시작한다", () => {
    render(<NotesBadge />);
    expect(screen.queryByText(/새 알림장/)).toBeNull();
    expect(localStorage.getItem(SEEN_KEY)).toBe("2020-01-15");
  });

  it("표시보다 새 알림장 수만 센다", () => {
    localStorage.setItem(SEEN_KEY, "2020-01-14");
    render(<NotesBadge />);
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText(/새 알림장 1개/)).toBeInTheDocument();
  });

  it("모두 새것이면 더 있을 수 있어 + 를 붙인다", () => {
    localStorage.setItem(SEEN_KEY, "2020-01-01");
    render(<NotesBadge />);
    expect(screen.getByText("3+")).toBeInTheDocument();
    expect(screen.getByText(/새 알림장 3\+?개 이상|새 알림장 3개 이상/)).toBeInTheDocument();
  });

  it("새것이 없으면 아무것도 그리지 않는다", () => {
    localStorage.setItem(SEEN_KEY, "2020-01-15");
    const { container } = render(<NotesBadge />);
    expect(container).toBeEmptyDOMElement();
  });

  it("화면의 개수 기준이 서버 overview 의 LIMIT 과 같다", () => {
    const server = readFileSync(
      resolve(import.meta.dirname, "../../server/routes/overview.ts"),
      "utf8",
    );
    const limit = /FROM note_day ORDER BY date DESC LIMIT (\d+)/.exec(server)?.[1];
    const badge = readFileSync(resolve(import.meta.dirname, "NotesBadge.tsx"), "utf8");
    const ui = /const OVERVIEW_NOTES = (\d+);/.exec(badge)?.[1];
    expect(limit).toBeDefined();
    expect(ui).toBe(limit);
  });
});
