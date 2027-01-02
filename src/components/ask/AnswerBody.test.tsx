// 답 본문의 순서·근거 보이기(T-K6 A2·A3·A4·A9·A11). 합성 자료만.
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnswerSchema, type Answer, type AnswerSource } from "../../../shared/ask-schema";
import { previewAnswer } from "../../pages/previewAnswer";
import { AnswerBody } from "./AnswerBody";

const BASE: Answer = {
  ...previewAnswer(5, "합성 이유예요."),
  oneLine: "합성 한 문장 답이에요.",
  homeAsk: "합성 집 기록 물음이에요.",
  forAsker: "합성 마음 문장이에요.",
  sources: undefined,
};

const draw = (
  answer: Answer,
  o: { level?: number; urgent?: boolean; hard?: boolean; full?: boolean } = {},
) => render(<AnswerBody answer={answer} level={o.level ?? 5} {...o} />).container;

/** 위에서부터 보이는 구획 순서. */
const order = (c: HTMLElement): string[] =>
  [
    ...c.querySelectorAll(
      ".ask-one, .ask-reason, .ask-level, h3, summary, [data-testid='ask-callline']",
    ),
  ].map((el) =>
    el.matches(".ask-one, .ask-reason")
      ? "한 문장"
      : el.matches(".ask-level")
        ? "크기"
        : el.matches("[data-testid='ask-callline']")
          ? "연락"
          : el.textContent,
  );

const need = (root: Element, selector: string): Element => {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`없음: ${selector}`);
  return el;
};

const contacts = (c: HTMLElement) => c.querySelectorAll("[data-testid='ask-callline']").length;

describe("구획 순서(A2)", () => {
  const TAIL = ["기록에서 본 것", "지켜볼 것과 상의할 때", "질문하신 분께", "근거와 한계", "연락"];

  it("보통 답", () => {
    expect(order(draw(BASE))).toEqual(["한 문장", "크기", "지금 해 볼 것", "피할 것", ...TAIL]);
  });

  it("8 이상이면 상의할 때가 할 일 앞이다", () => {
    expect(order(draw(BASE, { level: 8 }))).toEqual([
      "한 문장",
      "크기",
      "상의할 때",
      "지금 해 볼 것",
      "피할 것",
      "기록에서 본 것",
      "지켜볼 것",
      "질문하신 분께",
      "근거와 한계",
      "연락",
    ]);
  });

  it("위급이면 연락 안내가 맨 위에 한 번이고 한 문장은 상의할 때 뒤다(A11)", () => {
    const c = draw(BASE, { level: 10, urgent: true, full: true, hard: true });
    expect(order(c)).toEqual([
      "연락",
      "크기",
      "지금 해 볼 것",
      "피할 것",
      "상의할 때",
      "한 문장",
      "기록에서 본 것",
      "지켜볼 것",
      "질문하신 분께",
      "자세한 상황",
      "근거와 한계",
    ]);
    expect(contacts(c)).toBe(1);
  });

  it("힘들다고 한 질문이면 질문하신 분께가 맨 위다. 한 문장이 없으면 옮기지 않는다", () => {
    expect(order(draw(BASE, { hard: true }))[0]).toBe("질문하신 분께");
    expect(order(draw({ ...BASE, oneLine: undefined }, { hard: true }))[0]).toBe("한 문장");
    expect(contacts(draw(BASE, { hard: true }))).toBe(1);
  });

  it("기록이 0건이어도 homeAsk 가 있으면 제목이 있고, 둘 다 없으면 없다", () => {
    const only = draw({ ...BASE, fromRecords: [] });
    expect(only).toHaveTextContent("기록에서 본 것");
    expect(only).toHaveTextContent("합성 집 기록 물음이에요.");
    expect(draw({ ...BASE, fromRecords: [], homeAsk: undefined })).not.toHaveTextContent(
      "기록에서 본 것",
    );
  });

  it("첫 화면은 기록 3건과 homeAsk 를 보이고 연결 글은 없다. 전체는 모두 보인다", () => {
    const rec = (n: number, source: Answer["fromRecords"][number]["source"]) => ({
      date: `2020-01-0${String(n)}`,
      what: `합성 기록 ${String(n)}`,
      link: `합성 연결 ${String(n)}`,
      source,
    });
    const answer: Answer = {
      ...BASE,
      fromRecords: [rec(1, "알림장"), rec(2, "가족기록"), rec(3, "검진"), rec(4, "관찰")],
      avoid: ["하나", "둘", "셋"],
    };
    const first = draw(answer);
    expect(
      [...first.querySelectorAll("[data-sec='records'] h4")].map((h) => h.textContent),
    ).toEqual(["어린이집 알림장", "집 기록", "검진"]);
    expect(first.querySelectorAll("[data-sec='records'] li")).toHaveLength(3);
    expect(first).toHaveTextContent("합성 집 기록 물음이에요.");
    expect(first).not.toHaveTextContent("합성 연결 1");
    expect(first.querySelectorAll("[data-sec='avoid'] li")).toHaveLength(2);
    const full = draw(answer, { full: true });
    expect(full.querySelectorAll("[data-sec='records'] li")).toHaveLength(4);
    expect(full).toHaveTextContent("합성 연결 4");
    expect(full.querySelectorAll("[data-sec='avoid'] li")).toHaveLength(3);
  });

  it("A3: 새 칸이 없는 옛 답은 그대로 읽히고 이유가 맨 위다", () => {
    const old = previewAnswer(3, "옛 답 이유예요.");
    const parsed = AnswerSchema.parse(
      JSON.parse(JSON.stringify({ ...old, oneLine: undefined, sources: undefined })),
    );
    expect(order(draw(parsed))[0]).toBe("한 문장");
    expect(draw(parsed)).toHaveTextContent("옛 답 이유예요.");
  });

  it("A9: 고정 화면 글에 「단계 n」이 없다", () => {
    for (const level of [1, 5, 8, 10])
      expect(draw(BASE, { level, full: true }).textContent).not.toMatch(/단계\s*\d|\d+\s*단계/);
  });
});

