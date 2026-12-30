// 앱 안 자료 찾기(T-G2) 화면 시험: 확보할 자료 줄·단추·찾은 자료·다시 답 받기, 설정 「찾은 자료」(관리자 기기만). 합성 자료만.
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../../lib/queryClient";
import AskDetailPage from "../../pages/AskDetailPage";
import { SettingsPage } from "../../pages/SettingsPage";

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
  level: 5,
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
const block = (over: Record<string, unknown> = {}) => ({
  request: null,
  needs: [
    {
      domain: "sleep",
      gapKind: "이 나이에 흔한가",
      status: "searching",
      label: "확보할 자료: 수면 · 이 나이에 흔한가 — 찾는 중",
    },
  ],
  found: [],
  canReask: false,
  ...over,
});
const detail = (research: unknown) => ({
  question: {
    id: 7,
    askedBy: "엄마",
    body: "합성 질문 본문",
    createdAt: "2020-01-15T03:00:00.000Z",
  },
  status: "done",
  redFlag: false,
  answer: { level: 5, answer: ANSWER, createdAt: "2020-01-15T03:10:00.000Z", totalMs: 1 },
  feedback: [],
  votes: [],
  history: [],
  reask: { count: 0, reason: null, by: null },
  research,
});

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
      calls.push({ method, path, body });
      const handler = routes[`${method} ${path.split("?")[0] ?? path}`];
      const c = { method, path, body };
      return Promise.resolve(handler ? handler(c) : json(404, { error: "not_found", message: "" }));
    }),
  );
  routes["GET /overview"] = () => json(404, {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderAsk() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={["/ask/7"]}>
        <Routes>
          <Route path="/ask/:id" element={<AskDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("답 카드의 자료 구역", () => {
  it("같은 주소가 두 번 와도 React key 가 겹치지 않는다", async () => {
    const error = vi.spyOn(console, "error");
    const found = [1, 2].map((id) => ({
      id,
      title: "합성 안내",
      org: "합성 기관",
      url: "https://www.cdc.gov/synthetic/x",
      host: "www.cdc.gov",
      state: "unconfirmed",
      tag: "관리자가 아직 확인하지 않은 자료",
    }));
    routes["GET /ask/7"] = () => json(200, detail(block({ found })));
    renderAsk();
    expect(await screen.findAllByRole("link", { name: "합성 안내 열기" })).toHaveLength(2);
    expect(error).not.toHaveBeenCalled();
  });

  it("꺼짐(research null)이면 구역이 없다", async () => {
    routes["GET /ask/7"] = () => json(200, detail(null));
    renderAsk();
    await screen.findByRole("article", { name: "1번째 답" });
    expect(screen.queryByTestId("ask-research")).toBeNull();
  });

  it("확보할 자료 줄과 「자료 찾아보기」: 누르면 본문 {} 로 POST", async () => {
    routes["GET /ask/7"] = () => json(200, detail(block()));
    routes["POST /ask/7/research"] = () => json(201, { id: 1, status: "waiting" });
    renderAsk();
    const line = await screen.findByText(/확보할 자료: 수면 · 이 나이에 흔한가 — 찾는 중/);
    expect(line).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "찾아보기" }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === "POST" && c.path === "/ask/7/research")).toBe(true);
    });
    expect(calls.find((c) => c.path === "/ask/7/research")?.body).toEqual({});
  });

  it("요청이 대기 중이면 단추 대신 안내 문구", async () => {
    routes["GET /ask/7"] = () =>
      json(
        200,
        detail(
          block({
            request: {
              id: 1,
              status: "waiting",
              code: null,
              createdAt: "2020-01-15T05:00:00Z",
              line: "찾아보는 중이에요. 집 PC 가 켜져 있을 때 찾아요",
            },
          }),
        ),
      );
    renderAsk();
    expect(await screen.findByText(/찾아보는 중이에요/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "찾아보기" })).toBeNull();
  });

  it("한도(429 research_limit)면 안내를 보인다", async () => {
    routes["GET /ask/7"] = () => json(200, detail(block()));
    routes["POST /ask/7/research"] = () =>
      json(429, { error: "research_limit", message: "오늘은 더 찾아볼 수 없어요" });
    renderAsk();
    await userEvent.click(await screen.findByRole("button", { name: "찾아보기" }));
    expect(await screen.findByText("오늘은 더 찾아볼 수 없어요")).toBeInTheDocument();
  });

  it("찾은 자료: 글자로만 그리고 링크 옆에 호스트·꼬리표, 인용·요약은 없다", async () => {
    routes["GET /ask/7"] = () =>
      json(
        200,
        detail(
          block({
            found: [
              {
                id: 3,
                title: "<b>합성 제목</b>",
                org: "합성기관",
                url: "https://www.example.org/a",
                host: "www.example.org",
                state: "unconfirmed",
                tag: "관리자가 아직 확인하지 않은 자료",
              },
            ],
          }),
        ),
      );
    renderAsk();
    const list = await screen.findByTestId("ask-found");
    expect(within(list).getByText(/<b>합성 제목<\/b>/)).toBeInTheDocument();
    expect(list.querySelector("b")).toBeNull();
    const a = within(list).getByRole("link", { name: /열기$/ });
    expect(a).toHaveAttribute("href", "https://www.example.org/a");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(list).getByText(/www\.example\.org/)).toBeInTheDocument();
    expect(within(list).getByText(/관리자가 아직 확인하지 않은 자료/)).toBeInTheDocument();
  });

  it("아직 안 읽은 자료가 있으면 목록 아래 설명 한 번, 확인한 자료뿐이면 없다", async () => {
    const row = (id: number, tag: string) => ({
      id,
      title: "합성 안내",
      org: "합성 기관",
      url: `https://www.cdc.gov/synthetic/${String(id)}`,
      host: "www.cdc.gov",
      state: tag === "관리자가 아직 확인하지 않은 자료" ? "unconfirmed" : "confirmed",
      tag,
    });
    routes["GET /ask/7"] = () =>
      json(
        200,
        detail(
          block({
            found: [
              row(1, "관리자가 아직 확인하지 않은 자료"),
              row(2, "관리자가 아직 확인하지 않은 자료"),
            ],
          }),
        ),
      );
    const first = renderAsk();
    await screen.findByTestId("ask-found");
    expect(screen.getAllByTestId("ask-unread-note")).toHaveLength(1);
    first.unmount();
    routes["GET /ask/7"] = () =>
      json(
        200,
        detail(block({ found: [row(3, "관리자가 읽고 확인한 자료"), row(4, "열어 본 글")] })),
      );
    renderAsk();
    await screen.findByTestId("ask-found");
    expect(screen.queryByTestId("ask-unread-note")).toBeNull();
  });

  it("「새 자료로 다시 답 받기」는 canReask 일 때만, 누르면 choice 로 POST", async () => {
    routes["GET /ask/7"] = () => json(200, detail(block({ canReask: true })));
    routes["POST /ask/7/reask"] = () => json(201, { id: 9, seq: 1 });
    renderAsk();
    await userEvent.click(await screen.findByRole("button", { name: "새 자료로 다시 답 받기" }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === "/ask/7/reask")).toBe(true);
    });
    expect(calls.find((c) => c.path === "/ask/7/reask")?.body).toEqual({
      by: "아빠",
      choice: "새 자료로 다시 답 받기",
    });
    // 시트의 다시 답변처럼 알림 칸에 알린다
    await waitFor(() => {
      expect(screen.getByTestId("ask-announce")).toHaveTextContent("다시 답변을 요청했어요.");
    });
    // 캡슐에서는 포커스를 옮기지 않는다(알림과 따라 내려가기만)
    expect(document.activeElement?.id).not.toBe("ask-chat");
  });
});

