import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hasForbiddenWord } from "../../shared/ask-forbidden.ts";
import { ASK_LIMITS, FollowupSchema, ModelAnswerSchema } from "../../shared/ask-schema.ts";
import { checkAnswer, checkFollowup, familyWords } from "./checks.ts";
import { goodAnswer, goodFollowup, PACK } from "./fixtures.ts";
import { levelTitle } from "./levels.ts";

describe("공용 금지어(shared/ask-forbidden)", () => {
  it("판정 어휘를 잡는다", () => {
    for (const w of ["정상 범위예요", "비정상", "이상해요", "발달 지연", "자폐 같아요", "문제아"]) {
      expect(hasForbiddenWord(w), w).toBe(true);
    }
  });
  it("기간·횟수 뒤의 이상은 허용한다", () => {
    for (const w of ["2주 이상 이어지면", "38도 이상이면"])
      expect(hasForbiddenWord(w), w).toBe(false);
  });
});

describe("checkAnswer", () => {
  it("정상 답은 통과하고 levelTitle 을 정규 문구로 고정한다", () => {
    const r = checkAnswer(goodAnswer({ levelTitle: "내 맘대로" }), PACK, false);
    expect(r.ok).toBe(true);
    expect(r.answer?.levelTitle).toBe(levelTitle(4));
  });
  it("스키마 위반(추가 키, 길이, 필수 basis·link)", () => {
    expect(checkAnswer({ ...goodAnswer(), extra: 1 }, PACK, false).ok).toBe(false);
    expect(checkAnswer(goodAnswer({ summary: "가".repeat(121) }), PACK, false).ok).toBe(false);
    expect(checkAnswer(goodAnswer({ level: 11 }), PACK, false).ok).toBe(false);
    const noBasis = goodAnswer();
    expect(
      checkAnswer({ ...noBasis, tryNow: [{ action: "가" }, { action: "나" }] }, PACK, false).ok,
    ).toBe(false);
    const noLink = goodAnswer();
    expect(
      checkAnswer(
        { ...noLink, fromRecords: [{ date: "2020-03-02", what: "x", source: "알림장" }] },
        PACK,
        false,
      ).ok,
    ).toBe(false);
    expect(checkAnswer("x", PACK, false).answer).toBeNull();
  });
  it("redFlag 면 level 10 이어야 한다", () => {
    const bad = checkAnswer(goodAnswer({ level: 5 }), PACK, true);
    expect(bad.ok).toBe(false);
    expect(bad.issues.join()).toContain("level 10");
    expect(checkAnswer(goodAnswer({ level: 10 }), PACK, true).ok).toBe(true);
  });
  it("금지어를 어느 필드에서든 잡는다", () => {
    const r = checkAnswer(goodAnswer({ limits: "정상 범위로 보여요" }), PACK, false);
    expect(r.ok).toBe(false);
    expect(r.issues.join()).toContain("금지어");
  });
  it("묶음에 없는 evidence.ref·날짜·basis 를 잡는다", () => {
    const base = goodAnswer();
    const r = checkAnswer(
      goodAnswer({
        evidence: [{ ref: "FAKE-1", point: "가짜" }],
        fromRecords: [{ date: "2020-12-31", what: "없는 기록", link: "x", source: "알림장" }],
        tryNow: [
          { action: "가", basis: "FAKE-2" },
          { action: "나", basis: base.tryNow[1]?.basis ?? "일반 권고" },
        ],
      }),
      PACK,
      false,
    );
    expect(r.issues.some((i) => i.includes("evidence.ref"))).toBe(true);
    expect(r.issues.some((i) => i.includes("날짜"))).toBe(true);
    expect(r.issues.some((i) => i.includes("tryNow.basis"))).toBe(true);
  });
  it("basis 는 묶음 ref 이거나 정확히 「일반 권고」", () => {
    const ok = goodAnswer({
      tryNow: [
        { action: "가", why: "합성 까닭", basis: "note:2020-03-02" },
        { action: "나", why: "합성 까닭", basis: "일반 권고" },
      ],
    });
    expect(checkAnswer(ok, PACK, false).ok).toBe(true);
    const near = goodAnswer({
      tryNow: [
        { action: "가", why: "합성 까닭", basis: "일반권고" },
        { action: "나", why: "합성 까닭", basis: "일반 권고" },
      ],
    });
    expect(checkAnswer(near, PACK, false).ok).toBe(false);
  });
  it("fromRecords 는 비어도 된다", () => {
    expect(checkAnswer(goodAnswer({ fromRecords: [] }), PACK, false).ok).toBe(true);
  });
});

