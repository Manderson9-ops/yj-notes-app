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
