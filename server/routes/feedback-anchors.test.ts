// 짚을 곳 등록표(shared/feedback-anchors.ts)와 context 걸러내기 단위 시험. 합성 값만.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FEEDBACK_ANCHORS, isKnownAnchor } from "../../shared/feedback-anchors";
import { hasForbiddenWord } from "../../shared/ask-forbidden";
import {
  ELEMENT_ID_RE,
  FEEDBACK_ANCHOR_ID_MAX,
  FEEDBACK_THEMES,
  SCREEN_ID_RE,
  isAnchorIdFormat,
} from "../../shared/feedback-enums";
import { FeedbackContextSchema, sanitizeContext } from "../../shared/feedback-schema";

const ROOT = resolve(import.meta.dirname, "../..");

describe("등록표", () => {
  it("점 없는 화면 아이디는 docs/06 §2-4 라우트 표의 15개와 shell 이다(common 단독은 없다)", () => {
    const screens = Object.keys(FEEDBACK_ANCHORS).filter((id) => !id.includes("."));
    expect(screens.sort()).toEqual(
      [
        "home",
        "milestones",
        "milestones-summary",
        "logs",
        "logs-edit",
        "notes",
        "note",
        "ask",
        "ask-detail",
        "library",
        "doc",
        "checkups",
        "growth",
        "settings",
        "design",
        "shell",
      ].sort(),
    );
    expect(isKnownAnchor("common")).toBe(false);
    // 요소 아이디의 첫 마디는 화면 아이디나 common 이다(T-FB2 구현 PR 이 요소 아이디를 더했다)
    for (const id of Object.keys(FEEDBACK_ANCHORS).filter((k) => k.includes("."))) {
      const head = id.split(".")[0] ?? "";
      expect(head === "common" || screens.includes(head), id).toBe(true);
    }
  });

  it("아이디는 형식에 맞고, label 은 20자 이하·판정 어휘 없음, src 는 실제 파일", () => {
    for (const [id, a] of Object.entries(FEEDBACK_ANCHORS)) {
      expect(isAnchorIdFormat(id), id).toBe(true);
      expect(a.label.length, id).toBeGreaterThan(0);
      expect(a.label.length, id).toBeLessThanOrEqual(20);
      expect(hasForbiddenWord(a.label), id).toBe(false);
      expect(existsSync(resolve(ROOT, a.src)), `${id} → ${a.src}`).toBe(true);
    }
  });

  it("상속 키는 아는 아이디가 아니다", () => {
    for (const id of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(isKnownAnchor(id), id).toBe(false);
    }
    expect(isKnownAnchor("home")).toBe(true);
    expect(isKnownAnchor("Home")).toBe(false);
  });

  it("도구가 node 로 직접 읽는 shared 파일에는 상대 import 가 없다", () => {
    for (const f of ["shared/feedback-anchors.ts", "shared/feedback-enums.ts"]) {
      const text = readFileSync(resolve(ROOT, f), "utf8");
      expect(text, f).not.toMatch(/\b(?:import|export)\b[^;]*\bfrom\s+["']\.{1,2}\//);
      expect(text, f).not.toMatch(/\bimport\s*\(/);
    }
  });
});

describe("아이디 형식", () => {
  it("화면 아이디: 소문자로 시작, 24자 이하, 점 없음", () => {
    for (const ok of ["home", "logs-edit", "a", "a".repeat(24), "x1-2"]) {
      expect(SCREEN_ID_RE.test(ok), ok).toBe(true);
    }
    for (const bad of ["", "Home", "1a", "-a", "a".repeat(25), "a.b", "a_b", "a b", "한글"]) {
      expect(SCREEN_ID_RE.test(bad), bad).toBe(false);
    }
  });

  it("요소 아이디: 첫 마디는 화면 아이디, 점 1~4개, 124자 이하", () => {
    for (const ok of ["shell.header.feedback", "home.notices.card", "a.b", "a.1-2.c.d.e"]) {
      expect(ELEMENT_ID_RE.test(ok), ok).toBe(true);
    }
    for (const bad of [
      "home",
      "a.",
      ".a",
      "a..b",
      "A.b",
      "a.B",
      "a.b.c.d.e.f",
      "a." + "b".repeat(25),
    ]) {
      expect(ELEMENT_ID_RE.test(bad), bad).toBe(false);
    }
    const longest = ["a".repeat(24), ...Array.from({ length: 4 }, () => "b".repeat(24))].join(".");
    expect(longest).toHaveLength(FEEDBACK_ANCHOR_ID_MAX);
    expect(isAnchorIdFormat(longest)).toBe(true);
    expect(isAnchorIdFormat(`${longest}b`)).toBe(false);
  });
});

describe("sanitizeContext", () => {
  const base = FeedbackContextSchema.parse({
    anchorId: "home",
    trail: ["shell"],
    itemIndex: 3,
    theme: FEEDBACK_THEMES[0],
    scheme: "light",
    contrast: false,
    largeText: true,
    viewportH: 700,
  });

  it("아는 아이디는 그대로, 값 칸은 그대로 넘긴다", () => {
    expect(sanitizeContext(base)).toEqual({ ...base, dropped: 0 });
  });

  it("모르는 짚은 아이디는 null, 모르는 조상은 빼고, 버린 개수를 센다(값은 남기지 않는다)", () => {
    const r = sanitizeContext({ ...base, anchorId: "zzz.q", trail: ["x", "shell", "y", "home"] });
    expect(r.anchorId).toBeNull();
    expect(r.trail).toEqual(["shell", "home"]);
    expect(r.dropped).toBe(3);
    expect(JSON.stringify(r)).not.toMatch(/zzz|"x"|"y"/);
  });

  it("짚은 아이디를 버리면 itemIndex 도 null, 아는 아이디면 그대로", () => {
    expect(base.itemIndex).toBe(3);
    expect(sanitizeContext({ ...base, anchorId: "zzz.q" })).toMatchObject({
      anchorId: null,
      itemIndex: null,
      dropped: 1,
    });
    expect(sanitizeContext({ ...base, anchorId: "constructor" }).itemIndex).toBeNull();
    expect(sanitizeContext(base).itemIndex).toBe(3);
  });

  it("anchorId·itemIndex 가 없으면 null, 버린 것은 0", () => {
    const noAnchor = FeedbackContextSchema.parse({
      ...base,
      trail: [],
      anchorId: undefined,
      itemIndex: undefined,
    });
    expect(sanitizeContext(noAnchor)).toMatchObject({
      anchorId: null,
      itemIndex: null,
      dropped: 0,
    });
  });
});
