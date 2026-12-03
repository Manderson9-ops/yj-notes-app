import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../../app/AppShell";
import { createQueryClient } from "../../lib/queryClient";
import { SettingsPage } from "../../pages/SettingsPage";
import { FeedbackNoticeGate } from "./FeedbackNotice";

interface Call {
  method: string;
  url: string;
  body: unknown;
}
let calls: Call[];
let handler: (c: Call) => Response;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  localStorage.clear();
  calls = [];
  handler = () => json(404, { error: "not_found", message: "" });
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: { method?: string; body?: string }) => {
      const c: Call = {
        method: init?.method ?? "GET",
        url,
        body: init?.body ? (JSON.parse(init.body) as unknown) : undefined,
      };
      calls.push(c);
      return Promise.resolve(handler(c));
    }),
  );
  if (typeof HTMLDialogElement.prototype.showModal !== "function") {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute("open");
    };
  }
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const wrap = (ui: React.ReactNode, path = "/notes?q=abc#x") =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

/** 헤더 「앱 의견」 → 짚기 모드 배너 「화면 전체」 → 시트(T-FB2: 시트는 짚은 뒤나 「화면 전체」로 열린다). */
async function openSheet() {
  await userEvent.click(screen.getByRole("button", { name: "앱 의견" }));
  await userEvent.click(await screen.findByRole("button", { name: "화면 전체" }));
}

const OVERVIEW = {
  noteDays: 0,
  reports: 0,
  comments: 0,
  range: null,
  ingestState: "idle",
  security: { lastGlobalLockAt: null, failures7d: 0 },
  lastIngest: null,
  ask: { pending: 0, worker: { online: true, seenAt: null }, medianTotalMs7d: null },
  feedback: { new: 3, broken: 2 },
  milestones: { observed: 0, unobserved: 0 },
  recentNotes: [],
  recentLogs: [],
};

describe("헤더 버튼과 시트", () => {
  it("접근 이름은 「앱 의견」이고 설정 앞에 있어요", () => {
    wrap(<AppShell />);
    const btn = screen.getByRole("button", { name: "앱 의견" });
    const settings = screen.getByRole("link", { name: "설정" });
    expect(btn.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("종류·글·기록자가 다 있어야 보내지고, route 에는 ?·# 가 없어요", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    handler = (c) =>
      c.method === "POST" ? json(201, { id: 9, status: "new" }) : json(200, OVERVIEW);
    wrap(<AppShell />);
    await openSheet();
    const dlg = await screen.findByRole("dialog");
    const send = within(dlg).getByRole("button", { name: "보내기" });
    expect(send).toBeDisabled();
    await userEvent.click(within(dlg).getByRole("radio", { name: "불편해요" }));
    expect(send).toBeDisabled();
    await userEvent.type(within(dlg).getByRole("textbox"), "  글자가 작아요  ");
    expect(send).toBeEnabled();
    await userEvent.click(send);
    expect(await within(dlg).findByText("받았어요.")).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/feedback");
    expect(post?.body).toMatchObject({
      kind: "awkward",
      body: "글자가 작아요",
      by: "엄마",
      route: "/notes",
      appVersion: expect.any(String) as string,
      build: "",
    });
    expect(within(dlg).getByRole("textbox")).toHaveValue("");
  });

  it("429 와 실패 문구를 보이고 쓴 글은 지우지 않아요", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    handler = () => json(429, { error: "too_many", message: "" });
    wrap(<AppShell />);
    await openSheet();
    const dlg = await screen.findByRole("dialog");
    await userEvent.click(within(dlg).getByRole("radio", { name: "안 돼요" }));
    await userEvent.type(within(dlg).getByRole("textbox"), "안 눌려요");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    expect(await within(dlg).findByText("오늘은 의견을 더 받을 수 없어요.")).toBeInTheDocument();
    expect(within(dlg).getByRole("textbox")).toHaveValue("안 눌려요");
    handler = () => json(503, { error: "x", message: "" });
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    expect(await within(dlg).findByText("보내지 못했어요.")).toBeInTheDocument();
    expect(within(dlg).getByRole("textbox")).toHaveValue("안 눌려요");
  });

  it("200자를 넘으면 남은 글자 수가 보여요", async () => {
    wrap(<AppShell />);
    await openSheet();
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).queryByTestId("fb-left")).toBeNull();
    await userEvent.click(within(dlg).getByRole("textbox"));
    await userEvent.paste("가".repeat(201));
    expect(within(dlg).getByTestId("fb-left")).toHaveTextContent("남은 글자 79");
  });
});

