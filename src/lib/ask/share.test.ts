import { describe, expect, it } from "vitest";
import type { Answer } from "../../../shared/ask-schema";
import {
  buildShareText,
  clip,
  monthDay,
  shareTitle,
  shareUrl,
  SHARE_MAX,
  stripUrgency,
} from "./share";

// 합성 답(테스트아이). 실제 자료 없음.
const answer: Answer = {
  kind: "behavior",
  level: 5,
  levelTitle: "방법 바꾸며 1주 기록",
  levelReason: "30개월이고 며칠째 반복되지만 다른 활동에는 지장이 없어요.",
  summary: "테스트아이가 점심을 반만 먹는 일이 며칠째 이어져요.",
  fromRecords: [
    {
      date: "2020-03-02",
      what: "점심을 반만 먹었어요",
      link: "밥 먹는 양과 이어져요",
      source: "알림장",
    },
  ],
  evidence: [{ ref: "SYN-IV-01", point: "식사 시간을 일정하게 하면 도움이 돼요", grade: "B" }],
  tryNow: [
    { action: "식사 시간을 정해 두어요", say: "밥 먹고 놀자", basis: "SYN-IV-01" },
    { action: "간식 간격을 넉넉히 두어요", basis: "일반 권고" },
  ],
  avoid: ["억지로 먹이지 않아요", "식탁에서 영상 보여 주기"],
  observe: { what: "먹은 양", howLong: "1주", how: "끼니마다 적어요" },
  upIf: ["체중이 줄면 소아과에 물어봐요", "하루 5번 이상으로 늘어요"],
  downIf: ["이틀 이상 잘 먹어요"],
  forAsker: "엄마께: 오늘 저녁은 천천히 함께 앉아 먹어요",
  limits: "알림장만으로는 집 식사를 알 수 없어요",
};

const base = {
  id: 12,
  body: "점심에 밥을 자꾸 남겨요",
  askedBy: "아빠",
  createdAt: "2020-03-05T12:00:00.000Z",
  answer,
  level: 5,
  origin: "https://app.example.test/",
};

describe("shareUrl · shareTitle", () => {
  it("끝 슬래시를 떼고 /ask/<id>", () => {
    expect(shareUrl("https://app.example.test/", 12)).toBe("https://app.example.test/ask/12");
    expect(shareUrl("https://app.example.test", 3)).toBe("https://app.example.test/ask/3");
  });
  it("제목은 한국 날짜", () => {
    expect(shareTitle({ createdAt: "2020-03-05T20:00:00.000Z" })).toBe("물어보기 3월 6일");
  });
});

describe("buildShareText 요약형", () => {
  const t = buildShareText(base);
  it("머리: 날짜(한국 시간)·질문자, 구분선, 질문, 단계", () => {
    const lines = t.split("\n");
    expect(lines[0]).toBe("📝 아이 물어보기 (3월 5일 · 질문: 아빠)");
    expect(lines[1]).toBe("━━━━━━━━━━");
    expect(lines.slice(2, 5)).toEqual(["💬 질문", "점심에 밥을 자꾸 남겨요", "━━━━━━━━━━"]);
    expect(t).toContain("📊 지금 할 일의 크기 5/10 · 방법 바꾸며 1주 기록\n30개월이고");
  });
  it("해 볼 것은 번호·할 말(👉 「…」), 피할 것은 - 줄, 지켜볼 것, 상담", () => {
    expect(t).toContain(
      "\n\n✅ 지금 해 볼 것\n1. 식사 시간을 정해 두어요\n   👉 「밥 먹고 놀자」\n2. 간식 간격을 넉넉히 두어요",
    );
    expect(t).toContain("❌ 피할 것\n- 억지로 먹이지 않아요\n- 식탁에서 영상 보여 주기");
    expect(t).toContain("👀 지켜볼 것: 먹은 양 (1주)");
    // 연락처가 있는 것만
    expect(t).toContain("⬆️ 이럴 땐 상담\n- 체중이 줄면 소아과에 물어봐요");
    expect(t).not.toContain("하루 5번 이상으로 늘어요");
  });
  it("끝: 앱 링크와 PIN 안내, 요약형에는 기록·근거·한계 없음", () => {
    const lines = t.split("\n");
    expect(lines.at(-1)).toBe("앱에서 보기: https://app.example.test/ask/12 (가족 PIN 필요)");
    expect(lines.at(-2)).toBe("━━━━━━━━━━");
    for (const x of ["기록에서 본 것", "근거", "한계", "상황 요약", "질문하신 분께"]) {
      expect(t).not.toContain(x);
    }
  });
  it("줄바꿈은 \\n 만, 이모지가 있고 길이 상한 이하", () => {
    expect(t).not.toContain("\r");
    expect(t).toMatch(/📝|✅|❌/u);
    expect(t.length).toBeLessThanOrEqual(SHARE_MAX);
  });
});

