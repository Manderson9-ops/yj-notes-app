// 답의 출처 붙이기(T-K6 A4·A6·A7). 합성 자료만.
import { CDC_LICENSE, clipQuote } from "../../shared/source-quote.ts";
import { describe, expect, it } from "vitest";
import { AnswerSchema, type AnswerSource, type Followup } from "../../shared/ask-schema.ts";
import { NHS_LICENSE } from "../../shared/research-hosts.ts";
import { checkAnswer } from "./checks.ts";
import { goodAnswer, PACK } from "./fixtures.ts";
import { attachSources, foundSource, gradeOfHost, hideReplyPoints } from "./sources.ts";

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
    // 등급 표시가 없으면 「다」: healthychildren.org 만 요약을 보인다
    expect(found({ confirmed: true }).mode).toBe("link");
    expect(found({ confirmed: true, url: "https://www.healthychildren.org/x" }).mode).toBe("brief");
    expect(found({ confirmed: true, grade: "나" }).mode).toBe("excerpt");
    expect(found({ confirmed: true, grade: "다" }).mode).toBe("link");
    expect(
      found({ confirmed: true, grade: "다", url: "https://www.healthychildren.org/x" }).mode,
    ).toBe("brief");
    const cdc = found({ confirmed: true, grade: "가", url: "https://www.cdc.gov/x" });
    expect(cdc).toMatchObject({ mode: "full", license: CDC_LICENSE });
    expect(cdc.title).toBeUndefined();
    const nhs = found({ confirmed: true, grade: "가", url: "https://www.nhs.uk/x", action: true });
    expect(nhs).toMatchObject({ mode: "full", org: "NHS", license: NHS_LICENSE });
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
  });

  it("A4: 기관 이름이 금지어에 걸려도 항목은 남는다(link·excerpt 의 point 가 안 보이게)", () => {
    const org = (o: Partial<AnswerSource>) =>
      attachSources(goodAnswer(), { "SYN-IV-01": card(o) }).sources?.[0];
    expect(org({ mode: "link", org: "자폐 협회" })).toMatchObject({
      mode: "link",
      org: "바깥 기관",
    });
    expect(org({ mode: "cite", org: "합성저자 외 (2012) · 언어장애 연구" })?.org).toBe(
      "합성저자 외 (2012)",
    );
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

describe("ref 의 빈칸과 옮긴 글(T-K6)", () => {
  it("ref·basis 끝의 빈칸은 지워져 출처가 붙는다", () => {
    const raw = goodAnswer({
      evidence: [{ ref: "SYN-IV-01 ", point: "합성 근거" }],
      tryNow: goodAnswer().tryNow.map((t) => ({ ...t, basis: `${t.basis} ` })),
    });
    const r = checkAnswer(raw, PACK, false);
    expect(r.hard).toEqual([]);
    expect(r.answer?.evidence[0]?.ref).toBe("SYN-IV-01");
    expect(attachSources(r.answer!, { "SYN-IV-01": card() }).sources).toHaveLength(1);
  });

  const said = [
    "엄마와 헤어질 때 울었지만 금방 놀았어요",
    "집에서도 이렇게 먹는지 궁금해요",
    "어머님, 오늘은 많이 웃었어요",
  ];
  const quoting = (what: string, pack: string) => {
    const record = goodAnswer().fromRecords[0]!;
    return checkAnswer(
      goodAnswer({ fromRecords: [{ ...record, what }] }),
      { ...PACK, pack },
      false,
    );
  };
  const meta = `${PACK.pack}\n[2020-03-02][작성자: 교사][장소: 어린이집]`;

  it.each(said)("묶음 그대로 옮긴 글은 작성자·장소·호칭으로 깎지 않는다: %s", (s) => {
    expect(quoting(`「${s}」`, `${meta} ${s}`).items).toEqual([]);
  });

  it("묶음에 없는 「」 글은 그대로 검사한다", () => {
    const soft = quoting("「어머님, 지어낸 문장이에요」", meta).soft.map((i) => i.category);
    expect(soft).toContain("style");
    expect(soft).toContain("factual");
  });

  it.each(["오늘은 조금 지연되어 먹었어요", "오늘은 정상적으로 먹었어요"])(
    "금지어는 옮긴 글이어도 막는다: %s",
    (s) => {
      expect(quoting(`「${s}」`, `${meta} ${s}`).hard.map((i) => i.category)).toContain(
        "forbidden",
      );
    },
  );

  it.each([
    "오늘은 교통안전수칙을 배우고 놀았어요",
    "소방 안전수업에 즐겁게 참여했어요",
    "색종이 한 묶음을 다 썼어요",
    "비가 와도 상관없이 즐겁게 놀았어요",
  ])("묶음 그대로 옮긴 흔한 말은 내부 표지·무관 기록으로 보지 않는다: %s", (s) => {
    expect(quoting(`「${s}」`, `${meta} ${s}`).items).toEqual([]);
  });

  it("모델이 직접 쓴 내부 표지는 막고, 「안전수칙」은 「」 없이 써도 둔다", () => {
    const leaked = (what: string, pack = meta) => quoting(what, pack).hard.map((i) => i.category);
    for (const what of [
      "색종이 한 묶음을 봤어요",
      "전수 검색에서 봤어요",
      "「지어낸 묶음 이야기」",
    ])
      expect(leaked(what)).toContain("leak");
    // ID·파일 표지는 묶음에서 옮겨도 막는다
    expect(leaked("「INT-SYN-01 을 따라 해요」", `${meta} INT-SYN-01 을 따라 해요`)).toContain(
      "leak",
    );
    expect(leaked("교통안전수칙과 안전수업 이야기예요")).toEqual([]);
  });

  it("조건이 붙은 상담 안내는 「지켜보면 돼요」 한 문장 답과 어긋나지 않는다", () => {
    const run = (over: Parameters<typeof goodAnswer>[0]) =>
      checkAnswer(goodAnswer(over), PACK, false).issues.join();
    const oneLine = "흔한 모습이라 이번 주는 조금 더 지켜보면 돼요.";
    expect(run({ oneLine, upIf: ["2주 넘게 이어지면 바로 상담해요"] })).not.toContain(
      "앞뒤로 어긋나요",
    );
    const now = goodAnswer().tryNow.map((t) => ({ ...t, action: "바로 상담을 예약해요" }));
    expect(run({ oneLine, tryNow: now })).toContain("앞뒤로 어긋나요");
  });

  it("oneLine·why 도 병 낱말·내부 표지·기다림 모순을 본다", () => {
    const run = (over: Parameters<typeof goodAnswer>[0]) =>
      checkAnswer(goodAnswer(over), PACK, false);
    expect(run({ oneLine: "병이 아니라서 지켜보면 돼요." }).soft.map((i) => i.category)).toContain(
      "style",
    );
    const why = (text: string) => goodAnswer().tryNow.map((t) => ({ ...t, why: text }));
    for (const over of [{ oneLine: "INT-SYN 대로 하면 돼요." }, { tryNow: why("묶음에 있어요") }])
      expect(run(over).hard.map((i) => i.category)).toContain("leak");
    for (const over of [
      { oneLine: "며칠 더 지켜보면 돼요.", tryNow: why("바로 상담이 좋아요") },
      { oneLine: "바로 상담해 주세요.", tryNow: why("며칠 더 지켜보면 돼요") },
    ])
      expect(run(over).issues.join()).toContain("앞뒤로 어긋나요");
  });
});
