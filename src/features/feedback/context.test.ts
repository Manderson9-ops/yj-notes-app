// 짚은 곳 줄 이름 잇기와 화면 쪽 자르기(docs/05 「화면 쪽 자르기」, docs/06 §2-4). 합성 값만.
import { FeedbackContextSchema } from "../../../shared/feedback-schema";
import { contextOf, pickOf, pinLine, type Picked, type ScreenState } from "./context";

const STATE: ScreenState = {
  theme: "basic",
  scheme: "light",
  contrast: false,
  largeText: false,
  viewportH: 740,
};

describe("짚은 곳 줄", () => {
  it("등록표 이름을 바깥 → 안쪽으로 잇고, 순번은 저장값 + 1 로 보인다", () => {
    const p: Picked = { id: "common.note.row", trail: ["home", "home.logs"], index: 2 };
    expect(pinLine(p)).toBe("짚은 곳: 홈 › 최근 가족 기록 › 알림장 카드 (3번째)");
  });

  it("순번이 없으면(같은 아이디가 하나뿐) 번째 표시가 없다", () => {
    expect(pinLine({ id: "home.ask", trail: ["home"], index: null })).toBe(
      "짚은 곳: 홈 › 물어보기 버튼",
    );
  });

  it("화면 전체(null)나 이름을 모르는 아이디뿐이면 「이 화면 전체」", () => {
    expect(pinLine(null)).toBe("이 화면 전체");
    expect(pinLine({ id: "nope.zzz", trail: ["nope"], index: null })).toBe("이 화면 전체");
  });

  it("모르는 조상은 건너뛰고 아는 이름만 잇는다", () => {
    expect(pinLine({ id: "home.ask", trail: ["nope", "home"], index: null })).toBe(
      "짚은 곳: 홈 › 물어보기 버튼",
    );
  });

  it("조상이 6개여도 가장 가까운 4개와 짚은 곳만 잇는다", () => {
    const trail = ["home", "ask", "notes", "note", "logs", "doc"];
    expect(pinLine({ id: "growth", trail, index: null })).toBe(
      "짚은 곳: 알림장 목록 › 알림장 하루 › 기록 목록 › 자료 글 › 성장",
    );
  });
});

describe("화면 쪽 자르기(context)", () => {
  it("trail 6개 → 가장 가까운 4개(바깥 → 안쪽 순서 유지)", () => {
    const trail = ["home", "ask", "notes", "note", "logs", "doc"];
    const c = contextOf({ id: "growth", trail, index: null }, STATE);
    expect(c.trail).toEqual(["notes", "note", "logs", "doc"]);
    expect(c.anchorId).toBe("growth");
  });

  it("itemIndex 1500 → 뺀다, 999 는 남긴다", () => {
    expect("itemIndex" in contextOf({ id: "home.ask", trail: [], index: 1500 }, STATE)).toBe(false);
    expect(contextOf({ id: "home.ask", trail: [], index: 999 }, STATE).itemIndex).toBe(999);
    expect(contextOf({ id: "home.ask", trail: [], index: 0 }, STATE).itemIndex).toBe(0);
    expect("itemIndex" in contextOf({ id: "home.ask", trail: [], index: null }, STATE)).toBe(false);
  });

  it("viewportH 20000 → 10000, 0·음수 → 1, 소수는 반올림", () => {
    expect(contextOf(null, { ...STATE, viewportH: 20000 }).viewportH).toBe(10000);
    expect(contextOf(null, { ...STATE, viewportH: 0 }).viewportH).toBe(1);
    expect(contextOf(null, { ...STATE, viewportH: -5 }).viewportH).toBe(1);
    expect(contextOf(null, { ...STATE, viewportH: 740.4 }).viewportH).toBe(740);
  });

  it("화면 전체(null)는 anchorId·trail·itemIndex 가 없다", () => {
    const c = contextOf(null, STATE);
    expect(c).toEqual({ trail: [], ...STATE });
    expect("anchorId" in c).toBe(false);
  });

  it("형식에 안 맞는 아이디는 보내지 않는다(서버 422 방지)", () => {
    const c = contextOf({ id: "Bad Id!", trail: ["home", "x y"], index: null }, STATE);
    expect("anchorId" in c).toBe(false);
    expect(c.trail).toEqual([]);
  });

  it("범위 밖 입력을 가장 크게 넣어도 서버 스키마를 통과한다", () => {
    const c = contextOf(
      {
        id: "common.note.row",
        trail: ["home", "home.logs", "notes", "note", "logs", "doc"],
        index: 1500,
      },
      { ...STATE, viewportH: 20000, scheme: "dark", contrast: true, largeText: true },
    );
    expect(FeedbackContextSchema.safeParse(c).success).toBe(true);
  });
});

describe("pickOf: 요소에서 아이디·조상·순번 읽기", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("조상 아이디(바깥 → 안쪽)와 같은 아이디 순번(화면 뿌리 main 안, 0부터)을 읽는다", () => {
    document.body.innerHTML = `
      <header data-fb="shell"><button data-fb="shell.header.settings" id="h"></button></header>
      <main>
        <div data-fb="home">
          <section data-fb="home.logs">
            <a data-fb="common.note.row" id="a">첫째 카드(합성)</a>
            <a data-fb="common.note.row" id="b">둘째 카드(합성)</a>
            <a data-fb="common.note.row" id="c">셋째 카드(합성)</a>
          </section>
        </div>
      </main>`;
    const el = (id: string) => document.getElementById(id);
    expect(pickOf(el("c"))).toMatchObject({
      id: "common.note.row",
      trail: ["home", "home.logs"],
      index: 2,
    });
    expect(pickOf(el("a"))?.index).toBe(0);
    // 하나뿐이면 순번이 없다. main 밖(머리)도 읽는다
    expect(pickOf(el("h"))).toMatchObject({
      id: "shell.header.settings",
      trail: ["shell"],
      index: null,
    });
  });

  it("화면 글자는 어디에도 담기지 않는다", () => {
    document.body.innerHTML = `<main><div data-fb="home"><a data-fb="common.note.row" id="a">비밀 글자(합성)</a></div></main>`;
    const p = pickOf(document.getElementById("a"));
    expect(JSON.stringify({ ...p, el: undefined })).not.toContain("비밀");
  });

  it("null 이면 null", () => {
    expect(pickOf(null)).toBeNull();
  });
});