describe("T-K6 공유 글", () => {
  const next = {
    ...answer,
    oneLine: "합성 한 문장 답이에요.",
    tryNow: [{ action: "합성 할 일", why: "합성 까닭", basis: "일반 권고" }],
    evidence: [
      { ref: "A", point: "옮긴 말 A" },
      { ref: "B", point: "옮긴 말 B" },
    ],
    sources: [
      {
        ref: "A",
        mode: "link" as const,
        status: "unconfirmed" as const,
        org: "합성 기관",
        url: "https://example.org/a",
      },
      {
        ref: "B",
        mode: "full" as const,
        status: "sealed" as const,
        org: "합성 기관 나",
        url: "https://example.org/b",
      },
    ],
  };

  it("발췌 자료는 기관과 주소만, 이용 조건 글이 있는 자료는 근거 줄 다음에 글을 붙인다", () => {
    const sources = next.sources.map((s) =>
      s.ref === "A" ? { ...s, mode: "excerpt" as const } : { ...s, license: "합성 이용 조건 글" },
    );
    const t = buildShareText({ ...base, mode: "full", answer: { ...next, sources } });
    expect(t).toContain(
      "- 합성 기관 https://example.org/a\n- 옮긴 말 B https://example.org/b\n  합성 이용 조건 글",
    );
    expect(t).not.toContain("옮긴 말 A");
  });

  it("크기 줄 다음은 한 문장이고 까닭을 싣는다. 링크 자료는 옮긴 말 대신 기관과 주소", () => {
    const t = buildShareText({ ...base, mode: "full", answer: next });
    expect(t).toContain("· 방법 바꾸며 1주 기록\n합성 한 문장 답이에요.");
    expect(t).toContain("1. 합성 할 일\n   까닭: 합성 까닭");
    expect(t).toContain("- 합성 기관 https://example.org/a");
    expect(t).not.toContain("옮긴 말 A");
    expect(t).toContain("- 옮긴 말 B https://example.org/b");
    expect(t).not.toMatch(/단계\s*\d|\d+\s*단계/);
    const at = (s: string) => t.indexOf(s);
    expect([
      at("✅"),
      at("❌"),
      at("📖"),
      at("👀"),
      at("🙋"),
      at("📌"),
      at("🔎"),
      at("ℹ️ 한계"),
    ]).toEqual(
      [at("✅"), at("❌"), at("📖"), at("👀"), at("🙋"), at("📌"), at("🔎"), at("ℹ️ 한계")].sort(
        (a, b) => a - b,
      ),
    );
  });
});

describe("buildShareText 전체", () => {
  const t = buildShareText({ ...base, mode: "full" });
  it("상황 요약·기록·근거·질문하신 분께·한계가 더해진다", () => {
    expect(t).toContain("📌 상황 요약\n테스트아이가 점심을");
    expect(t).toContain(
      "📖 기록에서 본 것\n- 3월 2일 점심을 반만 먹었어요 (밥 먹는 양과 이어져요)",
    );
    expect(t).toContain("🔎 근거\n- 식사 시간을 일정하게 하면 도움이 돼요");
    expect(t).toContain("🙋 질문하신 분께\n엄마께:");
    expect(t).toContain("ℹ️ 한계\n알림장만으로는");
    expect(t.length).toBeLessThanOrEqual(SHARE_MAX);
  });
  it("기록·한계가 없으면 그 구역은 없다", () => {
    const noLimits = structuredClone(answer);
    delete noLimits.limits;
    const x = buildShareText({ ...base, mode: "full", answer: { ...noLimits, fromRecords: [] } });
    expect(x).not.toContain("기록에서 본 것");
    expect(x).not.toContain("한계");
  });
});

