import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOMAIN_LABELS, GAP_KINDS, TOPIC_DOMAINS } from "../../shared/research-consts.ts";
import { INTERNAL_LABEL } from "./checks.ts";
import { evidenceRows } from "./research-text.ts";
import { refDomain, TOPICS } from "./topics.ts";

const prompt = (name: string) =>
  readFileSync(new URL(`./prompts/${name}`, import.meta.url), "utf8");

describe("주제 사전(T-K2)", () => {
  it("주제 26개가 topics.json+other, TOPIC_DOMAINS, DOMAIN_LABELS, expand.md 에서 같다", () => {
    const names = [...Object.keys(TOPICS), "other"];
    expect(names).toHaveLength(26);
    expect([...TOPIC_DOMAINS]).toEqual(names);
    expect(Object.keys(DOMAIN_LABELS)).toEqual(names);
    for (const [name, t] of Object.entries(TOPICS)) {
      expect(DOMAIN_LABELS[name as keyof typeof DOMAIN_LABELS]).toBe(t.label);
    }
    const list = prompt("expand.md")
      .split("\n")
      .find((l) => l.startsWith("  - feeding("));
    const listed = (list ?? "").match(/[a-z_]+(?=\(|\.$)/g);
    expect(listed).toEqual(names);
  });

  it("빈칸 종류 6개가 판정 지시문에 있다", () => {
    expect(GAP_KINDS).toHaveLength(6);
    expect(GAP_KINDS.at(-1)).toBe("또래 발달은 어떤가");
    for (const kind of GAP_KINDS) expect(prompt("research-judge.md")).toContain(`「${kind}」`);
  });

  it("새 주제는 근거 대조(refDomain)를 바꾸지 않는다", () => {
    const strict = Object.entries(TOPICS).filter(([, t]) => t.strict);
    expect(strict).toHaveLength(15);
    expect(refDomain("INT-AGGR-01")).toBe("aggression");
    expect(refDomain("CDC-48M-MP-03")).toBeNull();
  });
});

describe("이정표 구역(T-K2)", () => {
  const pack = [
    "## B-1. 키워드 전수 검색",
    "- [ref: note:2020-03-02] 합성 알림장",
    "## B-2. 행동 근거 DB (실천 프로토콜 먼저)",
    "- [ref: SYN-IV-01] 실천 대상 합성 / 방법 합성 / 한계 합성",
    "## B-4. 이정표(48개월 점검표)",
    "(CDC 점검표의 관찰 힌트예요)",
    "- [ref: CDC-48M-MP-03] 손 쓰기와 그리기 · 단추를 몇 개 푼다",
    "- 숫자와 글자: 48개월 점검표에는 없음(60개월 점검표에 있음)",
    "## B-3. 가이드 절",
    "- [ref: guide:01-합성#1] 합성 절",
  ].join("\n");

  it("판정에는 B-2 와 B-4 의 줄만 넘긴다", () => {
    expect(evidenceRows(pack)).toEqual([
      "SYN-IV-01: 실천 대상 합성 / 방법 합성",
      "CDC-48M-MP-03: 손 쓰기와 그리기 · 단추를 몇 개 푼다",
      "숫자와 글자: 48개월 점검표에는 없음(60개월 점검표에 있음)",
    ]);
  });

  it("점검표 번호는 가족 글에 쓰지 못한다", () => {
    expect(INTERNAL_LABEL.test("CDC-48M-MP-03 을 봐요")).toBe(true);
    expect(INTERNAL_LABEL.test("WHO-09M-GM-01")).toBe(true);
    expect(INTERNAL_LABEL.test("CDC 점검표를 참고해요")).toBe(false);
  });
});