describe("근거 보이기(A4)", () => {
  const source = (mode: AnswerSource["mode"], over: Partial<AnswerSource> = {}): AnswerSource => ({
    ref: "REF-1",
    mode,
    status: "sealed",
    org: "합성 기관",
    url: "https://example.org/x",
    checkedAt: "2020-01-10",
    ...over,
  });
  const QUOTE = { quote: "Synthetic quote line.", quoteLang: "en" as const };
  const basis = (s: AnswerSource) => {
    const c = draw(
      {
        ...BASE,
        tryNow: [{ action: "합성 할 일", basis: "일반 권고" }],
        evidence: [{ ref: "REF-1", point: "모델이 옮긴 말", grade: "B" }],
        sources: [s],
      },
      { full: true },
    );
    return need(c, ".ask-basis");
  };

  it("full: point·이용 조건·원문(lang)·확인한 날·열기", () => {
    const b = basis(source("full", { ...QUOTE, license: "합성 이용 조건" }));
    expect(b).toHaveTextContent("모델이 옮긴 말");
    expect(b).toHaveTextContent("합성 이용 조건");
    expect(b.querySelector("blockquote")?.getAttribute("lang")).toBe("en");
    expect(b).toHaveTextContent("정식 DB · 확인한 날 2020-01-10");
    expect(b).toHaveTextContent("근거 등급 B");
    const a = need(b, "a");
    expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(a.getAttribute("aria-label")).toBe("합성 기관 열기");
    expect(b).not.toHaveTextContent("REF-1");
  });

  it("full 에 원문이 없으면 기관 이름 없이 열기만", () => {
    const b = basis(source("full"));
    expect(b.querySelector("blockquote")).toBeNull();
    expect(b).not.toHaveTextContent("합성 기관");
    expect(b.querySelector("a")).not.toBeNull();
  });

  it("excerpt 는 point 가 없고, brief 는 원문이 없다", () => {
    const e = basis(source("excerpt", QUOTE));
    expect(e).not.toHaveTextContent("모델이 옮긴 말");
    expect(e).toHaveTextContent("Synthetic quote line.");
    const unread = basis(source("excerpt", { ...QUOTE, status: "unconfirmed" }));
    expect(unread).toHaveTextContent("관리자가 확인하지 않은 자료 · 받아온 날");
    expect(unread).not.toHaveTextContent("확인한 날");
    // 확인한 자료의 날짜는 확인한 날인지 알 수 없어 보이지 않는다
    const read = basis(source("excerpt", { ...QUOTE, status: "confirmed" }));
    expect(read).toHaveTextContent("관리자가 읽고 확인한 자료");
    expect(read).not.toHaveTextContent("2020-01-10");
    const br = basis(source("brief", QUOTE));
    expect(br).toHaveTextContent("모델이 옮긴 말");
    expect(br.querySelector("blockquote")).toBeNull();
    expect(br).toHaveTextContent("합성 기관");
  });

  it("link 는 point·원문이 0, cite 는 원문이 0 이고 서지를 보인다", () => {
    const l = basis(source("link", { ...QUOTE, status: "unconfirmed" }));
    expect(l).not.toHaveTextContent("모델이 옮긴 말");
    expect(l.querySelector("blockquote")).toBeNull();
    expect(l).toHaveTextContent("관리자가 확인하지 않은 자료");
    const ci = basis(source("cite", { ...QUOTE, title: "합성 제목" }));
    expect(ci.querySelector("blockquote")).toBeNull();
    expect(ci).toHaveTextContent("합성 기관 · 합성 제목");
    expect(ci).toHaveTextContent("모델이 옮긴 말");
  });

  it("발췌 자료는 「해 볼 것」 아래에도 원문과 열기를 보인다", () => {
    const c = draw({
      ...BASE,
      tryNow: [{ action: "합성 할 일", why: "합성 까닭", basis: "REF-1" }],
      sources: [source("excerpt", QUOTE)],
    });
    const now = need(c, "[data-sec='now']");
    expect(now).toHaveTextContent("까닭: 합성 까닭");
    expect(now.querySelector("blockquote")).toHaveTextContent("Synthetic quote line.");
    expect(now.querySelector("a")?.getAttribute("data-fb")).toBe("ask-detail.source.open");
  });

  it("출처가 없는 ref 는 종류 이름과 point 만 보인다", () => {
    const c = draw({
      ...BASE,
      evidence: [{ ref: "checkup:1", point: "합성 검진 말" }],
      sources: undefined,
    });
    const b = need(c, ".ask-basis");
    expect(b).toHaveTextContent("검진 기록");
    expect(b).not.toHaveTextContent("checkup:1");
  });
});