describe("옵션 칸·특수 경우", () => {
  it("say 가 없고 observe·연락처가 없으면 그 줄이 없다", () => {
    const x = buildShareText({
      ...base,
      answer: { ...answer, observe: undefined, upIf: ["하루 5번 이상으로 늘어요"] },
    });
    expect(x).not.toContain("👀");
    expect(x).not.toContain("⬆️");
    expect(x).not.toContain("👉 「간식");
  });

  it("not_behavior: 질문·요약·안내만(단계·해 볼 것 없음)", () => {
    const nb: Answer = {
      kind: "not_behavior",
      level: 1,
      levelTitle: "",
      levelReason: "아이 행동 걱정을 묻는 곳이에요",
      summary: "행동 질문이 아니에요",
      fromRecords: [],
      evidence: [],
      tryNow: [],
      avoid: [],
      upIf: [],
      downIf: [],
      forAsker: "엄마께: 행동을 물어봐 주세요",
    };
    const x = buildShareText({ ...base, answer: nb, level: null, mode: "full" });
    expect(x).toContain("💬 질문\n점심에 밥을 자꾸 남겨요");
    expect(x).toContain("ℹ️ 안내\n행동 질문이 아니에요\n아이 행동 걱정을 묻는 곳이에요");
    expect(x).not.toMatch(/단계/);
    for (const m of ["📊", "✅", "❌", "👀", "⬆️", "🔎"]) expect(x).not.toContain(m);
    expect(x).toContain("앱에서 보기:");
  });

  it("redFlag: 맨 위에 「🚨 위급 신호: …」 (앞의 지금/바로는 뗀다)", () => {
    const red = buildShareText({
      ...base,
      redFlag: true,
      level: 10,
      answer: {
        ...answer,
        level: 10,
        tryNow: [{ action: "지금 바로 119에 전화해요", basis: "일반 권고" }],
      },
    });
    expect(red.split("\n")[0]).toBe("🚨 위급 신호: 119에 전화해요");
    expect(red.split("\n")[1]).toBe("");
    expect(red.split("\n")[2]).toBe("📝 아이 물어보기 (3월 5일 · 질문: 아빠)");
    expect(buildShareText(base)).not.toContain("🚨");
    expect(stripUrgency("바로 지금 119 신고")).toBe("119 신고");
    expect(stripUrgency("119에 지금 전화")).toBe("119에 지금 전화");
  });

  it("redFlag 인데 행동 질문이 아닌 글: 고정 문구(처치 내용 없음)", () => {
    const nb: Answer = {
      kind: "not_behavior",
      level: 1,
      levelTitle: "",
      levelReason: "안내예요",
      summary: "요약이에요",
      fromRecords: [],
      evidence: [],
      tryNow: [],
      avoid: [],
      upIf: [],
      downIf: [],
      forAsker: "엄마께: 한 줄",
    };
    const x = buildShareText({ ...base, redFlag: true, answer: nb, level: null });
    expect(x.split("\n")[0]).toBe("🚨 위급 신호예요. 앱에서 안내를 확인해요.");
    expect(x).not.toContain("단계");
  });

  it("각 이모지 머리 앞에는 빈 줄이 있다(구분선 바로 뒤는 제외)", () => {
    const lines = buildShareText({ ...base, mode: "full" }).split("\n");
    const headers = ["📊", "📌", "✅", "❌", "👀", "⬆️", "📖", "🔎", "🙋", "ℹ️"];
    for (const [i, l] of lines.entries()) {
      if (!headers.some((h) => l.startsWith(h))) continue;
      const prev = lines[i - 1];
      expect(prev === "" || prev === "━━━━━━━━━━", l).toBe(true);
    }
    // 연락처는 - 줄
    expect(lines).toContain("- 체중이 줄면 소아과에 물어봐요");
  });

  it("clip: 이모지·합자가 반으로 잘리지 않는다", () => {
    const fam = "👨‍👩‍👧‍👦";
    const out = clip(fam.repeat(10), 20);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(20);
    const body = out.slice(0, -1);
    expect(body.length % fam.length).toBe(0);
    expect(body === fam.repeat(body.length / fam.length)).toBe(true);
    expect(clip("짧아요", 10)).toBe("짧아요");
    expect(monthDay("2020-03-05")).toBe("3월 5일");
  });

  it("아주 긴 구역을 자르더라도 끝의 구분선과 링크 줄은 남는다", () => {
    const x = buildShareText({ ...base, answer: { ...answer, levelReason: "가".repeat(3500) } });
    expect(x.length).toBeLessThanOrEqual(SHARE_MAX);
    const lines = x.split("\n");
    expect(lines.at(-2)).toBe("━━━━━━━━━━");
    expect(lines.at(-1)).toBe("앱에서 보기: https://app.example.test/ask/12 (가족 PIN 필요)");
  });

  it("길이 상한 3,000자: 긴 답도 넘지 않고 링크 줄은 남는다", () => {
    const long: Answer = {
      ...answer,
      levelReason: "가".repeat(220),
      tryNow: Array.from({ length: 3 }, () => ({
        action: "나".repeat(160),
        say: "다".repeat(80),
        basis: "일반 권고",
      })),
      avoid: ["라".repeat(100), "라".repeat(100), "라".repeat(100)],
      evidence: Array.from({ length: 3 }, () => ({ ref: "SYN-IV-01", point: "마".repeat(200) })),
      fromRecords: Array.from({ length: 4 }, () => ({
        date: "2020-03-02",
        what: "바".repeat(140),
        link: "사".repeat(80),
        source: "알림장" as const,
      })),
      limits: "아".repeat(160),
    };
    for (const mode of ["summary", "full"] as const) {
      const x = buildShareText({ ...base, body: "질".repeat(1000), answer: long, mode });
      expect(x.length, mode).toBeLessThanOrEqual(SHARE_MAX);
      expect(x.split("\n").at(-1)).toBe(
        "앱에서 보기: https://app.example.test/ask/12 (가족 PIN 필요)",
      );
      expect(x).toContain("✅ 지금 해 볼 것");
    }
  });
});

