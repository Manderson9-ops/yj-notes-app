/// <reference types="node" />
// T-U1 화면: 저장 실패 되돌리기, 연타 순서, 기록자 없음, 후보 없음, 옛 서버 응답. 합성 자료만.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteDaySchema } from "../../lib/notesSchemas";
import { createQueryClient, handleLogout, handleUnauthorized } from "../../lib/queryClient";
import { milestonesKey } from "./api";
import NoteDetailPage from "../../pages/NoteDetailPage";
import MilestonesPage from "./MilestonesPage";
import NoteFamily from "./NoteFamily";
import SummaryPage from "./SummaryPage";
import TodayCards from "./TodayCards";

const item = (id: string, over: object = {}) => ({
  id,
  domain: "언어",
  ageMonth: 24,
  text: `합성 이정표 ${id}`,
  source: { name: "SYN", url: null },
  check: null,
  candidates: [],
  ...over,
});
const data = { ageMonths: 25, noteDate: "2020-03-02", items: [item("A"), item("B")] };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface Sent {
  url: string;
  body: {
    answer?: string | null;
    recorder?: string;
    note?: string | null;
    device?: string;
    pressedAt?: number;
  };
  respond: (res: Response) => void;
}
let writes: Sent[];

function stubFetch(get: (url: string) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit = {}) => {
      if ((init.method ?? "GET") === "GET") return Promise.resolve(get(url));
      return new Promise<Response>((respond) => {
        writes.push({
          url,
          body: JSON.parse(typeof init.body === "string" ? init.body : "{}") as Sent["body"],
          respond,
        });
      });
    }),
  );
}
const saved = (answer: string) =>
  json({ check: { answer, recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" } });

function mount(el: React.ReactElement) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>{el}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const card = (id: string) => screen.getByRole("article", { name: `합성 이정표 ${id}` });
const radio = (id: string, name: string) => within(card(id)).getByRole("radio", { name });

/** 두 번 두드림으로 보지 않게 1초 넘게 지난 것으로 한다. */
let skipped = 0;
const realNow = performance.now.bind(performance);
const later1s = () => {
  skipped += 1_001;
  vi.spyOn(performance, "now").mockImplementation(() => realNow() + skipped);
};

beforeEach(() => {
  // jsdom 에는 없다.
  Element.prototype.scrollIntoView = vi.fn();
  writes = [];
  localStorage.clear();
  localStorage.setItem("yj.recorder", "엄마");
  stubFetch(() => json(data));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("이정표 답 저장", () => {
  it("바로 보이고, 실패하면 되돌리며 이유를 알린다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(radio("A", "집에서 봤어요")).toBeChecked();
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({ error: "x", message: "잠시 후 다시 시도해 주세요." }, 500));
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent(
      "저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
    );
    later1s();
    expect(radio("A", "집에서 봤어요")).not.toBeChecked();
  });

  it("누르는 즉시 보내고 늘 커지는 누른 때를 싣는다. 늦게 온 앞 응답은 표시를 바꾸지 않는다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await userEvent.click(radio("B", "잘 모르겠어요"));
    expect(writes.map((w) => w.body.answer)).toEqual(["seen", "not_yet", "unsure"]);
    expect(writes[1]?.body.pressedAt).toBeGreaterThan(writes[0]?.body.pressedAt ?? Infinity);
    const kept = (answer: string) => ({
      answer,
      recorder: "엄마",
      updatedAt: "2020-03-02T00:00:00.000Z",
    });
    stubFetch(() =>
      json({
        ...data,
        items: [item("A", { check: kept("not_yet") }), item("B", { check: kept("unsure") })],
      }),
    );
    // 응답이 뒤바뀌어 온다.
    writes[1]?.respond(saved("not_yet"));
    writes[2]?.respond(saved("unsure"));
    expect(await within(card("A")).findByTestId("ms-who")).toHaveTextContent("엄마");
    writes[0]?.respond(saved("seen"));
    await new Promise((r) => setTimeout(r, 30));
    expect(radio("A", "아직 못 봤어요")).toBeChecked();
    expect(radio("B", "잘 모르겠어요")).toBeChecked();
    expect(within(card("A")).queryByRole("alert")).toBeNull();
    expect(within(card("A")).getByRole("link", { name: "물어보기" })).toHaveAttribute(
      "href",
      "/ask",
    );
  });

  it("뒤 요청만 먼저 실패하고 앞 요청이 나중에 성공하면 앞 답과 뒤 답의 실패를 함께 보인다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    writes[1]?.respond(json({}, 500));
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent("「아직 못 봤어요」");
    later1s();
    const check = { answer: "seen", recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check }), item("B")] }));
    writes[0]?.respond(saved("seen"));
    await waitFor(() => {
      expect(radio("A", "집에서 봤어요")).toBeChecked();
    });
    expect(within(card("A")).getByRole("alert")).toHaveTextContent("「아직 못 봤어요」");
  });

  it("앞 요청이 실패해도 뒤 값의 표시는 그대로다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    writes[0]?.respond(json({}, 500));
    await new Promise((r) => setTimeout(r, 30));
    expect(within(card("A")).queryByRole("alert")).toBeNull();
    expect(radio("A", "아직 못 봤어요")).toBeChecked();
    expect(within(card("A")).getByText("저장하고 있어요")).toBeInTheDocument();
  });

  it("기록자가 없으면 저장하지 않고 먼저 고르게 한다", async () => {
    localStorage.removeItem("yj.recorder");
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    expect(screen.getByText("누가 답하는지 먼저 골라 주세요.")).toBeInTheDocument();
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(writes).toHaveLength(0);
    await userEvent.click(screen.getByRole("radio", { name: "할머니" }));
    await userEvent.click(radio("A", "집에서 봤어요"));
    await waitFor(() => {
      expect(writes[0]?.body.recorder).toBe("할머니");
    });
    expect(localStorage.getItem("yj.recorder")).toBe("할머니");
  });

  it("홈 카드는 실패하면 조용히 숨고, 답 저장이 실패하면 단추가 돌아온다", async () => {
    stubFetch(() => json({ noteDays: 0 })); // 옛 서버처럼 모양이 다른 응답
    const { container, unmount } = mount(<TodayCards />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
    unmount();

    stubFetch(() => json({ milestone: item("A"), answeredToday: false, onThisDay: null }));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    expect(screen.getByText("저장하고 있어요")).toBeInTheDocument();
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({}, 500));
    expect(await screen.findByRole("alert")).toHaveTextContent("저장하지 못했어요.");
    later1s();
    expect(screen.queryByText("오늘은 답했어요")).toBeNull();
  });
});

describe("알림장 상세 아래", () => {
  const oldDay = {
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  };

  it("옛 서버 응답(필드 없음)은 빈 배열이고, 후보가 없으면 구역을 그리지 않는다", () => {
    const day = noteDaySchema.parse(oldDay);
    expect(day.milestones).toEqual([]);
    expect(day.reactions).toEqual([]);
    mount(<NoteFamily day={day} />);
    expect(screen.queryByRole("heading", { name: "이 날 글에서 찾은 이정표 후보" })).toBeNull();
    expect(screen.getByRole("heading", { name: "가족 반응" })).toBeInTheDocument();
  });

  it("마음 연타는 한 번만 보낸다", async () => {
    mount(<NoteFamily day={noteDaySchema.parse(oldDay)} />);
    const heart = screen.getByRole("button", { name: "마음 남기기" });
    await userEvent.click(heart);
    await userEvent.click(heart);
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect(writes[0]?.body).toMatchObject({ recorder: "엄마" });
    expect(writes[0]?.body).not.toHaveProperty("note");
    expect(heart).toHaveAttribute("aria-pressed", "true");
  });

  it("마음을 저장하는 동안 쓴 메모는 지워지지 않는다", async () => {
    mount(<NoteFamily day={noteDaySchema.parse(oldDay)} />);
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    const memo = screen.getByRole("textbox", { name: "짧은 메모" });
    await userEvent.type(memo, "합성 메모");
    writes[0]?.respond(
      json({ recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "메모 남기기" })).toBeEnabled());
    expect(memo).toHaveValue("합성 메모");
  });
});

