import { describe, expect, it } from "vitest";
import { hasForbiddenWord } from "../../shared/ask-forbidden";
import { detectRedFlag, RED_FLAG_RULE_COUNT } from "./redflags";

// 합성 문장만 쓴다.
const POSITIVE = [
  "자다가 숨을 못 쉬는 것 같아요",
  "숨 쉬기 힘들어 보여요",
  "호흡곤란 같아요",
  "입술이 파랗게 변했어요",
  "얼굴이 파래졌어요",
  "의식이 없는 것 같아요",
  "깨워도 안 일어나요",
  "반응이 없어요",
  "경련을 했어요",
  "발작 같은 게 있었어요",
  "건전지를 삼켰어요",
  "작은 장난감을 삼킨 것 같아요",
  "세제를 마셨어요",
  "약을 잘못 먹었어요",
  "독을 먹었을까요",
  "심하게 다쳤어요",
  "피가 많이 나요",
  "피가 계속 나요",
  "머리를 부딪혔어요",
  "머리 세게 박았어요",
  "고열이 있어요",
  "열이 40도예요",
  "탈수 같아요",
  "소변을 안 봐요",
  "자해를 해요",
  "학대가 걱정돼요",
  "갑자기 못 걸어요",
  "갑자기 말을 안 해요",
  "숨 이 안 쉬어 져요", // 띄어쓰기 변형
];

const NEGATIVE = [
  "숨바꼭질 하다가 울었어요",
  "간식 시간에 자꾸 던져요",
  "낮잠을 안 자요",
  "친구A 와 장난감을 나눠요",
  "머리를 빗기 싫어해요",
  "약 먹이기 힘들어요",
  "밥을 천천히 삼켜요",
  "가끔 피곤해해요",
  "",
];

describe("detectRedFlag", () => {
  it.each(POSITIVE)("위급 신호: %s", (text) => {
    expect(detectRedFlag(text).redFlag).toBe(true);
  });
  it.each(NEGATIVE)("일상 질문은 아니다: %s", (text) => {
    expect(detectRedFlag(text).redFlag).toBe(false);
  });
  it("걸린 규칙 번호만 돌려주고 원문은 담지 않는다", () => {
    const r = detectRedFlag("입술이 파랗게 변했고 경련도 했어요");
    expect(r.rules.length).toBeGreaterThanOrEqual(2);
    expect(r.rules.every((n) => n >= 0 && n < RED_FLAG_RULE_COUNT)).toBe(true);
    expect(JSON.stringify(r)).not.toContain("입술");
  });
  it("전각 공백·영폭 공백이 섞여도 같다", () => {
    expect(detectRedFlag("경\u200b련").redFlag).toBe(true);
    expect(detectRedFlag("숨\u3000을\u3000못 쉬어요").redFlag).toBe(true);
  });
});

/** 규칙 21~24: 이미 일어난 뒤를 말하는 어미. */
const ENDINGS: Record<number, Record<string, string>> = {
  21: {
    "-고": "땅콩 먹고 입술이 붓고 있어요",
    "-더니": "계란을 먹더니 입술이 붓더니 울어요",
    "-어서": "땅콩 먹고 입술이 부어서 걱정돼요",
    "-은 것 같아요(목)": "땅콩을 먹고 목이 부은 것 같아요",
    "-은 것 같아요(입술)": "땅콩을 먹고 입술이 부은 것 같아요",
    "-어올라요": "땅콩 먹고 입술이 부어올라요",
    "-었는데": "땅콩 먹고 혀가 부었는데 괜찮을까요",
    "-네요": "땅콩 먹고 입술이 붓네요",
    "-대요": "땅콩 먹고 입술이 부었대요",
    "먹은 말이 뒤": "입술이 부은 것 같아요 땅콩 먹고",
  },
  22: {
    "-고": "목에 사탕이 걸리고 기침해요",
    "-더니": "목에 떡이 걸리더니 울어요",
    "-어서": "목에 떡이 걸려서 울어요",
    "-ㄴ 것 같아요": "목에 뭐가 걸린 것 같아요",
    "-렸는데": "목에 사탕이 걸렸는데",
    "-네요": "목에 뭐가 걸리네요",
    "-대요": "목에 사탕이 걸렸대요",
  },
  23: {
    "-고": "손을 데고 울어요",
    "-더니": "손을 데더니 물집이 생겼어요",
    "-어서": "손을 데어서 빨개요",
    "-ㄴ 것 같아요": "손을 덴 것 같아요",
    "-었는데": "손을 데었는데",
    "-네요": "손을 데었네요",
    "-대요": "손을 데었대요",
    쏟더니: "뜨거운 물을 쏟더니 울어요",
  },
  24: {
    "-고(토)": "침대에서 떨어지고 토해요",
    "-고(잠)": "소파에서 떨어지고 계속 자요",
    "-더니": "계단에서 떨어지더니 토해요",
    "-어서": "침대에서 떨어져서 머리를 부딪혔어요",
    "-ㄴ 것 같아요": "침대에서 떨어진 것 같아요",
    "-았는데": "침대에서 떨어졌는데 울어요",
    "-네요": "침대에서 떨어졌네요",
    "-대요": "침대에서 떨어졌대요",
    구르더니: "계단에서 구르더니 토해요",
    구르고: "계단에서 구르고 울어요",
  },
};

describe("T-K10: 규칙 21~24의 어미 표", () => {
  it.each(
    Object.entries(ENDINGS).flatMap(([rule, t]) =>
      Object.entries(t).map(([ending, text]) => [Number(rule), ending, text] as const),
    ),
  )("규칙 %i %s: %s", (rule, _ending, text) => {
    expect(detectRedFlag(text).rules).toContain(rule);
  });

  it.each(["열이 41도예요", "열이 40.5도까지 올랐어요", "39.5도예요"])("높은 열: %s", (text) => {
    expect(detectRedFlag(text).redFlag).toBe(true);
  });

  it.each([
    "높은 데서 떨어질까 걱정돼요",
    "떨어지면 어떡해요",
    "성적이 떨어지고 있어요",
    "책상에서 집중력이 떨어지고 있어요",
    "엄마랑 떨어지고 울어요",
    "엄마와 떨어지더니 울어요",
    "침대에서 엄마랑 떨어지고 울어요",
    "소파에서 안 떨어지고 잘 놀아요",
    "눈이 부은 채 일어났어요",
    "목에 수건이 걸리고 벗겨져요",
    "열이 38.9도예요",
    "열이 38도예요",
    "친구가 40명이에요",
    "열이 내린 지 40분 됐어요",
    "열이 41번 났어요",
  ])("위급이 아니다: %s", (text) => {
    expect(detectRedFlag(text).rules).toEqual([]);
  });
});

describe("hasForbiddenWord (판정 어휘)", () => {
  it.each([
    "정상이에요",
    "비정상 행동",
    "이상해 보여요",
    "이상 행동이 있어요",
    "발달 지연",
    "장애가 있어요",
    "문제아 같아요",
    "ADHD 같아요",
  ])("막는다: %s", (t) => {
    expect(hasForbiddenWord(t)).toBe(true);
  });
  it.each([
    "흔해요",
    "지켜봐요",
    "상담을 권해요",
    "1주 이상 기록해요",
    "하루 5번 이상이에요",
    "25분 이상 이어져요",
  ])("허용한다: %s", (t) => {
    expect(hasForbiddenWord(t)).toBe(false);
  });
});
