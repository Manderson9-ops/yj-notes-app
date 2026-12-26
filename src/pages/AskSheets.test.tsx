// 질문 상세 시트(T-CX1) 시험: 메뉴 항목 조건 · 시트를 닫아도 쓰던 글이 남는다 · 질문 상세에서는 하단 탭이 없다. 합성 자료만.
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../app/AppShell";
import { menuViews } from "../components/ask/AskMenu";
import type { AskDetail } from "../lib/ask/api";
import { createQueryClient } from "../lib/queryClient";
import AskDetailPage from "./AskDetailPage";
import { previewAnswer } from "./previewAnswer";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const base = (over: Record<string, unknown> = {}) =>
  ({
    question: {
      id: 7,
      askedBy: "엄마",
      body: "합성 질문 본문",
      createdAt: "2020-01-15T02:00:00.000Z",
    },
    status: "done",
    redFlag: false,
    redLock: false,
    answer: {
      level: 5,
      answer: previewAnswer(5, "예시"),
      createdAt: "2020-01-15T03:10:00.000Z",
      totalMs: 1,
      reviewScore: null,
    },
    reask: { count: 0, reason: null, by: null },
    history: [],
    turns: [],
    threadActive: false,
    workerOnline: true,
    workerSeenAt: null,
    cardUpdates: { used: 0, max: 3 },
    turnsUsed: 0,
    originQuestionId: null,
    research: null,
    votes: [],
    feedback: [],
    ...over,
  }) as unknown as AskDetail;

describe("menuViews — 메뉴 항목 조건", () => {
  const found = {
    request: null,
    needs: [],
    found: [{ id: 1, title: "t", org: "o", url: "u", host: "h", state: "unconfirmed", tag: "x" }],
    canReask: false,
  } as unknown as AskDetail["research"];
  const hist = [
    { version: 1, level: 5, createdAt: "2020-01-14T00:00:00.000Z", answer: previewAnswer(5, "x") },
  ];

  it("끝난 질문: 메모·가족 의견·비슷한 자료, 이전 답은 이력이 있을 때만", () => {
    expect(menuViews(base(), false)).toEqual(["memo", "vote", "instant"]);
    expect(menuViews(base({ history: hist }), false)).toEqual(["memo", "old", "vote", "instant"]);
  });
  it("검토하기는 관리자 기기 + 찾은 자료 + 위급 아님 + 끝난 질문일 때만", () => {
    expect(menuViews(base({ research: found }), true)).toContain("review");
    expect(menuViews(base({ research: found }), false)).not.toContain("review");
    expect(menuViews(base({ research: null }), true)).not.toContain("review");
    expect(menuViews(base({ research: found, redLock: true }), true)).not.toContain("review");
    expect(menuViews(base({ research: found, status: "answering" }), true)).not.toContain("review");
  });
  it("답이 없으면 메모·가족 의견이 없고 비슷한 자료만 남는다", () => {
    expect(menuViews(base({ status: "pending", answer: undefined }), false)).toEqual(["instant"]);
  });
});

describe("시트와 하단 탭", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const path = url.replace(/^\/api/, "").split("?")[0];
        if (path === "/ask/7") return Promise.resolve(json(200, base()));
        if (path === "/ask/7/instant") return Promise.resolve(json(200, { notes: [], docs: [] }));
        return Promise.resolve(json(404, { error: "not_found", message: "" }));
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const renderAt = (path: string) =>
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/ask/:id" element={<AskDetailPage />} />
              <Route path="/ask" element={<p>목록</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("질문 상세에서는 하단 탭이 없고, 목록에서는 있다", async () => {
    const view = renderAt("/ask/7");
    await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.queryByRole("navigation", { name: "주요 메뉴" })).toBeNull();
    view.unmount();
    renderAt("/ask");
    expect(await screen.findByRole("navigation", { name: "주요 메뉴" })).toBeInTheDocument();
  });

  it("메모 시트를 닫았다 다시 열어도 쓰던 글이 남는다", async () => {
    renderAt("/ask/7");
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: "해 봤어요 메모 남기기" }));
    const box = await screen.findByRole("textbox", { name: "해 봤어요 메모" });
    await userEvent.type(box, "쓰다 만 글");
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: "해 봤어요 메모 남기기" }));
    expect(await screen.findByRole("textbox", { name: "해 봤어요 메모" })).toHaveValue(
      "쓰다 만 글",
    );
  });
});

