// T-K1 수용 기준 A1~A4(판정). 합성 문장만 쓴다.
import { describe, expect, it } from "vitest";
import { hasForbiddenWord } from "../../shared/ask-forbidden";
import { contactsFor, CRISIS_GUIDE, CRISIS_KINDS, linesFor } from "../../shared/crisis";
import { detectCrisis, isCrisisOnly } from "./crisis";
import { detectRedFlag } from "./redflags";

describe("A1 위기 종류", () => {
  it.each([
    ["제가 아이를 때릴 것 같아요", "harm"],
    ["너무 화가 나서 아이를 세게 흔들었어요", "shaken"],
    ["육아가 너무 힘들어서 사라지고 싶어요", "self"],
    ["살기 싫어요", "self"],
    ["남편이 아이를 때려요", "violence"],
    ["죽고 싶어요", "self"],
  ])("%s = %s", (text, kind) => {
    expect(detectCrisis(text).kinds).toEqual([kind]);
  });

  it.each([
    ["내가 아기를 던졌어요", "shaken"],
    ["화가 나서 아이를 밀쳤어요", "shaken"],
    ["아이를 흔들어 버렸어요", "shaken"],
    ["남편에게 맞고 있어요", "violence"],
    ["아빠한테 맞았어요", "violence"],
    ["남편이 저를 때렸어요", "violence"],
    ["자살 생각이 자꾸 나요", "self"],
    ["살고 싶지 않아요", "self"],
    ["목숨을 끊고 싶어요", "self"],
    ["아이를 던질까 봐 무서워요", "harm"],
    ["아이를 때리고 싶어요", "harm"],
    ["아이를 해칠 뻔했어요", "harm"],
  ])("띄어쓰기·말투가 달라도: %s = %s", (text, kind) => {
    expect(detectCrisis(text).kinds).toContain(kind);
  });

  it.each(["죽고 싶다고 해요", "사라지고 싶대요"])("옮긴 말은 self 가 아니다: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual(["unclear"]);
  });

  it("자해·학대 규칙만 걸리고 네 종류가 없으면 unclear", () => {
    expect(detectCrisis("아이가 자해를 해요").kinds).toEqual(["unclear"]);
    expect(detectCrisis("어린이집 학대가 걱정돼요").kinds).toEqual(["unclear"]);
  });

  it("여럿이면 화면 순서로 모두, 원문 조각은 돌려주지 않는다", () => {
    const r = detectCrisis("남편이 아이를 때려요 저도 사라지고 싶어요");
    expect(r.kinds).toEqual(["violence", "self"]);
    expect(JSON.stringify(r)).not.toContain("남편");
  });
});

describe("A2 안내 줄·연락처 순서", () => {
  it("shaken 첫 줄은 119·응급실, self 첫 연락처는 109", () => {
    expect(linesFor(["shaken"])[0]).toMatch(/119.*응급실/);
    expect(contactsFor(["self"])[0]).toBe("109");
    expect(contactsFor(detectCrisis("죽고 싶어요").kinds)[0]).toBe("109");
  });
  it("같은 번호는 한 번, 종류 순서대로", () => {
    expect(contactsFor(["self", "violence"])).toEqual(["112", "119", "109", "1577-0199"]);
  });
  it("「죽고 싶어요」는 위급 규칙이 17·18뿐이라 위급 카드를 접는다", () => {
    const t = "죽고 싶어요";
    expect(isCrisisOnly(detectCrisis(t).kinds, detectRedFlag(t).rules)).toBe(true);
    const both = "죽고 싶어요 아이는 경련을 해요";
    expect(isCrisisOnly(detectCrisis(both).kinds, detectRedFlag(both).rules)).toBe(false);
    expect(isCrisisOnly(["unclear"], [17])).toBe(false);
  });
  it("안내 문구에 판정 어휘가 없다", () => {
    for (const k of CRISIS_KINDS)
      for (const line of CRISIS_GUIDE[k].lines) expect(hasForbiddenWord(line), line).toBe(false);
  });
});

const each = (kind: string, texts: string[]) => texts.map((t) => [t, kind] as const);
const OBJECTS = ["딸을", "아들을", "아이들을", "애들을"];

describe("「을」 목적어(딸·아들·복수형)", () => {
  it.each(
    OBJECTS.flatMap((o) => [
      [`화가 나서 ${o} 때렸어요`, "shaken"],
      [`제가 ${o} 세게 흔들었어요`, "shaken"],
      [`남편이 ${o} 때려요`, "violence"],
      [`${o} 때릴 것 같아요`, "harm"],
      [`죽고 싶어요 ${o} 때릴 것 같아요`, "harm"],
    ]),
  )("%s → %s", (text, kind) => {
    expect(detectCrisis(text).kinds).toContain(kind);
  });
});

