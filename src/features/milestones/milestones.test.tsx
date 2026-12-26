// T-U1 화면: 저장 실패 되돌리기, 연타 순서, 기록자 없음, 후보 없음, 옛 서버 응답. 합성 자료만.
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteDaySchema } from "../../lib/notesSchemas";
import { createQueryClient } from "../../lib/queryClient";
import MilestonesPage from "./MilestonesPage";
import NoteFamily from "./NoteFamily";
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
  body: { answer?: string | null; recorder?: string; note?: string | null };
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

beforeEach(() => {
  writes = [];
  localStorage.clear();
  localStorage.setItem("yj.recorder", "엄마");
  stubFetch(() => json(data));
});
afterEach(() => {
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
    expect(radio("A", "집에서 봤어요")).not.toBeChecked();
  });

  it("같은 항목을 빨리 바꾸면 차례로 보내 마지막 값이 남고, 다른 항목은 서로 덮지 않는다", async () => {
    mount(<MilestonesPage />);
    await screen.findByText("합성 이정표 A");
    await userEvent.click(radio("A", "집에서 봤어요"));
    await userEvent.click(radio("A", "아직 못 봤어요"));
    await userEvent.click(radio("B", "잘 모르겠어요"));
    // A 의 두 번째 저장은 첫 번째가 끝난 뒤에 나간다.
    await waitFor(() => {
      expect(writes).toHaveLength(2);
    });
    expect(writes.map((w) => w.body.answer)).toEqual(["seen", "unsure"]);
    writes[0]?.respond(saved("seen"));
    await waitFor(() => {
      expect(writes).toHaveLength(3);
    });
    expect(writes[2]?.body.answer).toBe("not_yet");
    expect(radio("A", "아직 못 봤어요")).toBeChecked();
    writes[1]?.respond(saved("unsure"));
    writes[2]?.respond(saved("not_yet"));
    expect(await within(card("A")).findByTestId("ms-who")).toHaveTextContent("엄마");
    expect(radio("A", "아직 못 봤어요")).toBeChecked();
    expect(radio("B", "잘 모르겠어요")).toBeChecked();
    expect(within(card("A")).getByRole("link", { name: "물어보기" })).toHaveAttribute(
      "href",
      "/ask",
    );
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
    expect(screen.getByText("오늘은 답했어요")).toBeInTheDocument();
    await waitFor(() => {
      expect(writes).toHaveLength(1);
    });
    writes[0]?.respond(json({}, 500));
    expect(await screen.findByRole("alert")).toHaveTextContent("저장하지 못했어요.");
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
    expect(writes[0]?.body).toEqual({ recorder: "엄마", note: null });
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