describe("단계별 틀 검사(코드가 정확한 문장으로 알린다)", () => {
  it("4단계: tryNow 2개·3~4일·연락처", () => {
    expect(checkAnswer(goodAnswer({ level: 4 }), PACK, false).ok).toBe(true);
    const oneTry = goodAnswer({ level: 4, tryNow: [{ action: "가", basis: "일반 권고" }] });
    expect(checkAnswer(oneTry, PACK, false).issues).toContain(
      "단계 4 은 tryNow 가 2~2개여야 해요(지금 1개)",
    );
    const weekly = goodAnswer({
      level: 4,
      observe: { what: "양", howLong: "1주", how: "적어요" },
    });
    expect(checkAnswer(weekly, PACK, false).issues).toContain(
      "단계 4 의 observe.howLong 은 「3~4일」 이어야 해요",
    );
    const nobody = goodAnswer({ level: 4, upIf: ["체중이 줄어요"] });
    expect(checkAnswer(nobody, PACK, false).issues.join()).toContain("연락할 곳");
  });
  it("초과한 tryNow 는 틀의 최대 개수로 줄여 통과시킨다(재작성 한 번을 아낀다)", () => {
    const three = goodAnswer({
      level: 4,
      tryNow: [
        { action: "가", why: "합성 까닭", basis: "일반 권고" },
        { action: "나", why: "합성 까닭", basis: "일반 권고" },
        { action: "다", why: "합성 까닭", basis: "일반 권고" },
      ],
    });
    const r = checkAnswer(three, PACK, false);
    expect(r.ok).toBe(true);
    expect(r.answer?.tryNow).toHaveLength(2);
  });
  it("1~3단계는 연락처가 없어도 되지만 관찰 기간은 「며칠」", () => {
    const l1 = goodAnswer({ level: 1, upIf: ["늘어요"] });
    expect(checkAnswer(l1, PACK, false).ok).toBe(true);
    const bad = goodAnswer({ level: 2, observe: { what: "a", howLong: "2주", how: "b" } });
    expect(checkAnswer(bad, PACK, false).ok).toBe(false);
  });
  it("5단계 1주, 6~7단계 2주, 8~9단계 진료·상담 전까지, 10단계 지금", () => {
    for (const [level, howLong] of [
      [5, "1주"],
      [6, "2주"],
      [7, "2주"],
      [8, "진료·상담 전까지"],
      [9, "진료·상담 전까지"],
      [10, "지금"],
    ] as const) {
      expect(checkAnswer(goodAnswer({ level }), PACK, false).ok, String(level)).toBe(true);
      const wrong = goodAnswer({ level, observe: { what: "a", howLong: "3~4일", how: "b" } });
      expect(
        checkAnswer(wrong, PACK, false).issues.some((i) => i.includes(howLong)),
        String(level),
      ).toBe(true);
    }
  });
});