describe("길이 초과 시 줄이는 순서(질문 400자 → 선택 구역 → 상담은 마지막)", () => {
  const sec = (over: Partial<Answer>): Answer => ({ ...answer, ...over });
  const longUpIf = ["소아과에 물어봐요"];
  it("질문 글을 먼저 400자로 줄이고, 그것만으로 충분하면 구역은 그대로", () => {
    const x = buildShareText({
      ...base,
      body: "질".repeat(2900),
      answer: sec({ upIf: longUpIf }),
    });
    expect(x.length).toBeLessThanOrEqual(SHARE_MAX);
    expect(x).toContain("질".repeat(399) + "…");
    for (const h of ["❌ 피할 것", "👀 지켜볼 것", "⬆️ 이럴 땐 상담"]) expect(x).toContain(h);
  });

  it("그래도 길면 자세히 구역 → 지켜볼 것 → 피할 것 순으로 빼고, 상담은 마지막까지 남는다", () => {
    let sawContactOnly = false;
    for (let n = 2700; n <= 2800; n += 1) {
      const x = buildShareText({
        ...base,
        answer: sec({ levelReason: "가".repeat(n), upIf: longUpIf }),
      });
      expect(x.length, String(n)).toBeLessThanOrEqual(SHARE_MAX);
      const has = (h: string) => x.includes(h);
      // 지켜볼 것이 남았다면 피할 것도, 피할 것이 남았다면 상담도 남아 있다(빠지는 순서의 거꾸로)
      if (has("👀 지켜볼 것")) expect(has("❌ 피할 것"), String(n)).toBe(true);
      if (has("❌ 피할 것")) expect(has("⬆️ 이럴 땐 상담"), String(n)).toBe(true);
      expect(has("✅ 지금 해 볼 것"), String(n)).toBe(true);
      if (has("⬆️ 이럴 땐 상담") && !has("❌ 피할 것") && !has("👀 지켜볼 것"))
        sawContactOnly = true;
    }
    // 지켜볼 것·피할 것이 다 빠진 뒤에도 상담이 남는 구간이 있다
    expect(sawContactOnly).toBe(true);
  });
});

describe("근거 줄의 저장된 앞머리", () => {
  it("공유 글에는 꼬리표가 없어 지금 말로 바꾼다", () => {
    const evidence = [{ ref: "SYN-IV-01", point: "확인 전 자료: 확인 전 자료: 합성 근거" }];
    const t = buildShareText({ ...base, mode: "full", answer: { ...answer, evidence } });
    expect(t).toContain("- 답할 때 관리자가 확인하지 않은 자료: 합성 근거");
    expect(t).not.toContain("확인 전");
  });
});

describe("되살아난 full 자료(T-U3)", () => {
  it("답할 때 확인 전이었다는 말과 이용 조건 글이 함께 나간다", () => {
    const t = buildShareText({
      ...base,
      mode: "full",
      answer: {
        ...answer,
        evidence: [{ ref: "SYN-N-01", point: "확인 전 자료: 합성 새 내용" }],
        sources: [
          {
            ref: "SYN-N-01",
            mode: "full",
            status: "unconfirmed",
            org: "합성 기관",
            url: "https://www.cdc.gov/synthetic/found",
            quote: "Synthetic found line.",
            license: "합성 이용 조건 글",
          },
        ],
      },
    });
    expect(t).toContain(
      "- 답할 때 관리자가 확인하지 않은 자료: 합성 새 내용 https://www.cdc.gov/synthetic/found\n  합성 이용 조건 글",
    );
  });
});