const ME = {
  deviceTag: "0123456789ab",
  admin: true,
  enabled: true,
  domains: [["sleep", "수면"]],
};
const ITEM = {
  id: 5,
  researchId: 1,
  url: "https://www.example.org/x",
  host: "www.example.org",
  title: "합성 안내문",
  org: "합성기관",
  domain: "sleep",
  domainLabel: "수면",
  gapKind: "이 나이에 흔한가",
  quotes: ["합성 인용 문장이에요."],
  summary: "합성 요약",
  status: "unconfirmed",
  fetchedAt: "2020-01-15T05:00:00Z",
  decidedAt: null,
  movedAt: null,
};
function renderSettings() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("설정 「찾은 자료」", () => {
  it("관리자 기기가 아니면 그리지 않고, 표시값 한 줄은 기기 값이 있을 때 보인다", async () => {
    routes["GET /research/me"] = () => json(200, { ...ME, admin: false });
    renderSettings();
    expect(await screen.findByTestId("device-tag")).toHaveTextContent("0123456789ab");
    expect(screen.queryByTestId("found-settings")).toBeNull();
    expect(calls.some((c) => c.path.startsWith("/research/found"))).toBe(false);
  });

  it("관리자 기기: 인용·요약이 보이고 「근거로 넣기」가 결정을 보낸다", async () => {
    routes["GET /research/me"] = () => json(200, ME);
    routes["GET /research/found"] = () => json(200, { items: [ITEM] });
    routes["POST /evidence-found/5/decision"] = () => json(200, { id: 5, status: "confirmed" });
    renderSettings();
    const list = await screen.findByTestId("found-list");
    expect(await within(list).findByText("합성 인용 문장이에요.")).toBeInTheDocument();
    await userEvent.click(within(list).getByRole("button", { name: "근거로 넣기" }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === "/evidence-found/5/decision")).toBe(true);
    });
    expect(calls.find((c) => c.path === "/evidence-found/5/decision")?.body).toEqual({
      decision: "confirm",
    });
  });
});