describe("설정 「앱 의견」 절", () => {
  const item = (o: object) => ({
    id: 1,
    kind: "broken",
    body: "합성 글",
    status: "new",
    wontReason: null,
    reopenCount: 0,
    confirm: null,
    createdAt: "2020-01-12T03:00:00.000Z",
    updatedAt: "2020-01-12T03:00:00.000Z",
    ...o,
  });

  it("개요가 없어도 절을 그리고, 숫자는 API 값이에요", () => {
    handler = () => json(500, { error: "x", message: "" });
    wrap(<SettingsPage />, "/settings");
    expect(screen.getByRole("heading", { level: 2, name: "앱 의견" })).toBeInTheDocument();
    expect(screen.getByText("가족 모두에게 보여요.")).toBeInTheDocument();
    expect(screen.getByText("보낸 사람을 골라 주세요.")).toBeInTheDocument();
  });

  it("목록 상태 낱말·사유·잘 돼요/아직 안 돼요", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    let rows: Record<string, unknown>[] = [
      item({ id: 1, status: "done" }),
      item({ id: 2, status: "wont", wontReason: "exists", kind: "wish" }),
      item({ id: 3, status: "doing" }),
    ];
    handler = (c) => {
      if (c.url.startsWith("/api/overview")) return json(200, OVERVIEW);
      if (c.url.startsWith("/api/feedback?by=")) return json(200, { items: rows });
      if (c.url === "/api/feedback/1/confirm") {
        const b = c.body as { confirm: string };
        rows = rows.map((r) =>
          r.id === 1
            ? b.confirm === "still"
              ? { ...r, status: "new" }
              : { ...r, confirm: "ok" }
            : r,
        );
        return json(200, { status: "new", reopenCount: 1 });
      }
      return json(404, {});
    };
    wrap(<SettingsPage />, "/settings");
    expect(await screen.findByTestId("feedback-counts")).toHaveTextContent("새 의견 3 · 안 돼요 2");
    const list = await screen.findByTestId("feedback-list");
    expect(within(list).getByText("고쳤어요")).toBeInTheDocument();
    expect(within(list).getByText("이번엔 안 해요")).toBeInTheDocument();
    expect(within(list).getByText("이미 있는 기능이에요")).toBeInTheDocument();
    expect(within(list).getByText("고치는 중")).toBeInTheDocument();
    const ok = within(list).getByRole("button", { name: "잘 돼요" });
    expect(ok).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(within(list).getByRole("button", { name: "아직 안 돼요" }));
    expect(await screen.findByText("다시 받았어요.")).toBeInTheDocument();
    await waitFor(() => {
      expect(within(screen.getByTestId("feedback-list")).queryByText("고쳤어요")).toBeNull();
    });
  });

  it("빈 목록 문구", async () => {
    localStorage.setItem("yj.recorder", "아빠");
    handler = (c) =>
      c.url.startsWith("/api/feedback?") ? json(200, { items: [] }) : json(200, OVERVIEW);
    wrap(<SettingsPage />, "/settings");
    expect(await screen.findByText("아직 보낸 의견이 없어요.")).toBeInTheDocument();
  });
});

