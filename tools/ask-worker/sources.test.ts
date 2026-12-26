// 답의 출처 붙이기(T-K6 A4·A6·A7). 합성 자료만.
import { describe, expect, it } from "vitest";
import { AnswerSchema, type AnswerSource, type Followup } from "../../shared/ask-schema.ts";
import { NHS_LICENSE } from "../../shared/research-hosts.ts";
import { checkAnswer } from "./checks.ts";
import { goodAnswer, PACK } from "./fixtures.ts";
import {
  attachSources,
  CDC_LICENSE,
  clipQuote,
  foundSource,
  gradeOfHost,
  hideReplyPoints,
} from "./sources.ts";

const card = (over: Partial<AnswerSource> = {}): AnswerSource => ({
  ref: "SYN-IV-01",
  mode: "full",
  status: "sealed",
  org: "합성 보건 기관",
  url: "https://example.org/demo",
  quote: "Offer a small portion first.",
  quoteLang: "en",
  ...over,
});

const found = (over: Partial<Parameters<typeof foundSource>[0]> = {}) =>
  foundSource({
    ref: "찾은 자료 1",
    url: "https://example.org/page",
    org: "합성 기관",
    title: "합성 제목",
    quotes: ["합성으로 옮긴 문장이에요."],
    grade: undefined,
    confirmed: false,
    ...over,
  });

describe("찾은 자료의 표시 방식", () => {
  it("확인 전은 링크만이고 발췌가 없다", () => {
    expect(found()).toMatchObject({ mode: "link", status: "unconfirmed", title: "합성 제목" });
    expect(found().quote).toBeUndefined();
  });

  it("확인 전 「나」는 「해 볼 것」에 쓰일 때만 발췌를 보인다", () => {
    expect(found({ grade: "나" }).mode).toBe("link");
    const used = found({ grade: "나", action: true });
    expect(used).toMatchObject({ mode: "excerpt", quoteLang: "ko" });
    expect(used.title).toBeUndefined();
  });

  it("확인 받은 자료는 등급대로", () => {
    expect(found({ confirmed: true }).mode).toBe("brief");
    expect(found({ confirmed: true, grade: "나" }).mode).toBe("excerpt");
    expect(found({ confirmed: true, grade: "다" }).mode).toBe("link");
    expect(
      found({ confirmed: true, grade: "다", url: "https://www.healthychildren.org/x" }).mode,
    ).toBe("brief");
    const cdc = found({ confirmed: true, grade: "가", url: "https://www.cdc.gov/x" });
    expect(cdc).toMatchObject({ mode: "full", license: CDC_LICENSE });
    expect(cdc.title).toBeUndefined();
    const nhs = found({ confirmed: true, grade: "가", url: "https://www.nhs.uk/x", action: true });
    expect(nhs).toMatchObject({ mode: "full", org: NHS_LICENSE, license: NHS_LICENSE });
  });

  it("긴 발췌는 낱말 사이에서 자르고, 등급은 주소로만 알 수 있을 때 준다", () => {
    const cut = clipQuote("word ".repeat(100));
    expect(cut.length).toBeLessThanOrEqual(300);
    expect(cut.endsWith("word…")).toBe(true);
    expect(gradeOfHost("https://www.cdc.gov/x")).toBe("가");
    expect(gradeOfHost("https://www.healthychildren.org/x")).toBe("다");
  });
});