describe("보류한 자료(T-K5 A8)", () => {
  it("관리자 목록에 보류 까닭이 보이고 버리기로 결정할 수 있다", async () => {
    const hold = "보류: 더 이른 상담 신호예요";
    routes["GET /research/me"] = () => json(200, ME);
    routes["GET /research/found"] = () => json(200, { items: [{ ...ITEM, hold }] });
    renderSettings();
    expect(await screen.findByText(hold)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "버리기" })).toBeInTheDocument();
  });
});

describe("인용이 없는 자료(T-K3 링크만)", () => {
  it("「근거로 넣기」 단추를 그리지 않고 「버리기」는 그린다", async () => {
    routes["GET /research/me"] = () => json(200, ME);
    routes["GET /research/found"] = () =>
      json(200, { items: [{ ...ITEM, quotes: [], summary: null }] });
    renderSettings();
    expect(await screen.findByRole("button", { name: "버리기" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "근거로 넣기" })).toBeNull();
  });
});

describe("질문 상세: 찾은 자료 검토 시트(관리자 기기)", () => {
  const found = (id: number) => ({
    id,
    title: "합성 안내문",
    org: "합성기관",
    url: "https://www.example.org/x",
    host: "www.example.org",
    state: "unconfirmed" as const,
    tag: "관리자가 아직 확인하지 않은 자료",
  });
  const withFound = () => detail(block({ found: [found(5)] }));
  const openMenu = async (item: string) => {
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    await userEvent.click(await screen.findByRole("button", { name: item }));
  };

  it("가족 기기는 메뉴 항목도 「바로 검토하기」도 없고 /research/found 를 부르지 않는다", async () => {
    routes["GET /research/me"] = () => json(200, { ...ME, admin: false, domains: [] });
    routes["GET /ask/7"] = () => json(200, withFound());
    renderAsk();
    await screen.findByTestId("ask-found");
    await userEvent.click(await screen.findByRole("button", { name: "메뉴" }));
    await screen.findByRole("button", { name: "질문 지우기" });
    expect(screen.queryByRole("button", { name: "찾은 자료 검토하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "바로 검토하기" })).toBeNull();
    expect(calls.some((c) => c.path.startsWith("/research/found"))).toBe(false);
  });

  it("관리자 기기: 시트를 열 때만 /research/found 를 부르고, 버린 뒤에도 그 자리에서 다시 근거로 넣을 수 있다", async () => {
    let status = "unconfirmed";
    routes["GET /research/me"] = () => json(200, ME);
    routes["GET /ask/7"] = () => json(200, withFound());
    routes["GET /research/found"] = (c) =>
      json(200, { items: c.path.includes(status) ? [{ ...ITEM, status }] : [] });
    routes["POST /evidence-found/5/decision"] = (c) => {
      status = (c.body as { decision: string }).decision === "confirm" ? "confirmed" : "discarded";
      return json(200, { id: 5, status });
    };
    renderAsk();
    await screen.findByTestId("ask-found");
    await screen.findByRole("button", { name: "바로 검토하기" });
    expect(calls.some((c) => c.path.startsWith("/research/found"))).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "바로 검토하기" }));
    const review = await screen.findByTestId("found-review");
    expect(await within(review).findByText("합성 인용 문장이에요.")).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith("/research/found"))).toBe(true);
    const detailBefore = calls.filter((c) => c.path === "/ask/7").length;
    await userEvent.click(within(review).getByRole("button", { name: "버리기" }));
    // 버린 항목은 목록에서 사라지지 않고, 그 자리에서 다시 근거로 넣을 수 있다
    await userEvent.click(await within(review).findByRole("button", { name: "근거로 넣기" }));
    await waitFor(() => {
      expect(
        calls.filter((c) => c.path === "/evidence-found/5/decision").map((c) => c.body),
      ).toEqual([{ decision: "discard" }, { decision: "confirm" }]);
    });
    // 결정하면 질문 상세를 다시 본다
    await waitFor(() => {
      expect(calls.filter((c) => c.path === "/ask/7").length).toBeGreaterThan(detailBefore);
    });
  });

  it("메뉴의 「찾은 자료 검토하기」도 같은 시트를 연다", async () => {
    routes["GET /research/me"] = () => json(200, ME);
    routes["GET /ask/7"] = () => json(200, withFound());
    routes["GET /research/found"] = () => json(200, { items: [ITEM] });
    renderAsk();
    await openMenu("찾은 자료 검토하기");
    expect(await screen.findByTestId("found-review")).toBeInTheDocument();
  });
});