describe("반영 안내", () => {
  it("item 이 있으면 상자 하나를 보이고 곧바로 seen 을 알려요", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    localStorage.setItem("yj.deviceId", "dev-1");
    handler = (c) => {
      if (c.url.startsWith("/api/feedback/notice"))
        return json(200, {
          item: { id: 4, kind: "broken", body: "합성 글", updatedAt: "2020-01-12T03:00:00.000Z" },
        });
      if (c.url === "/api/feedback/4/seen") return new Response(null, { status: 204 });
      if (c.url === "/api/feedback/4/confirm") return json(200, { status: "new", reopenCount: 1 });
      return json(404, {});
    };
    wrap(<FeedbackNoticeGate />, "/");
    const dlg = await screen.findByRole("dialog", { name: "남겨 주신 의견을 고쳤어요" });
    expect(within(dlg).getByText("합성 글")).toBeInTheDocument();
    const notice = calls.find((c) => c.url.startsWith("/api/feedback/notice"));
    expect(notice?.url).toBe("/api/feedback/notice?device=dev-1&by=%EC%97%84%EB%A7%88");
    await waitFor(() => {
      expect(calls.some((c) => c.url === "/api/feedback/4/seen" && c.method === "POST")).toBe(true);
    });
    await userEvent.click(within(dlg).getByRole("button", { name: "아직 안 돼요" }));
    expect(await within(dlg).findByText("다시 받았어요.")).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("button", { name: "닫기" }));
    expect(calls.filter((c) => c.url.endsWith("/seen"))).toHaveLength(1);
  });

  it("기본 기록자가 없으면 by 를 빼고, item 이 없으면 아무것도 안 그려요", async () => {
    handler = () => json(200, { item: null });
    wrap(<FeedbackNoticeGate />, "/");
    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0]?.url).toMatch(/^\/api\/feedback\/notice\?device=[^&]+$/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("짚기 모드(T-FB2)", () => {
  it("헤더 「앱 의견」은 시트 대신 배너를 열고, 「그만」·Escape 로 끝난다", async () => {
    wrap(<AppShell />);
    await userEvent.click(screen.getByRole("button", { name: "앱 의견" }));
    expect(await screen.findByText("고칠 곳을 눌러 주세요")).toBeInTheDocument();
    expect(screen.getByText("고칠 곳을 눌러 주세요").closest("[aria-live]")).toHaveAttribute(
      "aria-live",
      "polite",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "그만" }));
    expect(screen.queryByText("고칠 곳을 눌러 주세요")).toBeNull();
    expect(screen.getByRole("button", { name: "앱 의견" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "앱 의견" }));
    await screen.findByText("고칠 곳을 눌러 주세요");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("고칠 곳을 눌러 주세요")).toBeNull();
  });

  it("짚기 모드 동안 덮개 밖 누르기·제출은 막히고, 「그만」 뒤에는 평소대로다", async () => {
    wrap(<AppShell />);
    const settings = screen.getByRole("link", { name: "설정" });
    await userEvent.click(screen.getByRole("button", { name: "앱 의견" }));
    await screen.findByText("고칠 곳을 눌러 주세요");
    const clicked = vi.fn();
    settings.addEventListener("click", clicked);
    await userEvent.click(settings);
    expect(clicked).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "그만" }));
    await userEvent.click(settings);
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("「화면 전체」는 시트를 열고 「이 화면 전체」 줄을 보이며, context 에 anchorId 가 없다", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    handler = (c) =>
      c.method === "POST" ? json(201, { id: 9, status: "new" }) : json(200, OVERVIEW);
    wrap(<AppShell />);
    await openSheet();
    const dlg = await screen.findByRole("dialog");
    expect(within(dlg).getByText("이 화면 전체")).toBeInTheDocument();
    await userEvent.click(within(dlg).getByRole("radio", { name: "안 돼요" }));
    await userEvent.type(within(dlg).getByRole("textbox"), "안 눌려요");
    await userEvent.click(within(dlg).getByRole("button", { name: "보내기" }));
    expect(await within(dlg).findByText("받았어요.")).toBeInTheDocument();
    const body = calls.find((c) => c.method === "POST")?.body as {
      context: Record<string, unknown>;
    };
    expect(body.context).toMatchObject({
      trail: [],
      theme: "basic",
      scheme: expect.stringMatching(/^(light|dark)$/) as string,
      contrast: false,
      largeText: false,
      viewportH: expect.any(Number) as number,
    });
    expect(body.context).not.toHaveProperty("anchorId");
    expect(body.context).not.toHaveProperty("itemIndex");
  });

  it("「다른 곳 짚기」는 쓰던 글을 둔 채 짚기 모드로 돌아간다", async () => {
    wrap(<AppShell />);
    await openSheet();
    const dlg = await screen.findByRole("dialog");
    await userEvent.type(within(dlg).getByRole("textbox"), "쓰던 글");
    await userEvent.click(within(dlg).getByRole("button", { name: "다른 곳 짚기" }));
    expect(await screen.findByText("고칠 곳을 눌러 주세요")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "화면 전체" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("textbox")).toHaveValue("쓰던 글");
  });

  it("설정 목록 행에 「짚은 곳: <이름>」을 그리고, 모르는 아이디는 그리지 않는다", async () => {
    localStorage.setItem("yj.recorder", "엄마");
    const base = {
      kind: "broken",
      body: "합성 글",
      status: "new",
      wontReason: null,
      reopenCount: 0,
      confirm: null,
      createdAt: "2020-01-12T03:00:00.000Z",
      updatedAt: "2020-01-12T03:00:00.000Z",
    };
    handler = (c) =>
      c.url.startsWith("/api/feedback?by=")
        ? json(200, {
            items: [
              { ...base, id: 1, anchorId: "notes.search.input" },
              { ...base, id: 2, anchorId: "zzz.unknown" },
              { ...base, id: 3, anchorId: null },
              { ...base, id: 4 },
            ],
          })
        : json(200, OVERVIEW);
    wrap(<SettingsPage />, "/settings");
    const list = await screen.findByTestId("feedback-list");
    const where = within(list).getAllByTestId("feedback-where");
    expect(where).toHaveLength(1);
    expect(where[0]).toHaveTextContent("짚은 곳: 알림장 검색칸");
  });
});