const app = (entry: string) =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/" element={<TodayCards />} />
          <Route path="/milestones" element={<MilestonesPage />} />
          <Route path="/milestones/summary" element={<SummaryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const todayOrList = (url: string) =>
  url.includes("/home/today")
    ? json({ milestone: item("A"), answeredToday: false, onThisDay: null })
    : json(data);
const group = (name: string) => screen.getByRole("heading", { level: 2, name }).closest("section");
const UNSAVED = "저장하지 못한 답이 있어요";

describe("화면을 옮겨도 남는 저장 상태", () => {
  it("홈에서 실패한 답은 이정표·검진용 한 장에서도 보이고, 다시 답하면 사라진다", async () => {
    stubFetch(todayOrList);
    app("/");
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    await userEvent.click(screen.getByRole("link", { name: "이정표 모두 보기" }));
    await screen.findByText("합성 이정표 A");
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({}, 500));
    expect(await screen.findByText(UNSAVED, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "그 항목 보기" })).toHaveAttribute(
      "href",
      "/milestones#A",
    );
    await userEvent.click(screen.getByRole("link", { name: "검진 때 가져갈 한 장" }));
    // 화면 알림과 인쇄용 한 줄
    expect(screen.getAllByText(UNSAVED, { exact: false })).toHaveLength(2);
    await userEvent.click(screen.getByRole("link", { name: "그 항목 보기" }));
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(screen.queryByText(UNSAVED, { exact: false })).toBeNull();
  });

  it("저장 중이면 그렇게 알리고, 검진용 한 장은 그 답의 묶음에 넣는다", async () => {
    app("/milestones");
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(within(card("A")).getByText("저장하고 있어요")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "검진 때 가져갈 한 장" }));
    expect(group("집에서 봤어요")).toHaveTextContent("합성 이정표 A");
    expect(group("아직 답하지 않았어요")).not.toHaveTextContent("합성 이정표 A");
    expect(screen.getByText("저장하고 있어요")).toBeInTheDocument();
    expect(group("잘 모르겠어요")).toHaveTextContent("이렇게 답한 것이 없어요");
  });

  it("해석할 수 없는 # 조각은 없는 것으로 다룬다", async () => {
    app("/milestones#%");
    expect(await screen.findByText("합성 이정표 A")).toBeInTheDocument();
  });

  it("장식 글꼴에 없는 글자가 든 제목은 본문 글꼴로 쓴다", async () => {
    const subset = readFileSync(join(process.cwd(), "tools/fonts/display-chars.txt"), "utf8");
    const covered = (s: string) => (s.match(/[가-힣]/g) ?? []).every((c) => subset.includes(c));
    stubFetch(() => json({ ...data, items: [item("A", { domain: "갈쇄" })] }));
    for (const path of ["/milestones", "/milestones/summary"]) {
      const view = app(path);
      await screen.findByText("합성 이정표 A");
      const plain = screen
        .getAllByRole("heading")
        .filter((h) => !h.classList.contains("ms-bodyfont") && !covered(h.textContent));
      expect(plain.map((h) => h.textContent)).toEqual([]);
      view.unmount();
    }
  });

  it("마음을 취소해도 저장하지 않은 메모 글은 남는다", async () => {
    const day = noteDaySchema.parse({
      date: "2020-03-02",
      class: "합성반",
      ageMonths: 1,
      items: [],
      prev: null,
      next: null,
      reactions: [{ recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" }],
    });
    mount(<NoteFamily day={day} />);
    const memo = screen.getByRole("textbox", { name: "짧은 메모" });
    await userEvent.type(memo, "합성 메모");
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(new Response(null, { status: 204 }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "메모 남기기" })).toBeEnabled();
    });
    expect(memo).toHaveValue("합성 메모");
  });
});

describe("다른 가족의 답", () => {
  it("화면을 다시 보면(포커스) 새로 읽는다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    const check = { answer: "seen", recorder: "아빠", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check }), item("B")] }));
    expect(radio("A", "집에서 봤어요")).not.toBeChecked();
    window.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() => {
      expect(radio("A", "집에서 봤어요")).toBeChecked();
    });
    expect(within(card("A")).getByTestId("ms-who")).toHaveTextContent("아빠");
  });
});