describe("attachSources", () => {
  const map = { "SYN-IV-01": card() };

  it("근거 줄과 할 일의 basis 에 쓰인 ref 만 붙이고 앞의 sources 는 버린다", () => {
    const answer = goodAnswer({ sources: [card({ ref: "OLD" })] });
    const out = attachSources(answer, { ...map, "SYN-IV-99": card({ ref: "SYN-IV-99" }) });
    expect(out.sources?.map((s) => s.ref)).toEqual(["SYN-IV-01"]);
    expect(AnswerSchema.safeParse(out).success).toBe(true);
    expect(attachSources(answer, undefined).sources).toBeUndefined();
  });

  it("A6: 금지어가 든 칸은 빼고 답은 그대로 올라갈 모양이다", () => {
    const out = attachSources(goodAnswer(), {
      "SYN-IV-01": card({ quote: "아이가 ADHD 일 수 있어요", title: "자폐 안내" }),
    });
    expect(out.sources?.[0]).toMatchObject({ mode: "full", org: "합성 보건 기관" });
    expect(out.sources?.[0]?.quote).toBeUndefined();
    expect(out.sources?.[0]?.title).toBeUndefined();
    expect(AnswerSchema.safeParse(out).success).toBe(true);
    const dropped = attachSources(goodAnswer(), { "SYN-IV-01": card({ org: "자폐 협회" }) });
    expect(dropped.sources).toBeUndefined();
  });

  it("A6: http 주소는 빼고, 발췌가 없어진 발췌 자료는 링크가 된다", () => {
    const out = attachSources(goodAnswer(), {
      "SYN-IV-01": card({ mode: "excerpt", url: "http://example.org/x", quote: undefined }),
    });
    expect(out.sources?.[0]).toMatchObject({ mode: "link" });
    expect(out.sources?.[0]?.url).toBeUndefined();
  });

  it("모양이 틀린 항목은 조용히 뺀다", () => {
    expect(attachSources(goodAnswer(), { "SYN-IV-01": { mode: "x" } }).sources).toBeUndefined();
    expect(attachSources(goodAnswer(), { "SYN-IV-01": 3 }).sources).toBeUndefined();
  });

  it("A7: 모델이 sources 를 쓰면 HARD 다", () => {
    const r = checkAnswer({ ...goodAnswer(), sources: [card()] }, PACK, false);
    expect(r.hard.length).toBeGreaterThan(0);
  });
});

describe("후속 짧은 답의 말풍선", () => {
  const reply = {
    evidence: [
      { ref: "A", point: "확인 전 자료: 모델이 옮긴 말" },
      { ref: "B", point: "모델이 옮긴 말" },
      { ref: "C", point: "그대로 둘 말" },
    ],
  } as unknown as Followup;

  it("A4: 링크·발췌 ref 는 모델의 point 를 보이지 않고 머리말은 남긴다", () => {
    const out = hideReplyPoints(reply, {
      A: card({ ref: "A", mode: "link" }),
      B: card({ ref: "B", mode: "excerpt", org: "자폐 협회" }),
      C: card({ ref: "C", mode: "full" }),
    });
    expect(out.evidence.map((e) => e.point)).toEqual([
      "확인 전 자료: 합성 보건 기관 자료예요",
      "바깥 기관 자료예요",
      "그대로 둘 말",
    ]);
    expect(hideReplyPoints(reply, undefined)).toBe(reply);
  });
});

describe("T-K6 SOFT 검사", () => {
  const soft = (over: Parameters<typeof goodAnswer>[0]) =>
    checkAnswer(goodAnswer(over), PACK, false).soft.map((i) => i.category);

  it("oneLine·why 가 없으면 template, 두 문장·단계 번호는 style", () => {
    expect(soft({})).toEqual([]);
    expect(soft({ oneLine: undefined })).toContain("template");
    expect(soft({ tryNow: goodAnswer().tryNow.map((t) => ({ ...t, why: undefined })) })).toEqual([
      "template",
    ]);
    expect(soft({ oneLine: "지켜봐요. 괜찮아요." })).toContain("style");
    expect(soft({ oneLine: "지금은 5단계라서 지켜보면 돼요." })).toContain("style");
    expect(soft({ oneLine: "하루 1.5번 정도면 지켜보면 돼요." })).toEqual([]);
  });

  it("「」 로 옮긴 글이 묶음에 없으면 factual", () => {
    const record = goodAnswer().fromRecords[0]!;
    const quoted = (what: string) => ({ fromRecords: [{ ...record, what }] });
    expect(soft(quoted("「밥을 반만 먹었어요」"))).toEqual([]);
    expect(soft(quoted("「밥을 전부 남겼다고 했어요」"))).toContain("factual");
  });
});