describe("찾은 자료로 고친 답(T-K5, A14·A15)", () => {
  const NHS = "NHS 내용을 우리말로 옮김 (Open Government Licence v3.0)";
  const revisedAnswer = {
    ...ANSWER,
    evidence: [{ ref: "합성 안내 둘", point: "합성 요약 근거" }],
    tryNow: [
      { action: "반만 먹어도 두어요", basis: "합성 안내 하나" },
      { action: "천천히 먹게 두어요", basis: "합성 안내 둘" },
    ],
  };
  const revised = (find: unknown) => ({
    ...detail(block({ needs: [] })),
    answer: { level: 5, answer: revisedAnswer, createdAt: "2020-01-15T03:20:00.000Z", totalMs: 1 },
    history: [{ version: 1, level: 5, createdAt: "2020-01-15T03:10:00.000Z", answer: ANSWER }],
    revisions: [
      {
        version: 2,
        afterTurnId: null,
        lines: ["할 일이 바뀌었어요"],
        changed: ["반만 먹어도 두어요"],
        sources: [
          {
            ref: "합성 안내 하나",
            tag: "관리자가 아직 확인하지 않은 자료 · 합성 기관",
            url: "https://www.cdc.gov/synthetic/one",
            quote: "A synthetic <b>quote</b> sentence.",
          },
          {
            ref: "합성 안내 둘",
            tag: `관리자가 읽고 확인한 자료 · ${NHS}`,
            url: "https://www.nhs.uk/synthetic/two",
            quote: null,
          },
        ],
      },
    ],
    find,
  });
  const find = (status: string, line: string) => ({
    status,
    line,
    missing: null,
    links: [],
    places: null,
    ask: null,
    updatedAt: "2020-01-15T03:15:00.000Z",
  });

  it("할 일 옆 꼬리표·열기, 「나」 발췌는 글자로만, NHS 는 라이선스 문구, 근거 줄은 꼬리표", async () => {
    routes["GET /ask/7"] = () => json(200, revised(find("found", "자료를 찾았어요")));
    renderAsk();
    const card = await screen.findByRole("article", { name: "2번째 답" });
    expect(within(card).getByText("할 일이 바뀌었어요")).toBeInTheDocument();
    const sources = within(card).getAllByTestId("ask-source");
    expect(sources.map((s) => s.textContent)).toEqual([
      " 관리자가 아직 확인하지 않은 자료 · 합성 기관 · 열기",
      ` 관리자가 읽고 확인한 자료 · ${NHS} · 열기`,
    ]);
    expect(within(card).getAllByRole("link", { name: "열기" })[0]).toHaveAttribute(
      "href",
      "https://www.cdc.gov/synthetic/one",
    );
    expect(card.querySelectorAll("blockquote")).toHaveLength(1);
    expect(card.querySelector("blockquote")?.textContent).toBe(
      "A synthetic <b>quote</b> sentence.",
    );
    expect(card.querySelector("blockquote b")).toBeNull();
  });

  it("두 번 고친 질문: 마지막 판 카드에 앞 판 할 일의 출처 표시도 남는다", async () => {
    const first = revised(find("found", "자료를 찾았어요"));
    const [v2] = first.revisions;
    const third = {
      ...revisedAnswer,
      tryNow: [...revisedAnswer.tryNow, { action: "셋째 판 할 일이에요", basis: "합성 안내 셋" }],
    };
    routes["GET /ask/7"] = () =>
      json(200, {
        ...first,
        answer: { ...first.answer, answer: third },
        history: [
          ...first.history,
          { version: 2, level: 5, createdAt: "2020-01-15T03:20:00.000Z", answer: revisedAnswer },
        ],
        // 서버는 그 판의 답이 아직 쓰는 앞 판 출처를 이어 붙여 준다
        revisions: [
          v2,
          {
            ...v2,
            version: 3,
            sources: [
              ...(v2?.sources ?? []),
              {
                ref: "합성 안내 셋",
                tag: "관리자가 아직 확인하지 않은 자료 · 셋째 기관",
                url: "https://www.cdc.gov/synthetic/three",
                quote: null,
              },
            ],
          },
        ],
      });
    renderAsk();
    const card = await screen.findByRole("article", { name: "3번째 답" });
    expect(
      within(card)
        .getAllByTestId("ask-source")
        .map((s) => s.textContent),
    ).toEqual([
      " 관리자가 아직 확인하지 않은 자료 · 합성 기관 · 열기",
      ` 관리자가 읽고 확인한 자료 · ${NHS} · 열기`,
      " 관리자가 아직 확인하지 않은 자료 · 셋째 기관 · 열기",
    ]);
  });

  it("고치는 중이면 서버의 줄만 보이고 자료 캡슐의 단추가 없다", async () => {
    routes["GET /ask/7"] = () =>
      json(200, revised(find("revising", "자료를 찾아 답을 고치고 있어요")));
    renderAsk();
    const capsule = await screen.findByTestId("ask-research");
    expect(capsule).toHaveTextContent("자료를 찾아 답을 고치고 있어요");
    expect(within(capsule).queryByRole("button")).toBeNull();
  });
});
