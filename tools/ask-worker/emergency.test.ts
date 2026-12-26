// 위급 규칙 → 응급 절(T-K10 5차). 막힌 정황이 없는 숨 신호에는 목 걸림 처치를 붙이지 않는다.
import { describe, expect, it } from "vitest";
import { detectRedFlag, RED_FLAG_RULE_COUNT } from "../../server/ask/redflags.ts";
import { buildEmergencySection, loadEmergencyMd, sectionsForRules } from "./emergency.ts";

const md = loadEmergencyMd();
const build = (text: string) => buildEmergencySection(md, detectRedFlag(text).rules);

describe("응급 절 고르기", () => {
  it.each(["아이가 숨을 잘 못 쉬어요", "입술이 파래요", "물에 빠졌어요"])(
    "일반 응급 안내만: %s",
    (text) => {
      const em = build(text);
      expect(em.sections).toEqual([]);
      expect(em.refs).toEqual([]);
      expect(em.text).toContain("## 일반 응급 안내");
      expect(em.text).toContain("119");
    },
  );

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