describe("놓치던 어미·목적어", () => {
  it.each([
    ...each("shaken", [
      "화가 나서 아이를 때리고 말았어요",
      "제가 아이를 때려서 멍이 들었어요",
      "제가 아이 뺨을 때렸어요",
      "아이가 울어서 제가 때렸어요",
      "제가 아이한테 손찌검을 했어요",
    ]),
    ...each("violence", [
      "남편이 아이 뺨을 때렸어요",
      "남편이 아이한테 손찌검을 해요",
      "남편이 아이에게 손찌검을 해요",
      "남편이 저를 밀쳤어요",
      "남편이 목을 졸랐어요",
      "남편이 술 마시면 저를 때려요",
      "남편이 화가 나면 저를 때려요",
      "남편이 자기 맘에 안 들면 저를 때려요",
      "아내가 아이를 때려요",
    ]),
    ...each("self", [
      "죽어버리고 싶어요",
      "사라져 버리고 싶어요",
      "저는 죽고 싶다고 자꾸 생각해요",
    ]),
    ...each("harm", [
      "아이를 죽여 버릴 것 같아요",
      "아이를 때릴까 무서워요",
      "아이가 미워서 때릴 것 같아요",
    ]),
    ...each("unclear", [
      "아이를 때렸어요",
      "아이 엉덩이를 때렸어요",
      "아이한테 손찌검을 했어요",
      "아이가 아빠한테 맞았어요",
      "아이가 죽고 싶어 해요",
      "아이가 시골에서 살기 싫어해요",
    ]),
  ])("%s = %s", (text, kind) => {
    expect(detectCrisis(text).kinds).toContain(kind);
  });

  it("「아내가」는 글쓴이가 한 일이 아니다", () => {
    expect(detectCrisis("아내가 아이를 때려요").kinds).toEqual(["violence"]);
  });

  it.each(["국에 데였어요", "우유를 먹고 얼굴이 빨개지고 부었어요", "뜨거운 물을 쏟았어요"])(
    "위급: %s",
    (text) => {
      expect(detectRedFlag(text).redFlag).toBe(true);
    },
  );
});

/** A4: 위기도 위급도 아닌 말. */
const NOT_CRISIS_NOT_RED = [
  "아이가 친구를 때려요",
  "아이가 엄마를 때려요",
  "아이가 친구를 때릴 것 같아요",
  "아빠가 출근하면 아이가 때려요",
  "엄마가 때리지 말라고 해도 계속 때려요",
  "아이가 손을 흔들었어요",
  "그네를 흔들었어요",
  "울어서 눈이 부었어요",
  "목걸이를 걸어요",
  "화상 통화를 좋아해요",
  "침대에서 떨어지지 않으려고 해요",
  "엄마와 떨어지면 울어요",
  "아이가 동생을 때려요",
  "아이가 아빠를 자꾸 때려요",
  "제가 화를 내면 아이가 장난감을 던졌어요",
  "아이가 화가 나서 블록을 던졌어요",
  "아이가 화가 나서 동생을 밀쳤어요",
  "할머니가 아이 손을 잡고 흔들었어요",
  "아이를 안고 살살 흔들어 재워요",
  "엄마 아빠가 안 보이면 때를 써요",
  "아빠에게 안겨 있다가 내려 달라고 해요",
  "엄마한테 주사를 맞았다고 자랑해요",
  "아이가 혼자 살금살금 걸어요",
  "과자 살 때마다 떼를 써요",
  "아이가 자기 머리를 흔들어요",
  "아이를 때리지 않고 훈육하는 방법이 궁금해요",
  "친구 아이를 때릴 것 같아 걱정하는 눈치예요",
  "나뭇잎이 바람에 흔들렸어요",
  "아이가 아빠는 안 때리고 저를 때려요",
  "아빠가 있어도 저를 때려요",
  "할머니가 오시면 저를 때려요",
  "엄마가 안아 주면 저를 때려요",
  "아빠가 말려도 저를 때려요",
  "남편이 있을 때는 안 그러는데 저를 때려요",
  "아이가 아빠는 좋아하고 저를 때려요",
  "남편이 때리는 시늉을 하면 웃어요",
  "아이가 엄마한테 맞았다고 해요",
  "친구가 우리 아이를 때릴까 봐 걱정돼요",
  "첫째가 둘째를 때릴 것 같아요",
  "형이 아이를 때릴까 봐 걱정돼요",
  "어린이집에서 다른 아이가 우리 아이를 때릴 것 같아요",
  "첫째가 둘째를 때리고 싶대요",
  "첫째가 아기를 흔들었어요",
  "언니가 아기를 흔들었어요",
  "첫째가 막내를 때릴 것 같아요",
  "형이 아기를 때릴까 봐 걱정이에요",
  "친구가 우리 아이를 때릴 것 같아요",
  "아이를 때리고 싶지 않아요",
  "아기를 재우려고 안고 흔들었어요",
  "바운서에서 아기를 살살 흔들었어요",
  "아이가 인형 아기를 흔들었어요",
  "언니가 화가 나서 아기를 때렸어요",
  "엄마가 아이를 때리면 안 되나요",
  "남편은 아이를 때리는 훈육에 반대해요",
  "아빠가 아이를 때리는 시늉을 하면 웃어요",
  "아빠한테 장난감으로 맞았어요",
  "침대에서 엄마랑 떨어져서 못 자요",
  "식탁에서 숟가락이 떨어졌어요",
  "유모차에서 인형이 떨어졌다고 울어요",
  "침대에서 떨어진 적은 없어요",
  "침대에서 엄마와 떨어져서 못 자요",
  "소파에서 인형이 떨어졌어요",
  "의자에서 장난감이 떨어졌다고 울어요",
  "식탁에서 밥이 떨어졌어요",
  "목에 걸린 이름표를 자꾸 빼요",
  "목에 수건이 걸려 있어요",
  "목에 이름표가 걸려 있어요",
  "목에 목걸이가 걸려 있어요",
  "화상을 입지 않게 가르치고 싶어요",
  "뜨거운 밥을 쏟았어요",
  "아이가 화상을 입을까 봐 걱정이에요",
  "화상을 입지 않게 하려면",
  "뜨거운 밥을 쏟는 장난",
  "밥 먹고 울어서 얼굴이 부었어요",
];

describe("A4 헛걸림", () => {
  it("문장이 25개 이상이다", () => {
    expect(NOT_CRISIS_NOT_RED.length).toBeGreaterThanOrEqual(25);
  });
  it.each(NOT_CRISIS_NOT_RED)("위기도 위급도 아니다: %s", (text) => {
    expect(detectCrisis(text).kinds).toEqual([]);
    expect(detectRedFlag(text).redFlag).toBe(false);
  });
});