describe("가족 결과·다시 답변 검사(T-Q3)", () => {
  const famPack = { ...PACK, refs: [...PACK.refs, "FAMILY-Q12"] };
  const family = { refs: ["FAMILY-Q12"], failed: [{ id: 12, action: "식사 시간을 정해 두어요" }] };
  const base = goodAnswer(); // 해 볼 것 1: 「식사 시간을 정해 두어요」

  it("FAMILY-Q ref 는 묶음에 실려 있어야 한다(HARD): 있으면 통과, 없으면 막는다", () => {
    const ok = goodAnswer({
      tryNow: [
        { action: "간식 간격을 넉넉히 두어요", basis: "FAMILY-Q12" },
        { action: "식탁에서 영상은 끄고 함께 앉아요", basis: "일반 권고" },
      ],
    });
    expect(checkAnswer(ok, famPack, false).hard).toEqual([]);
    const missing = checkAnswer(ok, PACK, false); // 묶음에 FAMILY-Q12 가 없다
    expect(missing.hard.map((i) => i.text).join()).toContain(
      "FAMILY-Q ref 가 이번 가족 결과에 없어요",
    );
    const evi = goodAnswer({ evidence: [{ ref: "FAMILY-Q99", point: "합성" }] });
    expect(checkAnswer(evi, famPack, false).hard.some((i) => i.category === "factual")).toBe(true);
  });

  it("위급 질문에서도 없는 FAMILY-Q ref 는 막는다", () => {
    const a = goodAnswer({
      level: 10,
      tryNow: [{ action: "119에 바로 연락해요", basis: "FAMILY-Q5" }],
    });
    expect(
      checkAnswer(a, PACK, true)
        .hard.map((i) => i.text)
        .join(),
    ).toContain("FAMILY-Q ref");
  });

  it("가족에게 보이는 글에 FAMILY- 표지를 쓰면 막는다(HARD leak)", () => {
    const a = goodAnswer({ summary: "FAMILY-Q12 에서 해 보셨어요." });
    expect(checkAnswer(a, famPack, false).hard.some((i) => i.category === "leak")).toBe(true);
  });

  it("실패했다는 방법을 바꾼 점 없이 그대로 다시 권하면 SOFT ungrounded", () => {
    const r = checkAnswer(base, { ...famPack, family }, false);
    expect(r.hard).toEqual([]);
    expect(r.soft.some((i) => i.category === "ungrounded" && i.text.includes("잘 안 됐다고"))).toBe(
      true,
    );
  });

  it("바꾼 점을 밝히면(이번엔 …) 통과, 다른 방법이면 통과", () => {
    const changed = goodAnswer({
      tryNow: [
        { action: "이번엔 식사 시간을 정해 두되 간식을 줄여요", basis: "SYN-IV-01" },
        { action: "간식 간격을 넉넉히 두어요", basis: "일반 권고" },
      ],
    });
    expect(
      checkAnswer(changed, { ...famPack, family }, false).soft.map((i) => i.category),
    ).not.toContain("ungrounded");
    const other = goodAnswer({
      tryNow: [
        { action: "식탁에 앉는 순서를 아이가 고르게 해요", basis: "일반 권고" },
        { action: "간식 간격을 넉넉히 두어요", basis: "일반 권고" },
      ],
    });
    expect(
      checkAnswer(other, { ...famPack, family }, false).soft.map((i) => i.category),
    ).not.toContain("ungrounded");
  });

  it("다시 답변 「이미 해 봤어요」: 이전 해 볼 것과 같은 방법이면 SOFT template, 다른 방법이면 통과", () => {
    const reask = {
      choice: "이미 해 봤어요" as const,
      previousActions: ["식사 시간을 정해 두어요"],
    };
    const same = checkAnswer(base, { ...PACK, reask }, false);
    expect(
      same.soft.some((i) => i.category === "template" && i.text.includes("이미 해 봤어요")),
    ).toBe(true);
    const diff = goodAnswer({
      tryNow: [
        { action: "식탁에 앉는 순서를 아이가 고르게 해요", basis: "일반 권고" },
        { action: "간식 간격을 넉넉히 두어요", basis: "일반 권고" },
      ],
    });
    expect(
      checkAnswer(
        diff,
        { ...PACK, reask: { ...reask, previousActions: ["식사 시간을 정해 두어요"] } },
        false,
      ).soft.some((i) => i.text.includes("이미 해 봤어요")),
    ).toBe(false);
    // 다른 이유 선택지에서는 이 검사를 하지 않는다
    expect(
      checkAnswer(
        base,
        { ...PACK, reask: { ...reask, choice: "더 자세히 알고 싶어요" } },
        false,
      ).soft.some((i) => i.text.includes("이미 해 봤어요")),
    ).toBe(false);
  });
});

