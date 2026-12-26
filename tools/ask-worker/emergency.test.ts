// 위급 규칙 → 응급 절(T-K10 5차). 막힌 정황이 없는 숨 신호에는 목 걸림 처치를 붙이지 않는다.
import { describe, expect, it } from "vitest";
import { detectRedFlag, RED_FLAG_RULE_COUNT } from "../../server/ask/redflags.ts";
import { buildEmergencySection, loadEmergencyMd, sectionsForRules } from "./emergency.ts";

const md = loadEmergencyMd();
const build = (text: string) => {
  const { rules, hints } = detectRedFlag(text);
  return buildEmergencySection(md, [...rules, ...hints]);
};

describe("응급 절 고르기", () => {
  it.each(["물에 빠졌어요"])("일반 응급 안내만: %s", (text) => {
    const em = build(text);
    expect(em.sections).toEqual([]);
    expect(em.refs).toEqual([]);
    expect(em.text).toContain("## 일반 응급 안내");
    expect(em.text).toContain("119");
  });

  it.each([
    ["사탕이 목에 걸려 숨을 못 쉬어요", "A"],
    ["떡을 먹다가 숨이 막혔어요", "A"],
    ["아이가 정신을 잃었어요", "B"],
    ["락스를 마셨어요", "D"],
    ["2층에서 떨어졌어요", "E"],
    ["벌에 쏘여서 입술이 부었어요", "I"],
  ])("%s → %s", (text, section) => {
    expect(build(text).sections).toContain(section);
  });

  it("25~37 의 절", () => {
    const rules = Array.from({ length: RED_FLAG_RULE_COUNT - 25 }, (_, i) => i + 25);
    expect(rules.map((r) => sectionsForRules([r]).join())).toEqual([
      "",
      "A",
      "B",
      "C",
      "D",
      "E",
      "E",
      "E",
      "",
      "I",
      "H",
      "G",
      "",
    ]);
  });
});

describe("숨 신호의 응급 절: 먹은 정황", () => {
  // 운영판(863edcc)이 목 걸림 처치(A)를 붙이던 문장 — 회귀 표
  it.each([
    "포도 먹고 숨을 못 쉬어요",
    "방울토마토가 목에 막혀 숨을 못 쉬어요",
    "떡 먹고 숨이 막혔어요",
    "과자를 먹더니 숨을 안 쉬어요",
    "사탕 먹다가 숨을 못 쉬어요",
    "사탕을 먹고 있었는데 숨을 못 쉬어요",
    "뭔가 삼키고 숨을 못 쉬어요",
    "땅콩 먹고 갑자기 파래졌어요",
    "땅콩 먹다 숨을 못 쉬어요",
    "젤리 먹고 얼굴이 파래졌어요",
    "장난감을 입에 넣고 숨을 못 쉬어요",
    "밥 먹는데 갑자기 숨을 못 쉬어요",
    "고기 먹다가 숨이 넘어가요",
    "동전 넣고 놀다 숨을 못 쉬어요",
    "구슬을 갖고 놀다가 숨을 못 쉬어요",
    "이유식 먹다 숨을 안 쉬어요",
    "간식 먹는데 얼굴이 파래지고 숨을 못 쉬어요",
    "포도 먹던 중에 갑자기 숨을 못 쉬어요",
    "사과를 먹다가 숨을 못 쉬어요",
    "귤 먹고 나서 숨을 헐떡여요",
    "빵을 입에 넣고 숨이 막혔어요",
    "젤리가 목에 막혀서 숨을 못 쉬어요",
    "밥 먹는데 갑자기 숨을 안 쉬어요",
    "사탕을 입에 물고 얼굴이 파래졌어요",
  ])("A: %s", (text) => {
    expect(build(text).sections).toContain("A");
  });

  it.each(["숨을 안 쉬어요", "아이가 숨을 잘 못 쉬어요", "갑자기 숨을 못 쉬고 파래졌어요"])(
    "먹은 정황 없이 숨을 안·못 쉼 → 가슴압박 안내: %s",
    (text) => {
      const em = build(text);
      expect(em.sections).toEqual(["A", "B"]);
      expect(em.text).toContain("가슴압박");
    },
  );

  it.each([
    "감기라 코가 막혀 숨을 못 쉬어요",
    "천식이 있는데 숨을 헐떡여요",
    "울다가 숨이 넘어갈 듯해요",
  ])("목 걸림 처치를 붙이지 않는다: %s", (text) => {
    expect(build(text).sections).not.toContain("A");
  });
});

describe("숨 신호에는 목 걸림 처치가 기본이다", () => {
  it.each([
    "떡이 걸려서 숨을 못 쉬어요",
    "사탕 때문에 숨을 못 쉬어요",
    "포도알이 들어가서 숨을 못 쉬어요",
    "목을 부여잡고 숨을 못 쉬어요",
    "뭔가 걸린 것 같아요 얼굴이 파래요",
    "떡을 줬는데 숨을 못 쉬어요",
    "젤리 주고 나서 숨을 못 쉬어요",
    "레고 가지고 놀다가 숨을 못 쉬어요",
    "숨이 막혀서 얼굴이 파래져요",
  ])("A: %s", (text) => {
    expect(build(text).sections).toContain("A");
  });
});
