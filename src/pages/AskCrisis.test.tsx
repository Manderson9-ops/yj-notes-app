// T-K1 화면 시험(A2·A9·위기 카드·「양육 질문으로 답 받기」). 합성 자료만.
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../lib/queryClient";
import AskDetailPage from "./AskDetailPage";
import AskPage from "./AskPage";
import { buildShareText } from "../lib/ask/share";

interface Call {
  method: string;
  path: string;
  body: unknown;
}
let calls: Call[];
let routes: Record<string, (c: Call) => Response>;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const ANSWER = {
  kind: "behavior",
  level: 7,
  levelTitle: "예시",
  levelReason: "방법을 바꿔 보며 1주 적어 봐요",
  summary: "합성 요약이에요",
  fromRecords: [],
  evidence: [{ ref: "SYN-1", point: "합성 근거", grade: "B" }],
  tryNow: [{ action: "안아 주기", say: "많이 속상했구나", basis: "SYN-1" }],
  avoid: ["혼내기"],
  observe: { what: "횟수", howLong: "1주", how: "적어 두기" },
  upIf: ["소아과에 물어봐요"],
  downIf: ["줄어요"],
  forAsker: "할머니께 한 줄",
};

function detail(over: Record<string, unknown> = {}) {
  return {
    question: {
      id: 7,
      askedBy: "엄마",
      body: "합성 질문 본문",
      createdAt: "2020-01-15T03:00:00.000Z",
    },
    status: "done",
    redFlag: false,
    answer: { level: 7, answer: ANSWER, createdAt: "2020-01-15T03:10:00.000Z", totalMs: 1 },
    feedback: [],
    votes: [],
    history: [],
    reask: { count: 0, reason: null, by: null },
    workerOnline: true,
    threadActive: false,
    redLock: false,
    cardUpdates: { used: 0, max: 3 },
    turnsUsed: 0,
    originQuestionId: null,
    turns: [],
    ...over,
  };
}