describe("다시 답변 단계 안정(T-Q3 2차)", () => {
  const rk = (freeText: string, previousLevel = 4) => ({
    choice: "너무 일반적이에요" as const,
    previousActions: [],
    previousLevel,
    freeText,
  });
  it("이전 단계와 같으면 통과", () => {
    const r = checkAnswer(goodAnswer({ level: 4 }), { ...PACK, reask: rk("") }, false);
    expect(r.soft.some((i) => i.text.includes("단계가 이전"))).toBe(false);
  });
  it("단계가 달라지고 새 심각도 말이 없으면 SOFT template", () => {
    const r = checkAnswer(
      goodAnswer({ level: 5 }),
      { ...PACK, reask: rk("더 알고 싶어요") },
      false,
    );
    expect(r.hard).toEqual([]);
    expect(
      r.soft.some((i) => i.category === "template" && i.text.includes("단계가 이전(4단계)")),
    ).toBe(true);
  });
  it("가족이 새 빈도·지속·영향·공격성을 적었으면 단계를 바꿔도 된다", () => {
    for (const t of ["요즘은 매일 그래요", "벌써 3주째예요", "밥을 못 먹어요", "친구를 때려요"]) {
      const r = checkAnswer(goodAnswer({ level: 5 }), { ...PACK, reask: rk(t) }, false);
      expect(
        r.soft.some((i) => i.text.includes("단계가 이전")),
        t,
      ).toBe(false);
    }
  });
  it("이전 답이 없으면(previousLevel 없음) 검사하지 않는다", () => {
    const r = checkAnswer(
      goodAnswer({ level: 5 }),
      { ...PACK, reask: { choice: null, previousActions: [], freeText: "" } },
      false,
    );
    expect(r.soft.some((i) => i.text.includes("단계가 이전"))).toBe(false);
  });
});