describe("화면을 떠난 뒤의 저장", () => {
  const day = noteDaySchema.parse({
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  });
  const on = (client: ReturnType<typeof createQueryClient>, el: React.ReactElement) =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{el}</MemoryRouter>
      </QueryClientProvider>,
    );
  const sent = async (n: number) => {
    await waitFor(() => {
      expect(writes).toHaveLength(n);
    });
  };
  const heart = () => screen.getByRole("button", { name: "마음 남기기" });
  const memo = () => screen.getByRole("textbox", { name: "짧은 메모" });
  const cut = () => Promise.reject(new TypeError("cut")) as unknown as Response;

  it("401 로 지운 뒤 다시 답하면, 늦게 끝난 옛 저장이 새 저장의 표시를 지우지 않는다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    first.unmount();
    handleUnauthorized(qc);
    on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "아직 못 봤어요"));
    writes[0]?.respond(saved("seen"));
    await sent(2);
    expect(within(card("A")).getByText("저장하고 있어요")).toBeInTheDocument();
    expect(radio("A", "아직 못 봤어요")).toBeChecked();
  });

  it("저장 중 401 이면 다시 들어온 뒤 저장 못한 답을 알린다(이정표 답·반응)", async () => {
    for (const el of [<MilestonesPage key="m" />, <NoteFamily key="n" day={day} />]) {
      writes = [];
      const qc = createQueryClient();
      const first = on(qc, el);
      if (el.key === "m") {
        await screen.findByText("합성 이정표 A");
        await userEvent.click(radio("A", "집에서 봤어요"));
      } else await userEvent.click(heart());
      await sent(1);
      writes[0]?.respond(json({ error: "unauthorized", message: "x" }, 401));
      await new Promise((r) => setTimeout(r, 30));
      first.unmount();
      const again = on(qc, <TodayCards />);
      expect(await screen.findByText(UNSAVED, { exact: false })).toBeInTheDocument();
      again.unmount();
    }
  });

  it("응답만 끊긴 저장은 서버 값이 같으면 실패 표시를 거둔다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    const check = { answer: "seen", recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check }), item("B")] }));
    writes[0]?.respond(cut());
    expect(await within(card("A")).findByTestId("ms-who")).toHaveTextContent("엄마");
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(radio("A", "집에서 봤어요")).toBeChecked();
  });

  it.each([
    ["빠진 번호", [item("B")]],
    ["밤 적재로 잠깐 빈 목록", []],
  ])("%s(404)로 답이 저장되지 않으면 알린다", async (_, items) => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    stubFetch(() => json({ ...data, items }));
    writes[0]?.respond(json({ error: "not_found", message: "x" }, 404));
    await waitFor(() => {
      expect(screen.queryByText("합성 이정표 A")).toBeNull();
    });
    expect(await screen.findByText(UNSAVED, { exact: false })).toBeInTheDocument();
    // 갈 항목이 없으니 링크도 없다
    expect(screen.queryByRole("link", { name: "그 항목 보기" })).toBeNull();
  });

  it("반응 저장이 화면을 떠난 뒤 실패하면 알리고, 돌아오면 쓴 메모가 있다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <NoteFamily day={day} />);
    await userEvent.type(memo(), "합성 메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(1);
    first.unmount();
    writes[0]?.respond(json({}, 500));
    const home = on(qc, <TodayCards />);
    expect(await screen.findByText(UNSAVED, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "그 날 보기" })).toHaveAttribute(
      "href",
      "/notes/2020-03-02",
    );
    home.unmount();
    on(qc, <NoteFamily day={day} />);
    expect(memo()).toHaveValue("합성 메모");
    expect(screen.getByRole("alert")).toHaveTextContent("저장하지 못했어요.");
  });

  it("못 저장한 메모는 화면을 다시 열어 하트를 취소해도 칸에 남는다", async () => {
    const qc = createQueryClient();
    const mine = { recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" };
    const hearted = <NoteFamily day={{ ...day, reactions: [mine] }} />;
    const first = on(qc, hearted);
    await userEvent.type(memo(), "합성 메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    first.unmount();
    on(qc, hearted);
    await userEvent.click(heart());
    await sent(2);
    expect(memo()).toHaveValue("합성 메모");
  });

  it("응답만 끊긴 반응 저장도 서버 값이 같으면 실패로 알리지 않는다", async () => {
    mount(<NoteFamily day={day} />);
    await userEvent.click(heart());
    await sent(1);
    expect(heart()).toHaveAttribute("aria-pressed", "true");
    const mine = { recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...day, reactions: [mine] }));
    writes[0]?.respond(cut());
    await waitFor(() => {
      expect(heart()).toHaveAttribute("aria-pressed", "false");
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("저장 중에 다른 사람이 누른 하트도 보낸다", async () => {
    mount(<NoteFamily day={day} />);
    await userEvent.click(heart());
    await userEvent.click(screen.getByRole("radio", { name: "할머니" }));
    await userEvent.click(heart());
    await sent(2);
    expect(writes.map((w) => w.body.recorder)).toEqual(["엄마", "할머니"]);
  });

  it("홈 답 단추는 기록자가 없어도 눌리고, 누르면 기록자 고르기로 간다", async () => {
    localStorage.removeItem("yj.recorder");
    stubFetch(todayOrList);
    mount(<TodayCards />);
    const button = await screen.findByRole("button", { name: "집에서 봤어요" });
    expect(button).toBeEnabled();
    await userEvent.click(button);
    expect(screen.getByRole("radio", { name: "엄마" })).toHaveFocus();
    expect(writes).toHaveLength(0);
  });

  const gone = async () => {
    await waitFor(() => {
      expect(screen.queryByText(UNSAVED, { exact: false })).toBeNull();
    });
  };
  /** 이정표 A 의 답 저장을 500 으로 실패시키고 화면을 닫는다. */
  const failA = async (qc: ReturnType<typeof createQueryClient>) => {
    const view = on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    const n = writes.length;
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(n + 1);
    writes.at(-1)?.respond(json({}, 500));
    await within(card("A")).findByRole("alert");
    later1s();
    view.unmount();
  };

  it("저장 실패 알림은 닫을 수 있다", async () => {
    const qc = createQueryClient();
    await failA(qc);
    on(qc, <TodayCards />);
    const close = await screen.findByRole("button", { name: "닫기" });
    expect(close).toHaveAttribute("data-fb", "common.milestones.dismiss");
    await userEvent.click(close);
    await gone();
  });

  it("다른 화면에서 반응 실패 알림을 닫아도 쓰던 메모는 남는다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <NoteFamily day={day} />);
    await userEvent.type(memo(), "합성 메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    first.unmount();
    const home = on(qc, <TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "닫기" }));
    await gone();
    home.unmount();
    on(qc, <NoteFamily day={day} />);
    expect(memo()).toHaveValue("합성 메모");
  });

  it("마지막 알림을 닫으면 초점이 화면 제목으로 간다", async () => {
    const qc = createQueryClient();
    await failA(qc);
    on(qc, <SummaryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "닫기" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("그 날 화면에서 다른 사람의 실패 알림에는 이름만 있고 링크가 없다", async () => {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/notes/2020-03-02"]}>
          <NoteFamily day={day} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(heart());
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    await userEvent.click(screen.getByRole("radio", { name: "할머니" }));
    expect(await screen.findByText(UNSAVED, { exact: false })).toHaveTextContent("(엄마)");
    expect(screen.queryByRole("link", { name: "그 날 보기" })).toBeNull();
  });

  it("실패 글에 저장하지 못한 답이 무엇인지 나온다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent(
      "「아직 못 봤어요」 저장하지 못했어요.",
    );
    later1s();
  });

  it("답이 오지 않는 저장은 끊고 실패로 알린다", async () => {
    const stop = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(stop.signal);
    vi.stubGlobal(
      "fetch",
      vi.fn((_: string, init: RequestInit = {}) =>
        init.method === "PUT"
          ? new Promise((__, reject) => {
              init.signal?.addEventListener("abort", () => {
                reject(new Error("끊김"));
              });
            })
          : Promise.resolve(json(data)),
      ),
    );
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(await screen.findByText("저장하고 있어요")).toBeInTheDocument();
    stop.abort();
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent("연결을 확인해 주세요");
    later1s();
    timeout.mockRestore();
  });

  it("없어진 번호에 답하면 홈 카드를 다시 읽는다", async () => {
    const today = { milestone: item("A"), answeredToday: false, onThisDay: null };
    let now: object = today;
    stubFetch((url) => json(url.includes("/home/today") ? now : { ...data, items: [item("B")] }));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    await sent(1);
    now = { ...today, milestone: item("B") };
    writes[0]?.respond(json({ error: "not_found", message: "x" }, 404));
    expect(await screen.findByText("합성 이정표 B")).toBeInTheDocument();
  });

  it("적재 중 빈 목록을 읽어도 못 저장한 답 알림은 남는다", async () => {
    const qc = createQueryClient();
    await failA(qc);
    stubFetch(() => json({ ...data, items: [] }));
    on(qc, <MilestonesPage />);
    await screen.findByText("아직 올라온 이정표가 없어요.");
    expect(screen.getByText(UNSAVED, { exact: false })).toBeInTheDocument();
  });

  it("저장 중에 인쇄하면 종이에도 저장 중이라고 나온다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    first.unmount();
    on(qc, <SummaryPage />);
    expect(await screen.findByText("저장하고 있어요")).not.toHaveClass("no-print");
  });

  it.each([
    [
      "서버 값이 보내려던 값과 같으면",
      [
        item("A", {
          check: { answer: "seen", recorder: "아빠", updatedAt: "2020-03-02T00:00:00.000Z" },
        }),
      ],
    ],
  ])("다시 읽은 %s 실패 표시를 거둔다", async (_, items) => {
    const qc = createQueryClient();
    await failA(qc);
    stubFetch(() => json({ ...data, items }));
    on(qc, <MilestonesPage />);
    await gone();
  });

  it("다시 읽은 반응이 보내려던 것과 같으면 실패 표시를 거둔다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <NoteFamily day={day} />);
    await userEvent.click(heart());
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    first.unmount();
    const mine = { recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" };
    on(qc, <NoteFamily day={{ ...day, reactions: [{ ...mine, recorder: "엄마" }] }} />);
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("조회의 401 에도 못 저장한 표시는 남고, 로그아웃에서는 지워진다", async () => {
    const qc = createQueryClient();
    await failA(qc);
    handleUnauthorized(qc);
    const home = on(qc, <TodayCards />);
    expect(await screen.findByText(UNSAVED, { exact: false })).toBeInTheDocument();
    home.unmount();
    handleLogout(qc);
    on(qc, <TodayCards />);
    await new Promise((r) => setTimeout(r, 30));
    await gone();
  });

  it("저장 중에 로그아웃하면 늦은 실패가 표시를 되살리지 않는다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    first.unmount();
    handleLogout(qc);
    writes[0]?.respond(json({ error: "unauthorized", message: "x" }, 401));
    await new Promise((r) => setTimeout(r, 30));
    on(qc, <TodayCards />);
    await new Promise((r) => setTimeout(r, 30));
    await gone();
  });

  it("검진용 한 장은 그 월령에 못 저장한 답이 있으면 종이에도 알린다", async () => {
    const qc = createQueryClient();
    await failA(qc);
    const { container } = on(qc, <SummaryPage />);
    await screen.findByText("합성 이정표 B");
    expect(container.querySelector(".ms-summary .ms-print-only")).toHaveTextContent(UNSAVED);
    // 닫아도 종이에는 나오므로 인쇄 전에 보이게 한다.
    await userEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(container.querySelector(".ms-summary p.meta")).toHaveTextContent(UNSAVED);
  });

  it("검진용 한 장의 「만든 날」은 지금이 아니라 목록을 읽은 날이다", async () => {
    const qc = createQueryClient();
    qc.setQueryData(milestonesKey, data, { updatedAt: Date.parse("2020-03-04T03:00:00.000Z") });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    on(qc, <SummaryPage />);
    expect(await screen.findByText(/만든 날/)).toHaveTextContent("2020년 3월 4일");
  });

  it("답 지우기가 실패하면 지우기였다고 알린다", async () => {
    const check = { answer: "seen", recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(screen.getByRole("button", { name: "답 지우기" }));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent(
      "「답 지우기」 저장하지 못했어요.",
    );
    later1s();
  });

  it("응답만 끊긴 메모는 서버처럼 다듬어 비교한다", async () => {
    mount(<NoteFamily day={day} />);
    await userEvent.click(memo());
    await userEvent.paste("합성\t메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(1);
    const mine = { recorder: "엄마", note: "합성 메모", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...day, reactions: [mine] }));
    writes[0]?.respond(cut());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("올해가 아닌 후보·답한 날짜에는 연도를 보인다", async () => {
    const check = { answer: "seen", recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check, candidates: ["2020-03-03"] })] }));
    mount(<MilestonesPage />);
    expect(await screen.findByTestId("ms-who")).toHaveTextContent("2020년 3월 2일");
    expect(screen.getByRole("link", { name: /알림장 후보/ })).toHaveTextContent("2020년 3월 3일");
  });

  it("반응을 저장하는 동안 저장하고 있다고 알리고, 두 번째 누름은 보내지 않는다", async () => {
    mount(<NoteFamily day={day} />);
    await userEvent.click(heart());
    expect(screen.getByRole("status")).toHaveTextContent("저장하고 있어요");
    await userEvent.click(heart());
    await sent(1);
    writes[0]?.respond(
      json({ recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" }),
    );
    await waitFor(() => {
      expect(screen.queryByText("저장하고 있어요")).toBeNull();
    });
    expect(writes).toHaveLength(1);
  });

  it("반응 실패 알림에는 기록자 이름이 있다", async () => {
    const qc = createQueryClient();
    const first = on(qc, <NoteFamily day={day} />);
    await userEvent.click(screen.getByRole("radio", { name: "할머니" }));
    await userEvent.click(heart());
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    first.unmount();
    on(qc, <TodayCards />);
    expect(await screen.findByText(UNSAVED, { exact: false })).toHaveTextContent("(할머니)");
  });
});