describe("질문이 바뀔 때·처음 자리·위급 줄", () => {
  const found = {
    request: null,
    needs: [],
    found: [
      {
        id: 1,
        title: "t",
        org: "o",
        url: "https://example.org",
        host: "example.org",
        state: "unconfirmed",
        tag: "x",
      },
    ],
    canReask: false,
  };
  let scrollTo: ReturnType<typeof vi.fn>;
  let scrollBy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    scrollBy = vi.fn();
    vi.stubGlobal("scrollBy", scrollBy);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const stub = (map: Record<string, unknown>) =>
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const path = url.replace(/^\/api/, "").split("?")[0] ?? "";
        const hit = map[path];
        return Promise.resolve(
          hit === undefined ? json(404, { error: "not_found", message: "" }) : json(200, hit),
        );
      }),
    );
  const q = (id: number, over: Record<string, unknown> = {}) =>
    base({
      question: {
        id,
        askedBy: "엄마",
        body: `합성 질문 ${String(id)}`,
        createdAt: "2020-01-15T02:00:00.000Z",
      },
      ...over,
    });
  let client = createQueryClient();
  const renderAt = (path: string) => {
    client = createQueryClient();
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Link to="/ask/8">다음 질문</Link>
          <Routes>
            <Route path="/ask/:id" element={<AskDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };
  /** 요청마다 함수로 답한다(같은 길에 다른 응답을 줄 수 있다). */
  const stubFn = (fn: (path: string) => Response | undefined) =>
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        const path = url.replace(/^\/api/, "").split("?")[0] ?? "";
        return Promise.resolve(fn(path) ?? json(404, { error: "not_found", message: "" }));
      }),
    );
  const noInstant = (p: string) =>
    p.endsWith("/instant") ? json(200, { notes: [], docs: [] }) : undefined;

  it("다른 질문으로 가면 쓰던 글·열린 시트가 넘어가지 않는다", async () => {
    stub({
      "/ask/7": q(7),
      "/ask/8": q(8),
      "/ask/7/instant": { notes: [], docs: [] },
      "/ask/8/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    const field = await screen.findByRole("textbox", { name: "이어서 궁금한 것" });
    await userEvent.type(field, "쓰던 글");
    await userEvent.click(screen.getByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: "해 봤어요 메모 남기기" }));
    await userEvent.type(await screen.findByRole("textbox", { name: "해 봤어요 메모" }), "메모 글");
    await userEvent.click(screen.getByRole("link", { name: "다음 질문" }));
    expect(await screen.findByText("합성 질문 8")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "이어서 궁금한 것" })).toHaveValue("");
    expect(screen.queryByTestId("ask-sheet")).toBeNull();
  });

  it("끝나지 않은 질문을 눌러 들어오면(PUSH) 맨 위로 옮긴다", async () => {
    stub({
      "/ask/7": q(7),
      "/ask/8": q(8, { status: "answering", answer: undefined }),
      "/ask/7/instant": { notes: [], docs: [] },
      "/ask/8/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    await screen.findByRole("article", { name: "1번째 답" });
    Object.defineProperty(window, "scrollY", { value: 300, configurable: true });
    scrollTo.mockClear();
    await userEvent.click(screen.getByRole("link", { name: "다음 질문" }));
    await screen.findByText("합성 질문 8");
    expect(scrollTo).toHaveBeenCalled();
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });

  it("뒤로 가기·새로 고침(POP)으로 이미 내려간 자리는 건드리지 않는다", async () => {
    stub({
      "/ask/7": q(7, { status: "answering", answer: undefined }),
      "/ask/7/instant": { notes: [], docs: [] },
    });
    Object.defineProperty(window, "scrollY", { value: 300, configurable: true });
    renderAt("/ask/7");
    await screen.findByText("합성 질문 7");
    expect(scrollTo).not.toHaveBeenCalled();
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });

  it("위급이면 붉은 줄 아래에 「연락한 뒤에 읽어 주세요」가 보통 줄로 있고, 답은 행동 구획이 먼저다", async () => {
    stub({ "/ask/7": q(7, { redFlag: true }), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    const card = await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.getByText("아래 답변은 연락한 뒤에 읽어 주세요.")).toBeInTheDocument();
    const heads = [...card.querySelectorAll("h3")].map((h) => h.textContent);
    expect(heads.slice(0, 3)).toEqual(["지금 해 볼 것", "피할 것", "상의할 때"]);
    expect(heads).toContain("자세한 상황");
  });

  it("위급이면 「이전 답」에서도 연락처가 맨 위이고, 힘들다는 말이 있어도 순서를 바꾸지 않는다", async () => {
    const answer = {
      ...previewAnswer(5, "x"),
      oneLine: "합성 한 문장 답이에요.",
      forAsker: "합성 위로 한 줄이에요.",
    };
    stub({
      "/ask/7": q(7, {
        redFlag: true,
        question: { ...base().question, body: "저도 너무 힘들어요" },
        history: [{ version: 1, level: 5, createdAt: "2020-01-14T00:00:00.000Z", answer }],
      }),
      "/ask/7/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    await screen.findByRole("article", { name: "1번째 답" });
    await userEvent.click(screen.getByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: "이전 답 보기" }));
    const old = (await screen.findByTestId("ask-sheet")).querySelector<HTMLElement>(
      ".ask-old article",
    );
    if (!old) throw new Error("이전 답이 없어요");
    expect(old.firstElementChild).toHaveAttribute("data-testid", "ask-callline");
    expect(within(old).getAllByTestId("ask-callline")).toHaveLength(1);
    const heads = [...old.querySelectorAll("h3")].map((h) => h.textContent);
    expect(heads.slice(0, 3)).toEqual(["지금 해 볼 것", "피할 것", "상의할 때"]);
    expect(heads.indexOf("질문하신 분께")).toBeGreaterThan(2);
  });

  it("입력 줄 위의 위급 안내에는 「아래 답변…」 문장이 없다", async () => {
    stub({ "/ask/7": q(7), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    await userEvent.type(
      await screen.findByRole("textbox", { name: "이어서 궁금한 것" }),
      "경련을 했어요",
    );
    expect(await screen.findByText(/지금 바로 119/)).toBeInTheDocument();
    expect(screen.queryByText("아래 답변은 연락한 뒤에 읽어 주세요.")).toBeNull();
  });

  it("다시 답변 중이라 새 답이 아직 없으면 「이전 답이에요」만 보인다", async () => {
    const hist = [
      {
        version: 1,
        level: 5,
        createdAt: "2020-01-14T00:00:00.000Z",
        answer: previewAnswer(5, "x"),
      },
    ];
    stub({
      "/ask/7": q(7, { status: "answering", answer: undefined, history: hist }),
      "/ask/7/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.getByText("이전 답이에요")).toBeInTheDocument();
    expect(screen.queryByText(/새 답이 아래에/)).toBeNull();
  });

  it("자료가 있어도 찾는 중이 아니면 「다시 찾기」가 남는다", async () => {
    stub({
      "/ask/7": q(7, { research: found }),
      "/research/me": { deviceTag: null, admin: false, enabled: true, domains: [] },
      "/ask/7/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    expect(await screen.findByRole("button", { name: "다시 찾기" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "t 열기" })).toHaveClass("ask-open");
  });

  it("메뉴에서 「질문 지우기」는 맨 끝이다", async () => {
    stub({ "/ask/7": q(7), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    const items = (await screen.findAllByRole("listitem")).filter((li) => li.closest(".ask-menu"));
    expect(items.at(-1)).toHaveTextContent("질문 지우기");
  });
  it("조회가 한 번 실패해도 받아 둔 질문과 쓰던 글은 지워지지 않는다(404 만 오류를 보인다)", async () => {
    let mode: "ok" | "500" | "404" = "ok";
    stubFn((p) => {
      if (p === "/ask/7")
        return mode === "ok"
          ? json(200, q(7))
          : mode === "500"
            ? json(500, { error: "server_error", message: "x" })
            : json(404, { error: "not_found", message: "x" });
      return noInstant(p);
    });
    renderAt("/ask/7");
    const field = await screen.findByRole("textbox", { name: "이어서 궁금한 것" });
    await userEvent.type(field, "쓰던 글");
    mode = "500";
    await act(async () => {
      await client.refetchQueries({ queryKey: ["ask", "detail", 7] });
    });
    // 조회는 실패했고(오류 상태), 그래도 받아 둔 화면과 쓰던 글은 남는다
    expect(client.getQueryState(["ask", "detail", 7])?.status).toBe("error");
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("textbox", { name: "이어서 궁금한 것" })).toHaveValue("쓰던 글");
    mode = "404";
    await act(async () => {
      await client.refetchQueries({ queryKey: ["ask", "detail", 7] });
    });
    expect(await screen.findByText("찾는 자료가 없어요.")).toBeInTheDocument();
  });

  it("기다리던 화면에서 답이 와도 자리를 옮기지 않는다(처음 자리는 첫 데이터에서 한 번만)", async () => {
    let done = false;
    stubFn((p) =>
      p === "/ask/7"
        ? json(200, done ? q(7) : q(7, { status: "answering", answer: undefined }))
        : noInstant(p),
    );
    renderAt("/ask/7");
    await screen.findByRole("heading", { name: "진행 상황" });
    // 마지막 항목이 화면 아래에 있다고 꾸민다(옛 동작이면 답이 오는 순간 그리로 내려간다)
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => ({
        top: 5000,
        bottom: 5100,
        height: 100,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: 5000,
        toJSON: () => ({}),
      }));
    const by = scrollBy;
    by.mockClear();
    done = true;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["ask", "detail", 7] });
    });
    await screen.findByRole("article", { name: "1번째 답" });
    expect(by).not.toHaveBeenCalled();
    rect.mockRestore();
  });

  it("완료인데 답이 없으면 안내가 줄기에 보인다", async () => {
    stub({ "/ask/7": q(7, { answer: undefined }), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    expect(await screen.findByText("답변을 불러오지 못했어요.")).toBeInTheDocument();
  });

  it("글자가 800자부터 입력 줄 위에 「n / 1000」이 보인다", async () => {
    stub({ "/ask/7": q(7), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    const field = await screen.findByRole("textbox", { name: "이어서 궁금한 것" });
    fireEvent.change(field, { target: { value: "가".repeat(799) } });
    expect(screen.queryByTestId("ask-chat-count")).toBeNull();
    fireEvent.change(field, { target: { value: "가".repeat(800) } });
    expect(screen.getByTestId("ask-chat-count")).toHaveTextContent("800 / 1000");
  });

  it("안 보이는 아래쪽에 새 글이 오면 「아래에 새 글이 있어요」가 뜨고, 누르면 마지막으로 간다", async () => {
    let turns: unknown[] = [];
    stubFn((p) => (p === "/ask/7" ? json(200, q(7, { turns })) : noInstant(p)));
    renderAt("/ask/7");
    await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.queryByTestId("ask-newbelow")).toBeNull();
    // 마지막 항목이 화면 아래로 밀려 안 보이는 것으로 꾸민다
    const rect = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const top = this.closest(".ask-flow") ? 5000 : 0;
        return {
          top,
          bottom: top + 100,
          height: 64,
          left: 0,
          right: 0,
          width: 0,
          x: 0,
          y: top,
          toJSON: () => ({}),
        };
      });
    turns = [
      {
        id: 1,
        seq: 1,
        kind: "followup",
        askedBy: "엄마",
        body: "새 말",
        reaskReason: null,
        redFlag: false,
        status: "done",
        reply: "새 짧은 답",
        reviewScore: null,
        cardStatus: "none",
        cardNote: null,
        cardVersion: null,
        createdAt: "2020-01-15T04:00:00.000Z",
        repliedAt: "2020-01-15T04:01:00.000Z",
      },
    ];
    await act(async () => {
      await client.refetchQueries({ queryKey: ["ask", "detail", 7] });
    });
    const btn = await screen.findByTestId("ask-newbelow");
    expect(btn).toHaveTextContent("아래에 새 글이 있어요");
    const by = scrollBy;
    by.mockClear();
    await userEvent.click(btn);
    expect(by).toHaveBeenCalled();
    expect(screen.queryByTestId("ask-newbelow")).toBeNull();
    // 버튼이 사라져도 포커스는 새 글로 간다
    expect(document.activeElement?.textContent).toContain("새 말");
    rect.mockRestore();
  });

  it("비교 시트: 오른쪽 답이 지금 답이 아니면 「그다음 답」", async () => {
    const hist = [1, 2].map((version) => ({
      version,
      level: 4 + version,
      createdAt: "2020-01-14T00:00:00.000Z",
      answer: previewAnswer(4 + version, "x"),
    }));
    stub({ "/ask/7": q(7, { history: hist }), "/ask/7/instant": { notes: [], docs: [] } });
    renderAt("/ask/7");
    const cards = await screen.findAllByRole("article");
    expect(cards.length).toBe(3);
    const second = screen.getByRole("article", { name: "2번째 답" });
    await userEvent.click(within(second).getByRole("button", { name: /이전 답과 비교/ }));
    const sheet = await screen.findByTestId("ask-sheet");
    expect(within(sheet).getByText(/그다음 답/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/지금 답/)).toBeNull();
  });

  it("비슷한 자료 시트의 조회가 실패하면 빈 화면 대신 안내가 보인다", async () => {
    stubFn((p) =>
      p === "/ask/7"
        ? json(200, q(7))
        : p === "/ask/7/instant"
          ? json(500, { error: "server_error", message: "잠시 뒤 다시 해 주세요." })
          : undefined,
    );
    renderAt("/ask/7");
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: "비슷한 알림장·자료" }));
    expect(
      await within(await screen.findByTestId("ask-sheet")).findByRole("alert"),
    ).toBeInTheDocument();
  });

  it("자료 캡슐 단추 순서: 새 자료로 다시 답 받기 → 바로 검토하기 → 다시 찾기", async () => {
    const research = {
      request: { status: "done", line: "찾았어요" },
      needs: [],
      found: [
        {
          id: 1,
          title: "t",
          org: "o",
          url: "https://example.org",
          host: "example.org",
          state: "unconfirmed",
          tag: "x",
        },
      ],
      canReask: true,
    };
    stub({
      "/ask/7": q(7, { research }),
      "/research/me": { deviceTag: "t", admin: true, enabled: true, domains: [] },
      "/ask/7/instant": { notes: [], docs: [] },
    });
    renderAt("/ask/7");
    const cap = await screen.findByTestId("ask-research");
    await waitFor(() => {
      expect(within(cap).getAllByRole("button").length).toBe(3);
    });
    expect(
      within(cap)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["새 자료로 다시 답 받기", "바로 검토하기", "다시 찾기"]);
  });
});