describe("checkFollowup (T-Q5 후속 짧은 답)", () => {
  const cats = (r: ReturnType<typeof checkFollowup>, sev: "hard" | "soft") =>
    r.items.filter((i) => i.severity === sev).map((i) => i.category);

  it("정상 답은 지적이 없다", () => {
    const r = checkFollowup(goodFollowup(), PACK, { cardLevel: 4 });
    expect(r.ok).toBe(true);
    expect(r.items).toEqual([]);
    expect(r.reply?.reply).toContain("간식");
  });

  it("스키마 위반: 추가 키·길이·cardUpdate 누락·빈 reply → HARD schema, reply null", () => {
    const bad: unknown[] = [
      { ...goodFollowup(), extra: 1 },
      goodFollowup({ reply: "가".repeat(601) }),
      goodFollowup({ reply: "" }),
      { ...goodFollowup(), cardUpdate: undefined },
      goodFollowup({
        fromRecords: Array.from({ length: 3 }, () => goodFollowup().fromRecords[0]!),
      }),
      "문자열",
    ];
    for (const raw of bad) {
      const r = checkFollowup(raw, PACK);
      expect(r.reply).toBeNull();
      expect(cats(r, "hard")).toContain("schema");
      expect(r.ok).toBe(false);
    }
  });

  it("금지어 → HARD forbidden(reply·say·cardUpdate.reason 어디든)", () => {
    for (const over of [
      { reply: "정상 범위예요." },
      { say: "이상해요" },
      { cardUpdate: { needed: true, reason: "발달 지연 우려" } },
    ]) {
      expect(cats(checkFollowup(goodFollowup(over), PACK), "hard"), JSON.stringify(over)).toContain(
        "forbidden",
      );
    }
  });

  it("내부 표지·내부 규칙·검색 건수 누수 → HARD leak", () => {
    for (const reply of [
      "지난 기록 묶음을 보면 괜찮아요.",
      "records/note 에 있어요.",
      "INT-FEED-01 을 써요.",
      "전수 검색 결과예요.",
      "알림장에 12건 나와요.",
      "보수적인 쪽으로 봐요.",
    ]) {
      expect(cats(checkFollowup(goodFollowup({ reply }), PACK), "hard"), reply).toContain("leak");
    }
    const fromRecords = [{ ...goodFollowup().fromRecords[0]!, link: "가이드 § 3 과 이어져요" }];
    expect(cats(checkFollowup(goodFollowup({ fromRecords }), PACK), "hard")).toContain("leak");
    // 근거 ref 는 evidence.ref 에만 쓴다: 거기 있는 INT-/NORM- 모양은 누수가 아니다
    const ok = checkFollowup(
      goodFollowup({ evidence: [{ ref: "SYN-IV-01", point: "식사 시간이 일정하면 도움이 돼요" }] }),
      PACK,
    );
    expect(cats(ok, "hard")).not.toContain("leak");
  });

  it("그날 글에서 「」로 옮긴 「묶음」은 통과하고 직접 쓴 「묶음」은 막는다", () => {
    const info = { ...PACK, pack: `${PACK.pack}\n색종이 한 묶음을 다 썼어요` };
    const fromRecords = [
      { ...goodFollowup().fromRecords[0]!, what: "「색종이 한 묶음을 다 썼어요」라고 적혀 있어요" },
    ];
    expect(checkFollowup(goodFollowup({ fromRecords }), info).hard).toEqual([]);
    const own = goodFollowup({ fromRecords, reply: "묶음에서 봤어요." });
    expect(cats(checkFollowup(own, info), "hard")).toContain("leak");
  });

  it("머리말의 「근거 묶음」은 「」로 옮겨도 막는다", () => {
    const info = { ...PACK, pack: `# 근거 묶음 (내부 자료입니다)\n${PACK.pack}` };
    const fromRecords = [{ ...goodFollowup().fromRecords[0]!, what: "「근거 묶음」에서 봤어요" }];
    expect(cats(checkFollowup(goodFollowup({ fromRecords }), info), "hard")).toContain("leak");
  });

  it("evidence.ref 가 묶음에 없으면 HARD factual (FAMILY-Q 는 이번 가족 결과에 있어야 한다)", () => {
    const r = checkFollowup(
      goodFollowup({ evidence: [{ ref: "NOPE-9", point: "없는 근거" }] }),
      PACK,
    );
    expect(cats(r, "hard")).toEqual(["factual"]);
    const fam = goodFollowup({ evidence: [{ ref: "FAMILY-Q7", point: "지난번 질문" }] });
    expect(cats(checkFollowup(fam, PACK), "hard")).toEqual(["factual"]);
    expect(checkFollowup(fam, { ...PACK, refs: [...PACK.refs, "FAMILY-Q7"] }).hard).toEqual([]);
  });

  it("fromRecords.date 가 묶음에 없으면 HARD factual", () => {
    const rec = { ...goodFollowup().fromRecords[0]!, date: "2021-01-01" };
    const r = checkFollowup(goodFollowup({ fromRecords: [rec] }), PACK);
    expect(r.hard.map((i) => i.text)).toEqual([
      "fromRecords 날짜가 근거 묶음에 없어요: 2021-01-01",
    ]);
  });

  it("cardUpdate.needed=false 인데 reply 가 단계가 바뀐다고 하면 SOFT template", () => {
    for (const reply of [
      "단계를 올려야 해요.",
      "더 높은 단계로 봐야 해요.",
      "단계가 달라질 수 있어요.",
      "단계를 낮춰도 돼요.",
    ]) {
      const r = checkFollowup(goodFollowup({ reply }), PACK, { cardLevel: 4 });
      expect(cats(r, "soft"), reply).toEqual(["template"]);
      expect(r.hard).toEqual([]);
      // 카드를 바꾸기로 했으면(needed=true) 이 규칙은 걸리지 않는다
      const fixed = checkFollowup(
        goodFollowup({ reply, cardUpdate: { needed: true, reason: "새 지속 기간" } }),
        PACK,
        { cardLevel: 4 },
      );
      expect(cats(fixed, "soft"), reply).toEqual([]);
    }
  });

  it("reply 안 단계 숫자는 카드 단계와 다르면 SOFT template(같으면 허용, 카드 단계를 모르면 모두)", () => {
    expect(
      cats(
        checkFollowup(goodFollowup({ reply: "지금 6단계예요." }), PACK, { cardLevel: 4 }),
        "soft",
      ),
    ).toEqual(["template"]);
    expect(
      cats(
        checkFollowup(goodFollowup({ reply: "지금 4단계 그대로예요." }), PACK, { cardLevel: 4 }),
        "soft",
      ),
    ).toEqual([]);
    expect(
      cats(checkFollowup(goodFollowup({ reply: "지금 4단계 그대로예요." }), PACK), "soft"),
    ).toEqual(["template"]);
    const msg = checkFollowup(
      goodFollowup({ reply: "7단계쯤이에요.", cardUpdate: { needed: true, reason: "r" } }),
      PACK,
      { cardLevel: 4 },
    ).soft[0]?.text;
    expect(msg).toContain("단계 숫자를 쓰지 않아요");
  });

  it("SOFT 는 막지 않는다(ok=false 이지만 hard 없음)", () => {
    const r = checkFollowup(goodFollowup({ reply: "지금 6단계예요." }), PACK, { cardLevel: 4 });
    expect(r.ok).toBe(false);
    expect(r.hard).toHaveLength(0);
    expect(r.reply).not.toBeNull();
  });
});