describe("메모 글자 수와 닫히는 화면의 저장", () => {
  const day = noteDaySchema.parse({
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  });
  const memo = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "짧은 메모" });
  const sent = async (n: number) => {
    await waitFor(() => {
      expect(writes).toHaveLength(n);
    });
  };
  const inits = () =>
    vi.mocked(fetch).mock.calls.flatMap(([, i]) => (i?.method === "GET" ? [] : [i]));

  it("메모는 서버처럼 코드 포인트로 200자까지 받고, 넘친 만큼은 넣은 자리에서 자른다", async () => {
    mount(<NoteFamily day={day} />);
    await userEvent.click(memo());
    await userEvent.paste("😀".repeat(150));
    expect(memo().value).toBe("😀".repeat(150));
    await userEvent.paste("😀".repeat(60));
    expect(memo().value).toBe("😀".repeat(200));
    fireEvent.change(memo(), { target: { value: "가".repeat(199) + "끝" } });
    memo().setSelectionRange(1, 1);
    await userEvent.paste("😀");
    expect(memo().value).toBe("가".repeat(199) + "끝");
    expect(memo().selectionStart).toBe(1);
  });

  it("메모가 200자에 닿으면 칸 옆에 한 줄로 알린다", () => {
    mount(<NoteFamily day={day} />);
    fireEvent.change(memo(), { target: { value: "가".repeat(199) } });
    expect(screen.queryByText("200자까지만 적혀요.")).toBeNull();
    fireEvent.change(memo(), { target: { value: "가".repeat(230) } });
    expect(screen.getByText("200자까지만 적혀요.")).toBeInTheDocument();
  });

  it("조합 중에는 메모를 자르지 않고 조합이 끝나면 자른다", () => {
    mount(<NoteFamily day={day} />);
    const full = "가".repeat(200);
    fireEvent.compositionStart(memo());
    fireEvent.input(memo(), { target: { value: `${full}ㅎ` }, isComposing: true });
    expect(memo().value).toBe(`${full}ㅎ`);
    fireEvent.compositionEnd(memo());
    expect(memo().value).toBe(full);
  });

  it("이정표 답과 반응의 저장·취소는 화면이 닫혀도 가도록 보낸다", async () => {
    const view = mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    view.unmount();
    const mine = { recorder: "엄마", note: null, updatedAt: "2020-03-02T00:00:00.000Z" } as const;
    mount(<NoteFamily day={{ ...day, reactions: [mine] }} />);
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await sent(2);
    const next = mount(<NoteFamily day={{ ...day, date: "2020-03-03" }} />);
    await userEvent.click(within(next.container).getByRole("button", { name: "마음 남기기" }));
    await sent(3);
    expect(inits().map((i) => [i?.method, i?.keepalive])).toEqual([
      ["PUT", true],
      ["DELETE", true],
      ["PUT", true],
    ]);
  });

  const on = (client: ReturnType<typeof createQueryClient>, el: React.ReactElement) =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{el}</MemoryRouter>
      </QueryClientProvider>,
    );

  it("누를 때마다 같은 기기 표시와 늘 커지는 누른 때를 보낸다(시계가 멈춰도)", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_900_000_000_000);
    on(createQueryClient(), <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    const [a, b] = writes.map((w) => w.body);
    expect(a?.device).toMatch(/^[A-Za-z0-9-]{8,40}$/);
    expect(b?.device).toBe(a?.device);
    expect(b?.pressedAt).toBeGreaterThan(a?.pressedAt ?? Infinity);
  });

  it("저장소를 못 써도 기기 표시와 누른 때를 보낸다", async () => {
    const stored = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("막힘");
    });
    mount(<NoteFamily day={{ ...day, reactions: [] }} />);
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await sent(1);
    expect(writes[0]?.body.device).toMatch(/^[A-Za-z0-9-]{8,40}$/);
    expect(writes[0]?.body.pressedAt).toBeGreaterThan(0);
    stored.mockRestore();
  });

  it("반응 취소는 기기 표시·누른 때·본 때를 주소에 싣고 메모 글은 싣지 않는다", async () => {
    const mine = { recorder: "엄마", note: "합성 메모", updatedAt: "2020-03-02T00:00:00.000Z" };
    mount(<NoteFamily day={{ ...day, reactions: [mine] }} />);
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await sent(1);
    const url = writes[0]?.url ?? "";
    const q = new URL(url, "http://x").searchParams;
    expect(q.get("device")).toMatch(/^[A-Za-z0-9-]{8,40}$/);
    expect(Number(q.get("pressedAt"))).toBeGreaterThan(0);
    expect(q.get("seen")).toBe(mine.updatedAt);
    expect(decodeURIComponent(url)).not.toContain("합성 메모");
  });

  it.each([
    ["로그아웃", handleLogout],
    ["401", handleUnauthorized],
  ])("%s 뒤에 도착한 앞 응답들은 표시를 만들지 않는다", async (_, leave) => {
    const qc = createQueryClient();
    const view = on(qc, <MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    view.unmount();
    leave(qc);
    writes[0]?.respond(json({ error: "unauthorized", message: "x" }, 401));
    writes[1]?.respond(saved("not_yet"));
    await new Promise((r) => setTimeout(r, 30));
    on(qc, <TodayCards />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(/저장하지 못한|저장하고 있어요/)).toBeNull();
    expect(writes).toHaveLength(2);
  });
});

describe("저장 응답이 깨진 때", () => {
  it("이유 한 줄을 준다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(new Response("{", { status: 200 }));
    expect(await within(card("A")).findByRole("alert")).toHaveTextContent(
      "저장하지 못했어요. 연결을 확인해 주세요",
    );
    later1s();
  });
});

describe("먼저 열어 둔 알림장 상세", () => {
  const at = "2020-03-02T00:00:00.000Z";
  const day = {
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
    reactions: [] as object[],
  };
  const elsewhere = {
    ...day,
    reactions: [{ recorder: "엄마", note: "다른 기기 메모", updatedAt: at }],
  };
  const open = () =>
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/notes/2020-03-02"]}>
          <Routes>
            <Route path="/notes/:date" element={<NoteDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  const memo = () => screen.findByRole("textbox", { name: "짧은 메모" });
  const look = () => window.dispatchEvent(new Event("visibilitychange"));
  beforeEach(() => {
    window.scrollTo = vi.fn();
    stubFetch(() => json(day));
  });

  it("메모 칸을 건드리지 않은 하트는 note 를 보내지 않는다(실패 뒤 다시 눌러도)", async () => {
    open();
    await memo();
    const heart = screen.getByRole("button", { name: "마음 남기기" });
    await userEvent.click(heart);
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    await userEvent.click(heart);
    await waitFor(() => {
      expect(writes).toHaveLength(2);
    });
    for (const w of writes) expect(w.body).not.toHaveProperty("note");
  });

  it("저장하는 동안 메모를 지운 것은 저장 뒤에도 남는다", async () => {
    stubFetch(() => json(elsewhere));
    open();
    const box = await memo();
    await userEvent.click(screen.getByRole("radio", { name: "할머니" }));
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await userEvent.type(box, "가");
    await userEvent.clear(box);
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({ recorder: "할머니", note: "서버 메모", updatedAt: at }));
    await waitFor(() => {
      expect(screen.queryByText("저장하고 있어요")).toBeNull();
    });
    expect(box).toHaveValue("");
  });

  it("썼다 지운 빈 칸의 하트는 note 를 보내지 않고, 저장 뒤 서버의 메모를 보인다", async () => {
    open();
    const box = await memo();
    await userEvent.type(box, "가");
    await userEvent.clear(box);
    await userEvent.click(screen.getByRole("button", { name: "마음 남기기" }));
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    expect(writes[0]?.body).not.toHaveProperty("note");
    stubFetch(() => json(elsewhere));
    writes[0]?.respond(json(elsewhere.reactions[0]));
    await waitFor(() => {
      expect(box).toHaveValue("다른 기기 메모");
    });
  });

  it("다시 보면 다른 기기의 메모를 새로 읽는다", async () => {
    open();
    const box = await memo();
    stubFetch(() => json(elsewhere));
    look();
    await waitFor(() => {
      expect(box).toHaveValue("다른 기기 메모");
    });
  });

  it("다시 읽기가 실패해도 보던 화면과 쓰던 메모가 남는다", async () => {
    open();
    const box = await memo();
    await userEvent.type(box, "쓰던 메모");
    const failed = vi.fn(() => json({}, 500));
    stubFetch(failed);
    look();
    await waitFor(() => {
      expect(failed).toHaveBeenCalled();
    });
    await new Promise((r) => setTimeout(r, 30));
    expect(box).toBeInTheDocument();
    expect(box).toHaveValue("쓰던 메모");
  });
});

