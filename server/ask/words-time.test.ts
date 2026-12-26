// 낱말 판정 시간(T-K10 F-5). 화면도 같은 함수를 쓰므로 1,000자 반복 글에서 한 번에 50ms 를 넘지 않아야 한다. 합성 조각만.
import { describe, expect, it } from "vitest";
import { detectCrisis } from "./crisis";
import { detectRedFlag } from "./redflags";

const FRAGMENTS = [
  "나나에서",
  "아이가",
  "남편이",
  "저를",
  "아이를",
  "때려",
  "안때",
  "때린적없",
  "흔들",
  "죽고싶",
  "살기싫",
  "요즘",
  "나",
  "또",
  "자꾸",
  "계속",
  "화가나서",
  "술마시고",
  "에서",
  "떨어",
  "침대에서",
  "계단에서",
  "열이",
  "39",
  "40도",
  "숨",
  "숨을",
  "못",
  "먹고",
  "먹다가",
  "입술",
  "부었",
  "삼켰",
  "세제",
  "약을",
  "피가",
  "머리를",
  "차에",
  "물에",
  "벌에",
  "뜨거운",
  "커피를",
  "쏟",
  "두드러기",
  "갑자기",
  "목에",
  "걸려",
  "같이",
  "함께",
  "뛰어내리",
  "베란다",
  "손이",
  "발을",
  "동동",
  "동생이",
  "친구가",
  "엄마가",
  "선생님이",
  "몸",
  "만졌",
  "극단적",
  "선택",
  "유서",
  "다고",
  "어",
  "ㅠ",
  "!",
  ".",
  "가",
  "이",
  "는",
  " ",
  "남편이아이가",
  "아이가남편이",
  "면",
  "서",
  "니까",
  "아이가울어서",
  "할아버지",
  "최",
  "안",
  "컥",
  "축",
  "늘어",
  "화상",
  "데",
  "눈",
  "개",
  "층",
  "1층에서",
];
const HEADS = ["", "아이가", "남편이", "제가아이를", "침대에서"];
const TAILS = ["", "요죽고싶어요", "때려요", "떨어졌어요"];
const LIMIT_MS = 50;

const once = (text: string): number => {
  const start = performance.now();
  detectCrisis(text);
  detectRedFlag(text);
  return performance.now() - start;
};
/** 다른 시험과 겹쳐 잠깐 느려진 것은 한 번 더 재서 거른다. */
const cost = (text: string): number => {
  const first = once(text);
  return first <= LIMIT_MS ? first : Math.min(first, once(text), once(text));
};

describe("낱말 판정은 반복 입력에서도 빠르다", () => {
  it.each(FRAGMENTS)("%s", (fragment) => {
    const body = fragment.repeat(Math.ceil(1000 / fragment.length));
    for (const head of HEADS)
      for (const tail of TAILS) {
        const text = (head + body).slice(0, 1000 - tail.length) + tail;
        expect(cost(text), `${head}|${fragment}|${tail}`).toBeLessThan(LIMIT_MS);
      }
  });
});