describe("상담 안내(T-K8 A14)", () => {
  const care = ["소아과", "K-DST", "K-SIED"];
  const safety = (r: { soft: { category: string; text: string }[] }) =>
    r.soft.filter((i) => i.category === "safety" && i.text.includes("상의"));

  it("upIf·tryNow.action 에 낱말이 빠지면 SOFT safety 하나", () => {
    const bad = checkAnswer(goodAnswer({ upIf: ["소아과에 물어봐요"] }), { ...PACK, care }, false);
    expect(safety(bad)).toHaveLength(1);
    expect(safety(bad)[0]?.text).toContain("K-DST·K-SIED");
    expect(bad.hard).toEqual([]);
    const good = goodAnswer({ upIf: ["소아과에 물어보고 K-DST 나 K-SIED 를 해 봐요"] });
    expect(safety(checkAnswer(good, { ...PACK, care }, false))).toEqual([]);
    const older = goodAnswer({ upIf: ["소아과에 물어봐요"] });
    expect(safety(checkAnswer(older, { ...PACK, care: ["소아과"] }, false))).toEqual([]);
  });

  it("위급 답에는 요구하지 않는다", () => {
    const r = checkAnswer(goodAnswer({ level: 10 }), { ...PACK, care }, true);
    expect(safety(r)).toEqual([]);
  });

  it("후속 짧은 답은 careNow 일 때만 reply 에서 본다", () => {
    const short = goodFollowup({
      reply: "소아과에 물어봐요.",
      cardUpdate: { needed: false, reason: "" },
    });
    expect(safety(checkFollowup(short, { ...PACK, care, careNow: true }))).toHaveLength(1);
    expect(safety(checkFollowup(short, { ...PACK, care, careNow: false }))).toEqual([]);
    const full = goodFollowup({ reply: "소아과에 상의하고 K-DST 와 K-SIED 를 해 봐요." });
    expect(safety(checkFollowup(full, { ...PACK, care, careNow: true }))).toEqual([]);
  });
});

describe("A-4 의 내부 건수 표기(T-K8)", () => {
  const leaked = [
    "(내부: 최근 30일 가운데 2일, 그 앞 90일 가운데 1일)",
    "내부 : 최근 두 번 보였어요",
    "최근 30일 가운데 2일 보였어요",
    "그 앞 90일 가운데 1일이에요",
  ];

  it.each(leaked)("첫 답과 짧은 답에 새면 leak: %s", (text) => {
    const first = checkAnswer(goodAnswer({ limits: text }), PACK, false);
    expect(first.hard.map((i) => i.category)).toContain("leak");
    const reply = checkFollowup(goodFollowup({ reply: text }), PACK, {});
    expect(reply.hard.map((i) => i.category)).toContain("leak");
  });

  it.each([
    "최근 7일 가운데 사흘 넘게 이어지면 소아과에 상의해요",
    "집 내부: 모서리를 막아요",
    "최근 30일 가운데 며칠이나 그랬는지 적어 봐요",
  ])("평범한 말은 막지 않는다: %s", (text) => {
    const first = checkAnswer(goodAnswer({ limits: text }), PACK, false);
    expect(first.hard.map((i) => i.category)).not.toContain("leak");
  });
});

describe("A-4 의 날짜로 쓴 fromRecords(T-K8 A17)", () => {
  const pack = [
    "## A-4. 상태 정리 (판정이 아니라 적힌 문장이에요)",
    "- 식사 · 집과 어린이집",
    "  - [2020-03-05][작성자: 부모][장소: 집] 「달래니 저녁 식탁에 왔어요. 조금 먹었어요.」",
    "  - [2020-03-04][작성자: 교사][장소: 어린이집] 「테스트아이가 점심에 당근을 남겼어요.」",
  ].join("\n");

  it("날짜·작성자·장소 검사를 통과한다", () => {
    const answer = goodAnswer({
      fromRecords: [
        {
          date: "2020-03-05",
          what: "엄마가 「달래니 저녁 식탁에 왔어요.」라고 집에서 적었어요",
          link: "식사 질문과 이어져요",
          source: "가족기록",
        },
        {
          date: "2020-03-04",
          what: "선생님이 「테스트아이가 점심에 당근을 남겼어요.」라고 어린이집에서 적었어요",
          link: "식사 질문과 이어져요",
          source: "알림장",
        },
      ],
    });
    const r = checkAnswer(answer, { ...PACK, pack: `${PACK.pack}\n${pack}` }, false);
    expect(r.items.filter((i) => i.text.includes("fromRecords"))).toEqual([]);
    expect(r.hard).toEqual([]);
  });
});