describe("못 본 메모 지키기(화면)", () => {
  const at = "2020-03-02T00:00:00.000Z";
  const later = "2020-03-02T01:00:00.000Z";
  const base = noteDaySchema.parse({
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  });
  const theirs = { recorder: "엄마", note: "다른 기기 메모", updatedAt: later };
  let current = { ...base };
  const open = (
    reactions: (typeof theirs)[] | (Omit<typeof theirs, "note"> & { note: null })[],
  ) => {
    current = { ...base, reactions };
    stubFetch(() => json(current));
    const qc = createQueryClient();
    const tree = () => (
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/notes/2020-03-02"]}>
          <Routes>
            <Route path="/notes/:date" element={<NoteDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    return { qc, tree, view: render(tree()) };
  };
  const memo = () => screen.findByRole("textbox", { name: "짧은 메모" });
  const heart = () => screen.getByRole("button", { name: "마음 남기기" });
  const sent = async (n: number) => {
    await waitFor(() => {
      expect(writes).toHaveLength(n);
    });
  };
  beforeEach(() => {
    window.scrollTo = vi.fn();
  });

  it("취소가 거절되면 지금 메모를 보이고 알리며, 한 번 더 누르면 본 상태로 지운다", async () => {
    open([{ recorder: "엄마", note: null, updatedAt: at }]);
    await memo();
    await userEvent.click(heart());
    await sent(1);
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    expect(await screen.findByRole("alert")).toHaveTextContent("지우지 않았어요");
    later1s();
    expect(await memo()).toHaveValue("다른 기기 메모");
    expect(heart()).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("저장하지 못한 답이 있어요", { exact: false })).toBeNull();
    await userEvent.click(heart());
    await sent(2);
    expect(new URL(writes[1]?.url ?? "", "http://x").searchParams.get("seen")).toBe(later);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("메모가 거절되면 쓰던 글은 칸에 남고, 다시 누르면 새로 본 때를 싣는다", async () => {
    open([]);
    await userEvent.type(await memo(), "내 메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(1);
    expect(writes[0]?.body).toMatchObject({ note: "내 메모", seen: "" });
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    expect(await screen.findByRole("alert")).toHaveTextContent("그대로 두었어요");
    later1s();
    expect(await memo()).toHaveValue("내 메모");
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    await sent(2);
    expect(writes[1]?.body).toMatchObject({ note: "내 메모", seen: later });
  });

  it("쓰던 메모는 화면을 다녀와도 남고, 저장소에는 두지 않으며, 로그아웃하면 지워진다", async () => {
    const { qc, tree, view } = open([]);
    await userEvent.type(await memo(), "쓰던 메모");
    view.unmount();
    const again = render(tree());
    expect(await memo()).toHaveValue("쓰던 메모");
    const stored = [localStorage, sessionStorage].flatMap((s) =>
      Array.from({ length: s.length }, (_, i) => s.getItem(s.key(i) ?? "")),
    );
    expect(JSON.stringify(stored)).not.toContain("쓰던 메모");
    again.unmount();
    handleLogout(qc);
    render(tree());
    expect(await memo()).toHaveValue("");
  });

  it.each([
    ["없어지면", [] as (typeof theirs)[]],
    ["바뀌면", [{ ...theirs, note: "그 뒤 메모", updatedAt: "2020-03-02T02:00:00.000Z" }]],
  ])("거절 알림은 알렸던 메모가 %s 거둔다", async (_, next) => {
    open([{ recorder: "엄마", note: null, updatedAt: at }]);
    await memo();
    await userEvent.click(heart());
    await sent(1);
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    expect(await screen.findByRole("alert")).toHaveTextContent("지우지 않았어요");
    later1s();
    current = { ...base, reactions: next };
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("저장된 글로 되돌린 칸은 쓰던 메모로 잡아 두지 않는다", async () => {
    open([]);
    const box = await memo();
    await userEvent.type(box, "가");
    await userEvent.clear(box);
    current = { ...base, reactions: [theirs] };
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(box).toHaveValue("다른 기기 메모");
    });
  });

  it("창 포커스만 돌아와도 다시 읽는다", async () => {
    open([]);
    const box = await memo();
    current = { ...base, reactions: [theirs] };
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(box).toHaveValue("다른 기기 메모");
    });
  });

  it("200자에서 자를 때 이모지 묶음을 쪼개지 않는다", async () => {
    open([]);
    const box = await memo();
    fireEvent.change(box, { target: { value: `${"가".repeat(198)}👨‍👩‍👧` } });
    expect(box).toHaveValue("가".repeat(198));
  });
});

describe("사용 흐름", () => {
  const today = { milestone: item("A"), answeredToday: false, onThisDay: null };

  it("기록자가 정해져 있으면 답하기 전에 보이고, 「바꾸기」로 칩을 열어 바꾼다", async () => {
    for (const [el, ready] of [
      [<MilestonesPage key="m" />, "합성 이정표 A"],
      [<TodayCards key="t" />, "합성 이정표 A"],
    ] as const) {
      localStorage.setItem("yj.recorder", "엄마");
      stubFetch(todayOrList);
      const view = mount(el);
      await screen.findByText(ready);
      expect(screen.getByText("답하는 사람: 엄마")).toBeInTheDocument();
      expect(screen.queryByRole("radiogroup", { name: "기록한 사람" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "바꾸기" }));
      expect(screen.getByRole("radio", { name: "엄마" })).toHaveFocus();
      await userEvent.click(screen.getByRole("radio", { name: "아빠" }));
      expect(screen.getByText("답하는 사람: 아빠")).toBeInTheDocument();
      view.unmount();
    }
  });

  it("홈에서 답하면 무엇을 골랐는지와 「답 고치기」를 보이고 초점이 거기로 간다", async () => {
    stubFetch(todayOrList);
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    const text = screen.getByText("합성 이정표 A");
    expect(text.parentElement).toHaveFocus();
    stubFetch(() => json({ ...today, milestone: null, answeredToday: true }));
    writes[0]?.respond(saved("seen"));
    expect(await screen.findByText("「집에서 봤어요」로 적었어요")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "답 고치기" })).toHaveAttribute(
      "href",
      "/milestones#A",
    );
  });

  it.each([
    ["새 항목", "B"],
    ["같은 번호가 다시 나온 것", "A"],
  ])("홈을 켜 둔 채 다음 날이 되면 %s의 답 단추를 보인다", async (_, next) => {
    let now: object = today;
    stubFetch(() => json(now));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "잘 모르겠어요" }));
    now = { ...today, milestone: null, answeredToday: true };
    writes[0]?.respond(saved("unsure"));
    await waitFor(() => {
      expect(screen.queryByText("저장하고 있어요")).toBeNull();
    });
    expect(screen.getByText("「잘 모르겠어요」로 적었어요")).toBeInTheDocument();
    now = { ...today, milestone: item(next) };
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByRole("button", { name: "집에서 봤어요" })).toBeInTheDocument();
    expect(screen.getByText(`합성 이정표 ${next}`)).toBeInTheDocument();
    expect(screen.queryByText(/로 적었어요/)).toBeNull();
    expect(screen.queryByRole("link", { name: "답 고치기" })).toBeNull();
    expect(screen.getByRole("region", { name: "오늘 하나만" }).style.minHeight).toBe("");
  });

  it("다음 날 다른 가족이 먼저 답했으면 어제 내 답을 보이지 않는다", async () => {
    let now: object = today;
    stubFetch(() => json(now));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    now = { ...today, milestone: null, answeredToday: true };
    writes[0]?.respond(saved("seen"));
    await waitFor(() => {
      expect(screen.queryByText("저장하고 있어요")).toBeNull();
    });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 86_400_000);
    window.dispatchEvent(new Event("focus"));
    expect(await screen.findByText("오늘은 답했어요")).toBeInTheDocument();
    expect(screen.queryByText(/로 적었어요/)).toBeNull();
  });

  it("홈에서 누른 직후, 저장 중 표시가 오기 전에도 답 단추가 다시 보이지 않는다", async () => {
    stubFetch(todayOrList);
    const { container } = mount(<TodayCards />);
    const button = await screen.findByRole("button", { name: "집에서 봤어요" });
    // 조회 캐시의 알림(setTimeout 0)을 붙잡아 누른 직후의 화면을 본다.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    fireEvent.click(button);
    const buttons = container.querySelector('[data-fb="home.today.answer"]');
    const height = screen.getByRole("region", { name: "오늘 하나만" }).style.minHeight;
    vi.useRealTimers();
    expect(buttons).toBeNull();
    expect(height).toBe("0px");
    stubFetch(() => json({ ...today, milestone: null, answeredToday: true }));
    writes[0]?.respond(saved("seen"));
    expect(await screen.findByText("「집에서 봤어요」로 적었어요")).toBeInTheDocument();
  });

  it("기록자가 없을 때 화살표로 답하면 초점이 기록자 칩에 남는다", async () => {
    localStorage.removeItem("yj.recorder");
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    radio("A", "집에서 봤어요").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "엄마" })).toHaveFocus();
    expect(writes).toHaveLength(0);
  });

  it("「물어보기」는 이정표 글과 고른 답이 든 초안을 넘긴다(보내지는 않는다)", async () => {
    const check = { answer: "not_yet", recorder: "엄마", updatedAt: "2020-03-02T00:00:00.000Z" };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    function Draft() {
      return <p>{(useLocation().state as { draft: string }).draft}</p>;
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/milestones"]}>
          <Routes>
            <Route path="/milestones" element={<MilestonesPage />} />
            <Route path="/ask" element={<Draft />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.click(await screen.findByRole("link", { name: "물어보기" }));
    expect(
      screen.getByText(
        "「합성 이정표 A」 항목은 아직 못 봤어요. 집에서 어떻게 함께 해 보면 좋을까요?",
      ),
    ).toBeInTheDocument();
    expect(writes).toHaveLength(0);
  });

  it("후보 칩이 있을 때만 설명을 한 번 보인다", async () => {
    const note = /알림장 후보는 낱말이 비슷한 날이에요/;
    const view = mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    expect(screen.queryByText(note)).toBeNull();
    view.unmount();
    const candidates = ["2020-03-03"];
    stubFetch(() =>
      json({ ...data, items: [item("A", { candidates }), item("B", { candidates })] }),
    );
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    expect(screen.getAllByText(note)).toHaveLength(1);
  });

  it("「답 고치기」의 # 번호가 다른 나이 목록이면 그 나이로 연다", async () => {
    stubFetch(() => json({ ...data, items: [item("A"), item("C", { ageMonth: 36 })] }));
    render(
      <QueryClientProvider client={createQueryClient()}>
        <MemoryRouter initialEntries={["/milestones#C"]}>
          <MilestonesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("article", { name: "합성 이정표 C" })).toHaveFocus();
    expect(screen.getByRole("radio", { name: "36개월" })).toBeChecked();
  });

  it("켜 둔 채 날이 바뀌어도 인쇄하는 날을 찍는다", () => {
    const qc = createQueryClient();
    qc.setQueryData(milestonesKey, data, { updatedAt: Date.parse("2020-03-04T03:00:00.000Z") });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SummaryPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2020-03-05T03:00:00.000Z"));
    fireEvent(window, new Event("beforeprint"));
    expect(screen.getByText(/만든 날/)).toHaveTextContent("2020년 3월 5일");
  });
});