beforeEach(() => {
  calls = [];
  routes = {};
  localStorage.clear();
  localStorage.setItem("yj.recorder", "아빠");
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const path = url.replace(/^\/api/, "");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      const c: Call = { method, path, body };
      calls.push(c);
      const handler = routes[`${method} ${path.split("?")[0] ?? path}`];
      return Promise.resolve(handler ? handler(c) : json(404, { error: "not_found", message: "" }));
    }),
  );
  routes["GET /overview"] = () => json(404, {});
  routes["GET /ask/7/instant"] = () => json(200, { notes: [], docs: [] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderAt(path = "/ask/7") {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/ask" element={<AskPage />} />
          <Route path="/ask/:id" element={<AskDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const CRISIS_ANSWER = {
  kind: "crisis" as const,
  crisis: ["self" as const],
  level: 10,
  levelTitle: "지금 바로 진료·연락",
  levelReason: "지금은 연락이 먼저예요.",
  summary: "안내된 번호로 바로 전화해요.",
  fromRecords: [],
  evidence: [],
  tryNow: [],
  avoid: [],
  upIf: [],
  downIf: [],
  forAsker: "혼자 견디지 않아도 돼요.",
};
const crisisDetail = (over: Record<string, unknown> = {}) =>
  detail({
    crisis: ["self"],
    answer: {
      level: null,
      answer: CRISIS_ANSWER,
      createdAt: "2020-01-15T03:10:00.000Z",
      totalMs: 1,
    },
    ...over,
  });
const hrefs = (el: HTMLElement) =>
  [...el.querySelectorAll("a[href^='tel:']")].map((a) => a.getAttribute("href"));

describe("S50 입력: 쓰는 즉시 위기 안내 (A2)", () => {
  it("「죽고 싶어요」는 위급 카드 없이 위기 카드만, 첫 줄·첫 연락처가 109", async () => {
    routes["GET /ask"] = () => json(200, { items: [], nextBefore: null });
    const { container } = renderAt("/ask");
    await userEvent.type(screen.getByLabelText("궁금한 것"), "죽고 싶어요");
    const card = container.querySelector<HTMLElement>(".ask-crisis");
    if (!card) throw new Error("위기 카드가 없어요");
    expect(card.querySelector(".ask-crisis-line")).toHaveTextContent("109");
    expect(hrefs(card)[0]).toBe("tel:109");
    expect(container.querySelector(".ask-redflag")).toBeNull();
    expect(screen.getByText("보내면 가족이 함께 봐요.")).toBeInTheDocument();
  });

  it("다른 위급이 함께면 위급 카드 아래에 위기 카드", async () => {
    routes["GET /ask"] = () => json(200, { items: [], nextBefore: null });
    const { container } = renderAt("/ask");
    await userEvent.type(screen.getByLabelText("궁금한 것"), "아이를 흔들었어요 경련을 해요");
    const red = container.querySelector(".ask-redflag");
    const card = container.querySelector(".ask-crisis");
    if (!red || !card) throw new Error("두 카드가 다 있어야 해요");
    expect(red.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("S51 상세", () => {
  it.each(["pending", "failed"])(
    "집 PC 가 꺼져 있거나 실패해도(%s) 연락처가 보인다 (A9)",
    async (status) => {
      routes["GET /ask/7"] = () =>
        json(200, detail({ status, answer: undefined, crisis: ["violence"], workerOnline: false }));
      renderAt();
      const top = await screen.findByTestId("ask-crisis-top");
      expect(hrefs(top)).toEqual(["tel:112", "tel:119"]);
      expect(top).toHaveTextContent("이 질문은 가족이 함께 봐요. 메뉴에서 지울 수 있어요.");
    },
  );

  it("crisisOnly 면 붉은 고정 줄을 그리지 않는다", async () => {
    routes["GET /ask/7"] = () => json(200, crisisDetail({ redFlag: true, crisisOnly: true }));
    renderAt();
    await screen.findByTestId("ask-crisis-top");
    expect(screen.queryByTestId("ask-red-top")).toBeNull();
  });

  it.each(["pending", "failed"])(
    "보통 답 뒤 「죽고 싶어요」 위급 후속은 새 카드 전(%s)에도 붉은 줄이 남는다",
    async (cardStatus) => {
      routes["GET /ask/7"] = () =>
        json(
          200,
          detail({
            redLock: true,
            crisis: null,
            crisisOnly: true,
            turns: [
              {
                id: 17,
                seq: 1,
                kind: "followup",
                askedBy: "엄마",
                body: "죽고 싶어요",
                reaskReason: null,
                redFlag: true,
                status: "done",
                reply: null,
                crisis: ["self"],
                reviewScore: null,
                cardStatus,
                cardNote: null,
                cardVersion: null,
                createdAt: "2020-01-15T03:20:00.000Z",
                repliedAt: null,
              },
            ],
          }),
        );
      renderAt();
      expect(await screen.findByTestId("ask-red-top")).toHaveTextContent("119");
      expect(screen.queryByTestId("ask-crisis-top")).toBeNull();
    },
  );

  it("위기 답 카드는 머리줄과 「양육 질문으로 답 받기」뿐이고, 누르면 고정 이유로 요청한다", async () => {
    routes["GET /ask/7"] = () => json(200, crisisDetail());
    routes["POST /ask/7/reask"] = () => json(200, { status: "done" });
    renderAt();
    const card = await screen.findByRole("article", { name: "1번째 답" });
    expect(within(card).getAllByRole("button")).toHaveLength(1);
    expect(within(card).queryByRole("link")).toBeNull();
    expect(screen.queryByTestId("ask-vote-line")).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "양육 질문으로 답 받기" }));
    await waitFor(() => {
      expect(calls.find((c) => c.path === "/ask/7/reask")?.body).toEqual({
        by: "아빠",
        choice: "양육 질문으로 답 받기",
      });
    });
    await userEvent.click(screen.getByRole("button", { name: "메뉴" }));
    expect(screen.queryByRole("button", { name: "가족 의견·공유" })).toBeNull();
  });

  it.each([
    ["위급 잠금", { redLock: true }],
    ["카드 갱신을 다 씀", { cardUpdates: { used: 3, max: 3 } }],
  ])("%s 이면 단추가 없다", async (_, over) => {
    routes["GET /ask/7"] = () => json(200, crisisDetail(over));
    renderAt();
    await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.queryByRole("button", { name: "양육 질문으로 답 받기" })).toBeNull();
  });

  it("양육 답을 받은 뒤 「이전 답」 시트의 위기 답에도 연락처가 있다", async () => {
    routes["GET /ask/7"] = () =>
      json(
        200,
        detail({
          history: [
            {
              version: 1,
              level: null,
              createdAt: "2020-01-14T00:00:00.000Z",
              answer: CRISIS_ANSWER,
            },
          ],
        }),
      );
    renderAt();
    await screen.findByRole("article", { name: "2번째 답" });
    await userEvent.click(screen.getByRole("button", { name: "메뉴" }));
    await userEvent.click(screen.getByRole("button", { name: "이전 답 보기" }));
    const old = document.querySelector<HTMLElement>(".ask-old");
    if (!old) throw new Error("이전 답이 없어요");
    expect(hrefs(old)).toContain("tel:109");
  });

  it.each([
    [["unclear"], "info"],
    [["violence"], "alert"],
  ])("안내 색: %s → %s (애매함은 붉은 경고가 아니다)", async (crisis, tone) => {
    routes["GET /ask/7"] = () => json(200, detail({ crisis }));
    renderAt();
    const top = await screen.findByTestId("ask-crisis-top");
    expect(top.querySelector(".notice")).toHaveAttribute("data-tone", tone);
    expect(hrefs(top)).toContain("tel:119");
  });

  it("행동 답 카드 맨 아래에 연락처 네 개가 늘 있다", async () => {
    routes["GET /ask/7"] = () => json(200, detail());
    renderAt();
    const line = await screen.findByTestId("ask-callline");
    expect(line).toHaveTextContent("급할 때 119 · 학대 신고 112 · 마음이 힘들 때 109, 1577-0199");
    expect(hrefs(line)).toEqual(["tel:119", "tel:112", "tel:109", "tel:1577-0199"]);
  });
});

describe("공유 글", () => {
  it("crisis 가 있는 답은 안내 한 줄만", () => {
    for (const answer of [
      CRISIS_ANSWER,
      { ...ANSWER, kind: "behavior" as const, crisis: ["self" as const] },
    ]) {
      expect(
        buildShareText({
          id: 7,
          body: "합성 질문",
          askedBy: "엄마",
          createdAt: "2020-01-15T03:00:00.000Z",
          answer,
          level: null,
          origin: "https://example.test",
        }),
      ).toBe("앱에서 안내를 확인해요");
    }
  });
});
