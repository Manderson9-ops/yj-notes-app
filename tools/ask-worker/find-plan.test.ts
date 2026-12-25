// 동시에 찾기의 순수 규칙 시험(T-K4 A2·A10·A14·A15). 합성 자료만.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GAP_KINDS, type GapKind } from "../../shared/research-schema.ts";
import {
  adaptRow,
  countRows,
  gistOf,
  milestoneRefsOf,
  sameTopicDone,
  searchTopic,
} from "./find-plan.ts";
import { loadConfig } from "./config.ts";
import type { ResearchRecord } from "./research-store.ts";
import { makeResearcher } from "./worker.ts";

const DENY = ["테스트아이"];
const COMMON = GAP_KINDS[1];
const MILESTONE = GAP_KINDS[5];

describe("자료 줄 세기", () => {
  const raw = (over: Record<string, unknown>) => ({
    item_id: "SYN-K-1",
    kind: "이정표",
    topic: "language",
    age_min: 48,
    age_max: 48,
    say: "합성 이정표 줄",
    status: "정식 DB",
    ...over,
  });
  it("A2: 50개월 질문에서 B-4 에 실린 48개월 이정표 줄을 센다", () => {
    const refs = milestoneRefsOf(
      "## A. 아이 요약\n- 현재 월령: 50개월\n## B-4. 이정표(48개월 점검표)\n- [ref: SYN-K-1] 합성\n## C. 기록\n- [ref: note:x] 합성",
    );
    expect(refs).toEqual(["SYN-K-1"]);
    const row = adaptRow(raw({}));
    expect(row && countRows([row], MILESTONE, "language", 50, refs)).toHaveLength(1);
    expect(row && countRows([row], MILESTONE, "language", 50, [])).toHaveLength(0);
  });
  it("확인 전·보류·말이 빈 줄·다른 월령은 세지 않는다", () => {
    for (const over of [
      { status: "확인 전" },
      { status: "보류" },
      { say: " " },
      { age_min: 60, age_max: 72 },
    ]) {
      const row = adaptRow(raw({ kind: "흔한 모습", ...over }));
      expect(row && countRows([row], COMMON, "language", 50, [])).toHaveLength(0);
    }
    expect(adaptRow(raw({ kind: "모르는 종류" }))).toBeNull();
  });
});

describe("A14: 30일 안의 같은 찾기", () => {
  const record = (over: Partial<ResearchRecord> = {}): ResearchRecord => ({
    id: "r1",
    createdAt: "2030-01-01T00:00:00.000Z",
    domain: "feeding",
    gap: COMMON,
    topic: "점심을 적게 먹기",
    queries: [],
    sources: [],
    result: "empty",
    dropped: [],
    ms: {},
    firstQuoteMs: null,
    ...over,
  });
  const q: { domain: string; topic: string; kinds: GapKind[] } = {
    domain: "feeding",
    topic: "점심을  적게 먹기",
    kinds: [COMMON],
  };
  const now = new Date("2030-01-10T00:00:00.000Z");
  const hit = (r: ResearchRecord, over: Partial<typeof q> = {}) =>
    sameTopicDone([r], { ...q, ...over }, now) !== null;

  it("같은 문구·종류만 같은 찾기다", () => {
    expect(hit(record())).toBe(true);
    expect(hit(record({ result: "found" }))).toBe(true);
    expect(hit(record(), { kinds: [GAP_KINDS[0]] })).toBe(false);
    expect(hit(record({ gaps: [COMMON, GAP_KINDS[0]] }), { kinds: [GAP_KINDS[0]] })).toBe(true);
    expect(hit(record({ result: "timeout" }))).toBe(false);
    expect(hit(record(), { topic: "저녁 식사" })).toBe(false);
    expect(hit(record({ topic: "" }), { topic: "" })).toBe(false);
    expect(hit(record({ createdAt: "2029-11-01T00:00:00.000Z" }))).toBe(false);
  });
});

describe("A15: 주제 문구와 요지", () => {
  it("사람 낱말은 역할 낱말로 바꾸고, 실명이 남으면 빈 글", () => {
    expect(searchTopic("친구와 장난감", DENY)).toBe("또래와 장난감");
    expect(searchTopic("테스트아이 장난감", DENY)).toBe("");
    expect(searchTopic("친구와 장난감", null)).toBe("");
  });
  it("요지에는 이름이 든 문장이 없고, 목록이 없으면 빈 글", () => {
    const body = "테스트아이가 울어요. 장난감을 자주 던져요.";
    expect(gistOf(body, DENY)).toBe("장난감을 자주 던져요.");
    expect(gistOf(body, null)).toBe("");
    expect(gistOf(body, [])).toBe("");
  });
});

describe("A19: 설정", () => {
  const made = (value: string) => {
    const home = mkdtempSync(join(tmpdir(), "yj-find-cfg-"));
    try {
      const file = join(home, "worker.env");
      writeFileSync(file, `ASK_RESEARCH=1\nASK_RESEARCH_USE=1\nASK_RESEARCH_PARALLEL=${value}\n`);
      const cfg = loadConfig({ file, env: { USERPROFILE: home }, requireToken: false });
      mkdirSync(cfg.home, { recursive: true });
      writeFileSync(cfg.researchAllowlist, "cdc.gov | CDC\n");
      const r = makeResearcher(cfg, {
        log: () => undefined,
        ping: () => Promise.resolve(),
        find: { findReport: () => Promise.resolve({ enabled: false }) },
      });
      return { parallel: r?.parallel ?? false, config: cfg.researchParallel };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  };
  it("정확히 1 일 때만 새 길을 쓴다", () => {
    expect(made("1")).toEqual({ parallel: true, config: true });
    for (const v of ["true", "0", ""]) expect(made(v)).toEqual({ parallel: false, config: false });
  });
});