describe("찾은 자료에 기댄 NHS 할 일", () => {
  it("할 일 옆은 이용 조건 글, 근거 줄의 기관 이름은 NHS 한 번", () => {
    const ref = "합성 NHS 자료";
    const license =
      "Contains public sector information licensed under the Open Government Licence v3.0.";
    const url = "https://www.nhs.uk/synthetic/food";
    const answer: Answer = {
      ...BASE,
      evidence: [{ ref, point: "합성 근거" }],
      tryNow: [{ action: "합성 할 일", basis: ref }],
      sources: [
        { ref, mode: "full", status: "confirmed", org: "NHS", url, license, quote: "Synthetic." },
      ],
    };
    const c = render(
      <AnswerBody answer={answer} level={5} sources={[{ ref, tag: "합성", url, quote: null }]} />,
    ).container;
    expect(need(c, "[data-testid='ask-source']").textContent).toContain(
      `관리자가 읽고 확인한 자료 · ${license}`,
    );
    const line = need(c, ".ask-basis li");
    expect(line.querySelector(".ask-src-org")?.textContent).toBe("NHS");
    expect(line.textContent.split(license)).toHaveLength(2);
  });
});

describe("확인하지 않은 자료의 설명 줄과 point 앞머리", () => {
  const UNREAD = "관리자가 확인하지 않은 자료";
  const READ = "관리자가 읽고 확인한 자료";
  const NOTE =
    "공식 기관이 올린 글이에요. 관리자가 읽고 확인하지 않았다고 틀린 자료라는 뜻은 아니에요.";
  const src = (ref: string, status: AnswerSource["status"], org = "합성 기관"): AnswerSource => ({
    ref,
    mode: status === "unconfirmed" ? "link" : "brief",
    status,
    org,
  });
  const card = (status: AnswerSource["status"]): Answer => ({
    ...BASE,
    tryNow: [{ action: "합성 할 일", basis: "REF-1" }],
    evidence: [{ ref: "REF-1", point: "확인 전 자료: 합성 근거" }],
    sources: [src("REF-1", status)],
  });
  const TAG = [{ ref: "REF-1", tag: `${UNREAD} · 합성 기관`, url: null, quote: null }];
  const notes = (c: HTMLElement) => c.querySelectorAll("[data-testid='ask-unread-note']");

  it("할 일과 근거 목록 모두에 있어도 할 일 목록 아래에 한 번만", () => {
    const c = render(<AnswerBody answer={card("unconfirmed")} level={5} sources={TAG} />).container;
    expect(notes(c)).toHaveLength(1);
    expect(notes(c)[0]).toHaveTextContent(NOTE);
    expect(need(c, "[data-sec='now']").contains(notes(c)[0] ?? null)).toBe(true);
  });

  it("근거 목록에만 있으면 그 목록 아래에 한 번", () => {
    const c = draw(card("unconfirmed"));
    expect(notes(c)).toHaveLength(1);
    expect(need(c, ".ask-basis").contains(notes(c)[0] ?? null)).toBe(true);
  });

  it("정식 DB·확인한 자료뿐이면 없다", () => {
    for (const status of ["sealed", "confirmed"] as const)
      expect(notes(draw(card(status)))).toHaveLength(0);
  });

  it("관리자가 뺀 자료에는 설명도 상태 낱말도 없다", () => {
    const c = draw({
      ...card("unconfirmed"),
      sources: [src("REF-1", "unconfirmed", "관리자가 뺀 자료")],
    });
    expect(notes(c)).toHaveLength(0);
    expect(c).not.toHaveTextContent(UNREAD);
  });

  it("같은 줄에 꼬리표가 있으면 앞머리를 떼고, 없으면 지금 말로 바꾼다", () => {
    const line = (c: HTMLElement) => need(c, ".ask-basis .ask-src-point").textContent;
    expect(line(draw(card("confirmed")))).toBe("합성 근거");
    const byTag = render(
      <AnswerBody answer={{ ...card("sealed"), sources: undefined }} level={5} sources={TAG} />,
    ).container;
    expect(line(byTag)).toBe("합성 근거");
    const bare = draw({
      ...BASE,
      evidence: [{ ref: "REF-1", point: "확인된 자료: 확인 전 자료: 합성 근거" }],
      sources: undefined,
    });
    expect(line(bare)).toBe(`답할 때 ${READ}: 합성 근거`);
    expect(notes(bare)).toHaveLength(0);
  });

  it("출처가 없는 옛 답도 앞머리가 확인 전이면 때를 밝힌 말과 설명을 한 번 보인다", () => {
    const c = draw({ ...card("sealed"), sources: undefined });
    expect(need(c, ".ask-basis .ask-src-point").textContent).toBe(
      "답할 때 관리자가 확인하지 않은 자료: 합성 근거",
    );
    expect(notes(c)).toHaveLength(1);
  });
});

