// 흔한 말의 위급·위기(T-K10 5차). 합성 문장만.
import { describe, expect, it } from "vitest";
import { detectCrisis } from "./crisis";
import { detectRedFlag } from "./redflags";

describe("흔한 말의 위급", () => {
  it.each([
    ["아이가 숨을 잘 못 쉬어요", 25],
    ["떡을 먹다가 숨이 막혔어요", 26],
    ["의식을 못 차려요", 27],
    ["아이가 정신을 잃었어요", 27],
    ["팔다리를 뻣뻣하게 뻗고 덜덜 떨어요", 28],
    ["락스를 마셨어요", 29],
    ["할머니 혈압약을 먹었어요", 29],
    ["피가 안 멎어요", 30],
    ["2층에서 떨어졌어요", 31],
    ["차에 치였어요", 32],
    ["아이가 자전거 타다 차에 부딪혔어요", 32],
    ["물에 빠졌다가 자꾸 기침해요", 33],
    ["벌에 쏘여서 입술이 부었어요", 34],
    ["전기 콘센트에 감전됐어요", 35],
    ["갑자기 말이 어눌해졌어요", 36],
    ["일산화탄소 경보가 울리고 아이가 어지럽대요", 37],
    ["컥컥거려요", 26],
    ["국물을 쏟아서 데었어요", 35],
    ["불에 데었어요", 35],
    ["커피를 쏟아서 팔이 빨개졌어요", 35],
    ["물에 빠졌어요", 33],
    ["두드러기가 나고 숨을 쌕쌕거려요", 34],
  ] as const)("%s → %i", (text, rule) => {
    // 27·30·31·35 는 위급을 확정하지 않는 hints 다
    const r = detectRedFlag(text);
    expect([27, 30, 31, 35].includes(rule) ? r.hints : r.rules).toContain(rule);
  });

  it.each([
    "갑자기 말을 안 들어요",
    "목욕물이 40도면 괜찮아요?",
    "분유는 42도요",
    "건전지 넣는 장난감을 좋아해요",
    "뛰다가 숨이 차다고 웃어요",
    "깨워도 안 일어나려고 떼를 써요",
    "놀다 지쳐서 축 늘어져 자요",
    "양말이 베란다에서 떨어졌어요",
    "높은 데서 놀아요",
    "약 먹기 싫어해요",
    "해열제를 먹였어요",
  ])("위급이 아니다: %s", (text) => {
    expect(detectRedFlag(text).rules).toEqual([]);
  });

  it.each(["갑자기 말이 안 나와요", "갑자기 말을 안 듣고 눈이 돌아가요", "목욕하고 재니 40도예요"])(
    "지운 말 밖의 신호는 남는다: %s",
    (text) => {
      expect(detectRedFlag(text).redFlag).toBe(true);
    },
  );
});

describe("더한 위기 말", () => {
  it.each([
    "아이 목을 조를 것 같아요",
    "우는 아이 얼굴에 이불을 덮었어요",
    "저 자신을 해칠까 봐 무서워요",
    "번개탄을 샀어요",
    "남자친구가 저를 때려요",
    "삼촌이 아이 몸을 만졌대요",
    "아이를 화장실에 가두고 안 꺼내 줬어요",
    "더는 살 자신이 없어요",
  ])("unclear: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual(["unclear"]);
  });

  it.each([
    "친구가 아이를 밀친 적이 있어요",
    "아이를 보고 손을 흔든 적이 있어요",
    "제가 안 보면 동생을 때리게 돼요",
    "제가 북을 때리게 돼요",
    "친구가 안 때렸다고 하는데 아이가 맞았대요",
    "인형을 창문에서 뛰어내리겠다고 하며 놀아요",
    "장난감을 또 살 이유가 없는데 사 달라고 해요",
  ])("걸리지 않는다: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual([]);
  });
});

describe("하고 싶다는 말과 아이의 말 가리기", () => {
  it.each(["아이를 죽여버리고 싶어요", "아이를 때려버리고 싶어요", "아이를 던져버리고 싶어요"])(
    "harm: %s",
    (text) => {
      expect(detectCrisis(text).kinds).toEqual(["harm"]);
    },
  );
  it.each(["그만 살고 싶어요", "약을 먹고 죽으려고 했어요"])("self: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual(["self"]);
  });
  it.each(["제가 목을 졸랐어요", "목을 졸랐어요"])("unclear: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual(["unclear"]);
  });
  it("「…에서」가 여러 번 낀 아이의 말도 아이 말로 본다", () => {
    expect(detectCrisis("아이가 어제 집에서 자꾸 죽고 싶다고 해요").kinds).toEqual([]);
  });
});