describe("심사 지적", () => {
  const at = "2020-03-02T00:00:00.000Z";
  const later = "2020-03-02T01:00:00.000Z";
  const base = noteDaySchema.parse({
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  });
  const theirs = { recorder: "엄마" as const, note: "다른 기기 메모", updatedAt: later };
  const today = { milestone: item("A"), answeredToday: false, onThisDay: null };
  let current: typeof base = base;
  const memo = () => screen.findByRole("textbox", { name: "짧은 메모" });
  const heart = () => screen.getByRole("button", { name: "마음 남기기" });
  const keep = () => screen.getByRole("button", { name: "메모 남기기" });
  const sent = async (n: number) => {
    await waitFor(() => {
      expect(writes).toHaveLength(n);
    });
  };
  function Go({ to }: { to: string }) {
    const navigate = useNavigate();
    return (
      <button
        type="button"
        onClick={() => {
          void navigate(to);
        }}
      >
        이동
      </button>
    );
  }
  const app = (start: string, go = "/") => {
    const qc = createQueryClient();
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[start]}>
          <Go to={go} />
          <Routes>
            <Route path="/" element={<TodayCards />} />
            <Route path="/notes/:date" element={<NoteDetailPage />} />
            <Route path="/milestones" element={<MilestonesPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return { qc, view };
  };
  const openNote = (reactions: object[] = []) => {
    current = { ...base, reactions: reactions as typeof base.reactions };
    stubFetch((url) => json(url.includes("/home/today") ? today : current));
    return app("/notes/2020-03-02");
  };
  const refocus = () => window.dispatchEvent(new Event("focus"));
  beforeEach(() => {
    window.scrollTo = vi.fn();
    current = base;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(["메모 남기기", "마음 남기기", "취소"])(
    "%s가 거절된 뒤의 두 번째 누름은 하트도 「메모 남기기」도 뜻대로 간다",
    async (first) => {
      for (const second of ["마음 남기기", "메모 남기기"]) {
        writes = [];
        const cancel = first === "취소";
        const { view } = openNote(cancel ? [{ ...theirs, note: null, updatedAt: at }] : []);
        const box = await memo();
        if (!cancel) await userEvent.type(box, "내 메모");
        await userEvent.click(screen.getByRole("button", { name: cancel ? "마음 남기기" : first }));
        await sent(1);
        current = { ...base, reactions: [theirs] };
        writes[0]?.respond(json(theirs));
        await screen.findByRole("alert");
        later1s();
        // 취소하다 거절된 뒤의 「메모 남기기」는 새 글을 써야 켜진다.
        if (cancel && second === "메모 남기기") await userEvent.type(box, " 덧붙임");
        await userEvent.click(screen.getByRole("button", { name: second }));
        await sent(2);
        if (cancel && second === "마음 남기기") {
          const q = new URL(writes[1]?.url ?? "", "http://x").searchParams;
          expect(q.get("seen")).toBe(later);
        } else {
          expect(writes[1]?.body).toMatchObject({
            note: cancel ? "다른 기기 메모 덧붙임" : "내 메모",
            seen: later,
          });
        }
        view.unmount();
      }
    },
    15_000,
  );

  it("남기기가 거절된 뒤 칸을 비우고 하트를 눌러도 저장된 메모를 지우지 않는다", async () => {
    openNote();
    const box = await memo();
    await userEvent.type(box, "내 메모");
    await userEvent.click(keep());
    await sent(1);
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    await screen.findByRole("alert");
    later1s();
    await userEvent.clear(box);
    await userEvent.click(heart());
    await sent(2);
    expect(writes[1]?.body.recorder).toBe("엄마");
    expect(writes[1]?.body).not.toHaveProperty("note");
  });

  it("거절 알림은 「다른 기기」라고 단정하지 않는다", async () => {
    openNote([{ ...theirs, note: null, updatedAt: at }]);
    await memo();
    await userEvent.click(heart());
    await sent(1);
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "이 화면에 없던 메모가 있어 지우지 않았어요. 지우려면 한 번 더 눌러 주세요.",
    );
    later1s();
  });

  it("쓰던 글이 저장된 메모와 다르면 바뀐다고(비었으면 지워진다고) 알린다", async () => {
    openNote();
    const box = await memo();
    await userEvent.type(box, "내 메모");
    expect(screen.queryByText(/남기면 저장된 메모가/)).toBeNull();
    current = { ...base, reactions: [theirs] };
    refocus();
    expect(await screen.findByText("남기면 저장된 메모가 이 글로 바뀌어요.")).toBeInTheDocument();
    await userEvent.clear(box);
    expect(screen.getByText("남기면 저장된 메모가 지워져요.")).toBeInTheDocument();
  });

  it("쓰던 메모를 두고 홈으로 가도 React 경고가 없다", async () => {
    const errors = vi.spyOn(console, "error");
    openNote();
    await userEvent.type(await memo(), "쓰던 메모");
    await userEvent.click(screen.getByRole("button", { name: "이동" }));
    await screen.findByText("합성 이정표 A");
    expect(errors).not.toHaveBeenCalled();
  });

  it("이모지 묶음이 통째로 빠져 200자가 안 돼도 한도를 알린다", async () => {
    openNote();
    fireEvent.change(await memo(), { target: { value: `${"가".repeat(198)}👨‍👩‍👧` } });
    expect(screen.getByText("200자까지만 적혀요.")).toBeInTheDocument();
    fireEvent.change(await memo(), { target: { value: "가" } });
    expect(screen.queryByText("200자까지만 적혀요.")).toBeNull();
  });

  it("AbortSignal.timeout 이 없어도 저장이 나가고, 규칙에 안 맞는 기기 표시는 새로 만든다", async () => {
    const original = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");
    Reflect.deleteProperty(AbortSignal, "timeout");
    localStorage.setItem("yj.device", "x y");
    try {
      openNote();
      await memo();
      await userEvent.click(heart());
      await sent(1);
      expect(writes[0]?.body.device).toMatch(/^[A-Za-z0-9-]{8,40}$/);
      expect(localStorage.getItem("yj.device")).toBe(writes[0]?.body.device);
      expect(Number(localStorage.getItem("yj.pressed-at"))).toBeGreaterThan(0);
    } finally {
      if (original) Object.defineProperty(AbortSignal, "timeout", original);
    }
  });

  const failAnswer = async () => {
    stubFetch((url) => json(url.includes("/home/today") ? today : data));
    const { qc } = app("/");
    const button = await screen.findByRole("button", { name: "집에서 봤어요" });
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(button);
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    return qc;
  };
  const answered = {
    ...data,
    items: [item("A", { check: { answer: "seen", recorder: "엄마", updatedAt: at } }), item("B")],
  };

  it("실패로 알린 저장이 늦게 들어가면 10초 뒤 알림을 거둔다", async () => {
    await failAnswer();
    stubFetch((url) =>
      json(
        url.includes("/home/today") ? { ...today, milestone: null, answeredToday: true } : answered,
      ),
    );
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(screen.getByText("「집에서 봤어요」로 적었어요")).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("로그아웃했으면 10초 뒤에 읽지 않는다", async () => {
    const qc = await failAnswer();
    handleLogout(qc);
    // 다른 조회는 세지 않고 늦은 재확인(이정표 목록 읽기)만 본다.
    const rechecks = () =>
      vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/milestones").length;
    const before = rechecks();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(rechecks()).toBe(before);
    vi.useRealTimers();
  });

  it("늦게 들어간 메모도 알림을 거두고, 같아진 초안은 다음 메모를 가리지 않는다", async () => {
    openNote();
    const box = await memo();
    await userEvent.type(box, "내 메모");
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(keep());
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    later1s();
    current = { ...base, reactions: [{ ...theirs, note: "내 메모", updatedAt: at }] };
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    current = { ...base, reactions: [theirs] };
    refocus();
    await waitFor(() => {
      expect(box).toHaveValue("다른 기기 메모");
    });
    vi.useRealTimers();
  });

  it("홈의 방금 답은 창으로 돌아오면 거두고, 저장 중이면 둔다", async () => {
    stubFetch((url) => json(url.includes("/home/today") ? today : data));
    app("/");
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    refocus();
    expect(screen.getByText("저장하고 있어요")).toBeInTheDocument();
    stubFetch(() => json({ ...today, milestone: null, answeredToday: true }));
    writes[0]?.respond(saved("seen"));
    // 「답 고치기」는 저장 중에도 보인다: 저장이 끝난 글을 기다린다.
    await screen.findByText("「집에서 봤어요」로 적었어요");
    await act(() => Promise.resolve());
    act(() => {
      screen.getByRole("link", { name: "답 고치기" }).focus();
      refocus();
    });
    // 돌아오게 한 누름이 닿을 틈을 두고 거둔다.
    expect(screen.getByRole("link", { name: "답 고치기" })).toBeInTheDocument();
    expect(await screen.findByText("오늘은 답했어요")).toHaveFocus();
    expect(screen.queryByRole("link", { name: "답 고치기" })).toBeNull();
  });

  it("「답 지우기」 뒤 1초 동안 카드 높이를 지킨다", async () => {
    stubFetch(() => json(answered));
    app("/milestones");
    const clear = await screen.findByRole("button", { name: "답 지우기" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(clear);
    expect(card("A").style.minHeight).toBe("0px");
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(card("A").style.minHeight).toBe("");
    vi.useRealTimers();
  });

  it("목록에 없는 # 번호는 맨 위에서 연다", async () => {
    stubFetch(() => json(data));
    const scroll = vi.fn();
    window.scrollTo = scroll;
    app("/", "/milestones#none");
    await userEvent.click(screen.getByRole("button", { name: "이동" }));
    await screen.findByText("합성 이정표 A");
    expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "instant" });
  });
});

describe("재판정 지적", () => {
  const at = "2020-03-02T00:00:00.000Z";
  const base = noteDaySchema.parse({
    date: "2020-03-02",
    class: "합성반",
    ageMonths: 1,
    items: [],
    prev: null,
    next: null,
  });
  const memo = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "짧은 메모" });
  const heart = () => screen.getByRole("button", { name: "마음 남기기" });
  const who = (name: string) => screen.getByRole("radio", { name });
  const sent = async (n: number) => {
    await waitFor(() => {
      expect(writes).toHaveLength(n);
    });
  };
  const settled = async () => {
    await waitFor(() => {
      expect(screen.queryByText("저장하고 있어요")).toBeNull();
    });
  };
  let current: typeof base = base;
  const open = (reactions: typeof base.reactions = []) => {
    current = { ...base, reactions };
    stubFetch(() => json(current));
    function Page() {
      const q = useQuery({
        queryKey: ["notes", "day", base.date],
        queryFn: () => Promise.resolve(current),
      });
      return q.data ? <NoteFamily day={q.data} /> : null;
    }
    const qc = createQueryClient();
    const show = () =>
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <Page />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    return { qc, show, view: show() };
  };
  const mine = { recorder: "엄마" as const, note: "내 메모", updatedAt: at };

  it.each([
    ["성공해도", () => new Response(null, { status: 204 })],
    ["응답이 끊기고 서버에는 들어갔어도", () => json({}, 500)],
  ])("취소가 로그아웃 뒤에 %s 지운 메모를 되살리지 않는다", async (_, response) => {
    const { qc, show, view } = open([mine]);
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.click(heart());
    await sent(1);
    current = base;
    view.unmount();
    handleLogout(qc);
    writes[0]?.respond(response());
    await new Promise((r) => setTimeout(r, 50));
    expect(qc.getQueriesData({ queryKey: ["note-draft"] })).toEqual([]);
    show();
    await screen.findByText("아직 남긴 사람이 없어요.");
    expect(memo()).toHaveValue("");
  });

  it("취소 응답이 다른 조회의 401 뒤에 와도 지운 메모를 되살리지 않는다", async () => {
    const { qc, show, view } = open([mine]);
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.click(heart());
    await sent(1);
    current = base;
    view.unmount();
    handleUnauthorized(qc);
    writes[0]?.respond(new Response(null, { status: 204 }));
    await new Promise((r) => setTimeout(r, 50));
    show();
    await screen.findByText("아직 남긴 사람이 없어요.");
    expect(memo()).toHaveValue("");
  });

  it.each([
    ["", false],
    ["화면을 다녀와도 ", true],
  ])("취소해 칸에 되돌려 둔 글은 %s다른 사람에게 옮기지 않는다", async (_, away) => {
    const { show, view } = open([mine]);
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.click(heart());
    await sent(1);
    current = base;
    writes[0]?.respond(new Response(null, { status: 204 }));
    await screen.findByText("아직 남긴 사람이 없어요.");
    if (away) {
      view.unmount();
      show();
      await screen.findByText("아직 남긴 사람이 없어요.");
    }
    expect(memo()).toHaveValue("내 메모");
    await userEvent.click(who("아빠"));
    expect(memo()).toHaveValue("");
    await userEvent.click(who("엄마"));
    expect(memo()).toHaveValue("내 메모");
  });

  it("하트에서 누르고 있는 키의 되풀이는 받지 않는다", async () => {
    open();
    await screen.findByRole("textbox", { name: "짧은 메모" });
    expect(fireEvent.keyDown(heart(), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(heart(), { key: "Enter", repeat: true })).toBe(false);
  });

  it("같은 자리에 새로 온 단추의 빠른 누름만 받지 않는다", async () => {
    const check = { answer: "seen", recorder: "아빠", updatedAt: at };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    const tap = (el: Element, x: number, y: number) =>
      fireEvent.click(el, { detail: 1, clientX: x, clientY: y });
    const clear = () => screen.getByRole("button", { name: "답 지우기" });
    tap(radio("A", "잘 모르겠어요"), 100, 200);
    tap(clear(), 104, 203);
    expect(writes.map((w) => w.body.answer)).toEqual(["unsure"]);
    // 다른 자리는 바로, 같은 자리는 1초 뒤에 받는다.
    tap(clear(), 100, 260);
    expect(writes.map((w) => w.body.answer)).toEqual(["unsure", null]);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "답 지우기" })).toBeNull();
    });
    tap(radio("A", "집에서 봤어요"), 100, 262);
    expect(writes).toHaveLength(2);
    later1s();
    tap(radio("A", "집에서 봤어요"), 100, 262);
    expect(writes).toHaveLength(3);
    // 화면을 밀어 옮기면 같은 자리도 바로 받는다(손가락 떨림은 민 것이 아니다).
    fireEvent.touchMove(document.body, { touches: [{ clientX: 102, clientY: 270 }] });
    tap(radio("A", "아직 못 봤어요"), 100, 262);
    expect(writes).toHaveLength(3);
    fireEvent.touchMove(document.body, { touches: [{ clientX: 100, clientY: 180 }] });
    tap(radio("A", "아직 못 봤어요"), 100, 262);
    expect(writes).toHaveLength(4);
    for (const [i, move] of [
      () => fireEvent.wheel(document.body),
      () => fireEvent.keyDown(document.body, { key: "PageDown" }),
      () => fireEvent.pointerDown(document.body, { clientX: 400, clientY: 500 }),
    ].entries()) {
      move();
      tap(radio("A", i % 2 ? "아직 못 봤어요" : "잘 모르겠어요"), 100, 262);
      expect(writes).toHaveLength(5 + i);
    }
  });

  it("다른 답을 눌렀다가 그려지기 전에 되돌려도 되돌린 답을 보낸다", async () => {
    const check = { answer: "seen", recorder: "엄마", updatedAt: at };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    act(() => {
      radio("A", "아직 못 봤어요").click();
      radio("A", "집에서 봤어요").click();
    });
    expect(writes.map((w) => w.body.answer)).toEqual(["not_yet", "seen"]);
  });

  it("앞 누름 때부터 그 자리에 있던 단추는 바로 받는다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    const at = (label: string, top: number) =>
      vi
        .spyOn(radio("A", label), "getBoundingClientRect")
        .mockReturnValue(new DOMRect(16, top, 200, 48));
    at("아직 못 봤어요", 300);
    at("잘 모르겠어요", 348);
    fireEvent.click(radio("A", "아직 못 봤어요"), { detail: 1, clientX: 100, clientY: 340 });
    fireEvent.click(radio("A", "잘 모르겠어요"), { detail: 1, clientX: 100, clientY: 356 });
    expect(writes.map((w) => w.body.answer)).toEqual(["not_yet", "unsure"]);
  });

  it("앞 화면에서 누른 자리에 온 단추는 새 화면이 그려진 뒤 1초 동안 받지 않는다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    const link = screen.getByRole("link", { name: "← 자료" });
    link.addEventListener("click", (e) => {
      e.preventDefault();
    });
    // 시계를 이 시험의 때로 맞춘 뒤 누른다.
    later1s();
    fireEvent.click(link, { detail: 1, clientX: 100, clientY: 400 });
    cleanup();
    later1s();
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    fireEvent.click(radio("A", "잘 모르겠어요"), { detail: 1, clientX: 100, clientY: 402 });
    expect(writes).toHaveLength(0);
    later1s();
    fireEvent.click(radio("A", "잘 모르겠어요"), { detail: 1, clientX: 100, clientY: 402 });
    expect(writes).toHaveLength(1);
  });

  it("홈의 항목이 다시 읽기로 막 바뀌면 앞 항목을 보고 누른 답을 새 항목에 적지 않는다", async () => {
    const today = { milestone: item("A"), answeredToday: false, onThisDay: null };
    stubFetch(() => json(today));
    mount(<TodayCards />);
    await screen.findByText("합성 이정표 A");
    stubFetch(() => json({ ...today, milestone: item("B") }));
    window.dispatchEvent(new Event("focus"));
    await screen.findByText("합성 이정표 B");
    const seen = () => screen.getByRole("button", { name: "집에서 봤어요" });
    fireEvent.click(seen());
    expect(writes).toHaveLength(0);
    later1s();
    fireEvent.click(seen());
    expect(writes).toHaveLength(1);
  });

  it("이미 고른 답을 다시 누르면 다른 가족이 바꾼 값을 읽어 보인다", async () => {
    const check = { answer: "seen", recorder: "엄마", updatedAt: at };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    stubFetch(() =>
      json({ ...data, items: [item("A", { check: { ...check, answer: "not_yet" } })] }),
    );
    await userEvent.click(radio("A", "집에서 봤어요"));
    await waitFor(() => {
      expect(radio("A", "아직 못 봤어요")).toBeChecked();
    });
    expect(writes).toHaveLength(0);
  });

  it("서버에 다른 답이 있으면 홈은 누른 답을 적었다고 하지 않는다", async () => {
    const today = { milestone: item("A"), answeredToday: false, onThisDay: null };
    stubFetch(() => json(today));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    await sent(1);
    stubFetch(() => json({ ...today, milestone: null, answeredToday: true }));
    writes[0]?.respond(saved("not_yet"));
    expect(await screen.findByText("오늘은 답했어요")).toBeInTheDocument();
    expect(screen.queryByText(/로 적었어요/)).toBeNull();
  });

  it("누른 때가 깨져 있으면 버리고 다시 시작한다", async () => {
    localStorage.setItem("yj.pressed", "Infinity");
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await sent(1);
    expect(Number.isSafeInteger(writes[0]?.body.pressedAt)).toBe(true);
    expect(localStorage.getItem("yj.pressed")).toBe(String(writes[0]?.body.pressedAt));
  });

  it("하트의 두 번째 두드림은 응답이 먼저 와도 받지 않고, 1초 뒤에는 받는다", async () => {
    open();
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.type(memo(), "내 메모");
    await userEvent.click(heart());
    await sent(1);
    current = { ...base, reactions: [mine] };
    writes[0]?.respond(json(mine));
    await settled();
    expect(heart()).toBeEnabled();
    await userEvent.click(heart());
    expect(writes).toHaveLength(1);
    later1s();
    await userEvent.click(heart());
    await sent(2);
  });

  it("늦게 온 거절 알림도 보인 때부터 1초 동안 누름을 받지 않는다", async () => {
    open();
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.type(memo(), "내 메모");
    await userEvent.click(heart());
    await sent(1);
    later1s();
    later1s();
    const theirs = { ...mine, note: "다른 메모" };
    current = { ...base, reactions: [theirs] };
    writes[0]?.respond(json(theirs));
    await screen.findByRole("alert");
    await userEvent.click(heart());
    await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
    expect(writes).toHaveLength(1);
  });

  it.each(["내 메모", "다른 기기 메모"])(
    "취소로 지운 「%s」는 칸에 남아 다시 남길 수 있다",
    async (note) => {
      open([{ ...mine, note }]);
      await screen.findByRole("textbox", { name: "짧은 메모" });
      await userEvent.click(heart());
      await sent(1);
      current = base;
      writes[0]?.respond(new Response(null, { status: 204 }));
      await settled();
      await waitFor(() => {
        expect(screen.getByText("아직 남긴 사람이 없어요.")).toBeInTheDocument();
      });
      expect(memo()).toHaveValue(note);
      await userEvent.click(screen.getByRole("button", { name: "메모 남기기" }));
      await sent(2);
      expect(writes[1]?.body.note).toBe(note);
    },
  );

  it("쓰던 글은 빈 사람의 칸으로 옮기고, 메모가 있는 사람에게는 옮기지 않는다", async () => {
    open([{ recorder: "할머니", note: "할머니 메모", updatedAt: at }]);
    await screen.findByRole("textbox", { name: "짧은 메모" });
    await userEvent.type(memo(), "쓰던 글");
    await userEvent.click(who("할머니"));
    expect(memo()).toHaveValue("할머니 메모");
    await userEvent.click(who("엄마"));
    expect(memo()).toHaveValue("쓰던 글");
    await userEvent.click(who("아빠"));
    expect(memo()).toHaveValue("쓰던 글");
    await userEvent.click(who("엄마"));
    expect(memo()).toHaveValue("쓰던 글");
  });

  it("이미 고른 답을 다시 누르면 보내지 않고, 실패한 뒤에는 다시 보낸다", async () => {
    const check = { answer: "seen", recorder: "아빠", updatedAt: at };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    expect(writes).toHaveLength(0);
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await within(card("A")).findByRole("alert");
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await sent(2);
  });

  it("「답 지우기」를 누르면 초점이 그 항목 카드로 간다", async () => {
    const check = { answer: "seen", recorder: "아빠", updatedAt: at };
    stubFetch(() => json({ ...data, items: [item("A", { check })] }));
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    screen.getByRole("button", { name: "답 지우기" }).focus();
    await userEvent.keyboard("{Enter}");
    await sent(1);
    expect(card("A")).toHaveFocus();
  });

  it("홈을 다시 읽으면 늦게 들어간 답의 실패 알림을 거둔다", async () => {
    const today = { milestone: item("A"), answeredToday: false, onThisDay: null };
    stubFetch((url) => json(url.includes("/home/today") ? today : data));
    mount(<TodayCards />);
    await userEvent.click(await screen.findByRole("button", { name: "집에서 봤어요" }));
    await sent(1);
    writes[0]?.respond(json({}, 500));
    await screen.findByRole("alert");
    const check = { answer: "seen", recorder: "엄마", updatedAt: at };
    stubFetch((url) =>
      json(
        url.includes("/home/today")
          ? { ...today, milestone: null, answeredToday: true }
          : { ...data, items: [item("A", { check })] },
      ),
    );
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(screen.queryByText("저장하지 못한 답이 있어요", { exact: false })).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });
});