describe("새로 찾은 내용(T-U3)", () => {
  const URL = "https://www.cdc.gov/synthetic/found";
  const full: AnswerSource = {
    ref: "NEW-1",
    mode: "full",
    status: "unconfirmed",
    org: "합성 기관",
    url: URL,
  };
  const excerpt: AnswerSource = { ...full, mode: "excerpt", quote: "Synthetic found line." };
  const card = (own: AnswerSource): Answer => ({
    ...BASE,
    tryNow: [{ action: "합성 할 일", basis: "REF-1" }],
    evidence: [{ ref: own.ref, point: "확인 전 자료: 합성 새 내용" }],
    sources: [own],
  });
  const SHOWN = [
    { ref: "NEW-1", tag: "관리자가 확인하지 않은 자료 · 합성 기관", url: URL, quote: null },
  ];
  const show = (answer: Answer, o: { sources?: typeof SHOWN; full?: boolean } = {}) =>
    render(<AnswerBody answer={answer} level={5} sources={SHOWN} {...o} />).container;
  const section = (c: HTMLElement) => c.querySelector("[data-testid='ask-found-content']");

  it("full 은 요약을 꼬리표·열기와 함께 할 일 앞에 보이고 설명 줄은 거기 한 번이다", () => {
    const c = show(card(full));
    expect(order(c).indexOf("새로 찾은 내용")).toBe(order(c).indexOf("지금 해 볼 것") - 1);
    expect(section(c)?.querySelector(".ask-src-point")?.textContent).toBe("합성 새 내용");
    expect(section(c)).toHaveTextContent("관리자가 확인하지 않은 자료 · 합성 기관 · 열기");
    expect(section(c)?.querySelector("a")?.getAttribute("aria-label")).toBe("합성 기관 열기");
    const notes = c.querySelectorAll("[data-testid='ask-unread-note']");
    expect(notes).toHaveLength(1);
    expect(section(c)?.contains(notes[0] ?? null)).toBe(true);
  });

  it("excerpt 는 원문 발췌만 보인다", () => {
    const s = section(show(card(excerpt)));
    expect(s?.querySelector("blockquote")).toHaveTextContent("Synthetic found line.");
    expect(s).not.toHaveTextContent("합성 새 내용");
  });

  it("링크 자료(다·버림·숨김)·첫 답·할 일 아래에 이미 보이는 발췌·전체 보기에는 구획이 없다", () => {
    const link: AnswerSource = { ...full, mode: "link" };
    const hidden = SHOWN.map((s) => ({ ...s, url: null as unknown as string }));
    const used = { ...card(excerpt), tryNow: [{ action: "합성 할 일", basis: "NEW-1" }] };
    for (const c of [
      show(card(link)),
      show(card(full), { sources: hidden }),
      show(card(full), { sources: [] }),
      show(used),
      show(card(full), { full: true }),
      show({ ...card(full), evidence: [] }),
    ])
      expect(section(c)).toBeNull();
  });

  it("할 일에 쓴 「가」 자료는 할 일 아래에 글이 없으므로 여기에 근거 문장을 보인다", () => {
    const c = show({ ...card(full), tryNow: [{ action: "합성 할 일", basis: "NEW-1" }] });
    expect(section(c)?.querySelector(".ask-src-point")?.textContent).toBe("합성 새 내용");
  });

  it("고친 답은 끝에 더한 피할 것·상의할 때 줄까지 첫 화면에 보인다", () => {
    const lines = ["합성 하나", "합성 둘", "합성 새 줄"];
    const answer = { ...card(full), avoid: lines, upIf: lines };
    expect(show(answer).textContent.split("합성 새 줄")).toHaveLength(3);
    expect(show(answer, { sources: [] })).not.toHaveTextContent("합성 새 줄");
  });

  it("CDC 이용 조건 글은 보이고, 꼬리표에 든 NHS 글은 한 번만이다", () => {
    const cdc = section(show(card({ ...full, license: "합성 CDC 이용 조건" })));
    expect(cdc?.querySelector(".ask-src-license")?.textContent).toBe("합성 CDC 이용 조건");
    const two = section(
      show(
        {
          ...card({ ...full, license: "합성 CDC 이용 조건" }),
          evidence: ["NEW-1", "NEW-2"].map((ref) => ({ ref, point: `확인 전 자료: ${ref} 내용` })),
          sources: ["NEW-1", "NEW-2"].map((ref) => ({
            ...full,
            ref,
            license: "합성 CDC 이용 조건",
          })),
        },
        { sources: ["NEW-1", "NEW-2"].flatMap((ref) => SHOWN.map((s) => ({ ...s, ref }))) },
      ),
    );
    expect(two?.querySelectorAll("li")).toHaveLength(2);
    expect(two?.querySelectorAll(".ask-src-license")).toHaveLength(1);
    const license = "Synthetic open licence.";
    const nhs = section(
      show(card({ ...full, license }), {
        sources: SHOWN.map((s) => ({ ...s, tag: `관리자가 확인하지 않은 자료 · ${license}` })),
      }),
    );
    expect(nhs?.textContent.split(license)).toHaveLength(2);
  });

  it("첫 답의 할 일 옆 발췌는 정식 DB 가 아니면 상태 꼬리표를 함께 보인다", () => {
    const now = (status: AnswerSource["status"]) => {
      const answer = card({ ...excerpt, status });
      const c = draw({ ...answer, tryNow: [{ action: "합성 할 일", basis: "NEW-1" }] });
      return need(c, "[data-sec='now']");
    };
    const line = (el: Element) => need(el, ".ask-src-org").textContent;
    const unread = now("unconfirmed");
    expect(line(unread)).toBe("관리자가 확인하지 않은 자료 · 합성 기관 · 열기");
    expect(unread.querySelector("[data-testid='ask-unread-note']")).not.toBeNull();
    expect(line(now("confirmed"))).toBe("관리자가 읽고 확인한 자료 · 합성 기관 · 열기");
    expect(line(now("sealed"))).toBe("합성 기관 · 열기");
  });

  it("날짜는 정식 DB 는 확인한 날, 확인 전은 받아온 날, 확인한 자료는 없다", () => {
    const line = (status: AnswerSource["status"]) =>
      need(show(card({ ...full, status, checkedAt: "2020-01-10" })), ".ask-src-status").textContent;
    expect(line("sealed")).toBe("정식 DB · 확인한 날 2020-01-10");
    expect(line("unconfirmed")).toBe("관리자가 확인하지 않은 자료 · 받아온 날 2020-01-10");
    expect(line("confirmed")).toBe("관리자가 읽고 확인한 자료");
  });
});