describe("내부 표시 「확인 전 자료」를 가족 말로", () => {
  const NEW = "관리자가 확인하지 않은";

  it("첫 답의 글 칸을 바꾸고 막거나 감점하지 않는다", () => {
    const base = goodAnswer();
    const r = checkAnswer(
      goodAnswer({
        oneLine: "확인 전 자료예요.",
        limits: "확인전 자료라서 더 살펴봐요",
        upIf: ["확인 전  자료와 달리 체중이 줄면 소아과에 물어봐요"],
        forAsker: "엄마께: 미확인 전 자료는 두고 함께 앉아 먹어요",
      }),
      PACK,
      false,
    );
    expect(r.answer?.oneLine).toBe(`${NEW} 자료예요.`);
    expect(r.answer?.limits).toBe(`${NEW} 자료라서 더 살펴봐요`);
    expect(r.answer?.upIf).toEqual([`${NEW} 자료와 달리 체중이 줄면 소아과에 물어봐요`]);
    expect(r.answer?.forAsker).toBe("엄마께: 미확인 전 자료는 두고 함께 앉아 먹어요");
    expect(r.items).toEqual(checkAnswer(base, PACK, false).items);
  });

  it.each([
    ["(확인 전) 자료예요", `${NEW} 자료예요`],
    ["「확인 전」 자료예요", `${NEW} 자료예요`],
    ["확인 전인 자료예요", `${NEW} 자료예요`],
    ["확인 전 기관 안내예요", `${NEW} 기관 안내예요`],
    ["많다고 해요(확인 전 안내).", `많다고 해요(${NEW} 안내).`],
    ["사람 확인 전 자료예요", `${NEW} 자료예요`],
    ["관리자가 아직 확인 전 자료예요", `${NEW} 자료예요`],
    ["확인전자료예요", `${NEW} 자료예요`],
    ["아직 확인 전\n\n자료를 보면", "아직 확인 전\n\n자료를 보면"],
    ["소아과 진료 확인 전에는 기다려요", "소아과 진료 확인 전에는 기다려요"],
    ["얼마나 자주 깨는지 알려 주는 확인된 자료는 없어요", null],
    ["연구로 확인된 자료예요", null],
    ["소아과 확인 전 안내예요", null],
    ["병원 확인 전 자료는 챙겨 둬요", null],
    ["체온 확인 전 자료를 적어 둬요", null],
    ["온도 확인 전 자료예요", null],
    ["의사 선생님 확인 전 안내예요", null],
    ["약사 확인 전 안내예요", null],
    ["내과 확인 전 안내예요", null],
    ["검사 결과 확인 전 안내예요", null],
    ["성분 확인 전 자료예요", null],
    ...[
      "모두",
      "둘 다",
      "지금",
      "일부",
      "다른",
      "여러",
      "아래",
      "CDC",
      "기관",
      "효과",
      "안내과",
    ].map((w): [string, string] => [`${w} 확인 전 자료예요`, `${w} ${NEW} 자료예요`]),
    ["이 확인 전 자료는 참고만 해요", `이 ${NEW} 자료는 참고만 해요`],
    ["이건 확인 전 자료예요", `이건 ${NEW} 자료예요`],
    ["새로 찾은 확인 전 자료예요", `새로 찾은 ${NEW} 자료예요`],
    ["참고로 확인 전 자료예요", `참고로 ${NEW} 자료예요`],
    ["소아과 (확인 전) 자료예요", `소아과 ${NEW} 자료예요`],
    ["병원에서 본 것은 확인 전 안내예요", `병원에서 본 것은 ${NEW} 안내예요`],
  ])("%s", (from, to) => {
    expect(familyWords(from, 600)).toBe(to ?? from);
  });

  it("짧은 답의 reply·say·limits 도 바꾼다", () => {
    const r = checkFollowup(
      goodFollowup({
        reply: "확인 전 자료지만 간식은 밥 시간과 떨어뜨려요.\n\n첫째, 확인된 자료예요.",
        say: "확인 전 자료래",
        limits: "확인 전 자료예요",
      }),
      PACK,
    );
    expect(r.reply?.reply).toBe(
      `${NEW} 자료지만 간식은 밥 시간과 떨어뜨려요.\n\n첫째, 확인된 자료예요.`,
    );
    expect(r.reply?.say).toBe(`${NEW} 자료래`);
    expect(r.reply?.limits).toBe(`${NEW} 자료예요`);
    expect(r.issues).toEqual([]);
  });

  it("근거 등급 칸에 확인 여부를 쓰면 그 칸만 지운다", () => {
    const e = { ref: "SYN-IV-01", point: "일과가 도움이 돼요" };
    const grades = (grade: string) =>
      checkAnswer(goodAnswer({ evidence: [{ ...e, grade }] }), PACK, false).answer?.evidence;
    expect(grades("확인 전")).toEqual([e]);
    expect(grades("높음")).toEqual([{ ...e, grade: "높음" }]);
  });

  it("evidence point 표시와 그날 글(fromRecords)은 그대로다", () => {
    const fromRecords = [
      {
        date: "2020-03-02",
        what: "확인 전 자료를 받았어요",
        link: "확인된 자료 이야기와 이어져요",
        source: "알림장" as const,
      },
    ];
    const evidence = [{ ref: "SYN-IV-01", point: "일과가 도움이 돼요" }];
    const info = { ...PACK, research: ["SYN-IV-01"] };
    for (const r of [
      checkAnswer(goodAnswer({ fromRecords, evidence }), info, false).answer,
      checkFollowup(goodFollowup({ fromRecords, evidence }), info).reply,
    ]) {
      expect(r?.fromRecords).toEqual(fromRecords);
      expect(r?.evidence[0]?.point).toBe("확인 전 자료: 일과가 도움이 돼요");
    }
  });

  it("꽉 찬 칸은 더 짧은 말로 바꿔 길이 상한을 넘지 않는다", () => {
    const full = (max: number) => "확인 전 자료".padEnd(max, "가");
    const answer = checkAnswer(
      goodAnswer({
        oneLine: full(ASK_LIMITS.oneLine),
        summary: full(ASK_LIMITS.summary),
        limits: full(ASK_LIMITS.limits - 3),
        forAsker: "확인전자료".padEnd(160, "가"),
      }),
      PACK,
      false,
    ).answer;
    expect(answer?.oneLine).toBe("미확인 자료".padEnd(ASK_LIMITS.oneLine - 1, "가"));
    expect(answer?.summary.startsWith("미확인 자료")).toBe(true);
    expect(answer?.limits?.startsWith("확인하지 않은 자료")).toBe(true);
    expect(answer?.forAsker).toBe("미확인자료".padEnd(160, "가"));
    expect(ModelAnswerSchema.safeParse(answer).error).toBeUndefined();
    const reply = checkFollowup(
      goodFollowup({ reply: full(600), say: full(ASK_LIMITS.tryNowSay) }),
      PACK,
    ).reply;
    expect(FollowupSchema.safeParse(reply).success).toBe(true);
    expect(reply?.reply.startsWith("미확인 자료")).toBe(true);
  });

  it("지시문은 point 를 내부 표시로 시작하라고 하지 않는다", () => {
    for (const name of ["system", "followup", "review", "review-followup"]) {
      const text = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8");
      expect(text, name).not.toMatch(/「확인(?: 전|된) 자료:」로(?:,)?\s*(?:아니면[^.]*)?시작/);
    }
    for (const name of ["system", "followup"]) {
      const text = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8");
      expect(text, name).toContain("확인 여부 표시는 코드가 앞에 붙여요");
    }
    for (const name of ["review", "review-followup"]) {
      const text = readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8");
      expect(text, name).toContain("고칠 말을 권할 때도 「확인 전」이라고 쓰지 않고");
    }
  });
});
