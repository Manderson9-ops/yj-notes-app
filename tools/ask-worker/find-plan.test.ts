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
  judgeLines,
  milestoneRefsOf,
  sameTopicDone,
  searchTopic,
} from "./find-plan.ts";
import { loadConfig } from "./config.ts";
import { questionBlock } from "./prompts.ts";
import { searchInput, searchMaterial } from "./research.ts";
import {
  needKey,
  recordNeed,
  researchedRecently,
  scrubNeedResults,
  setNeedResult,
  writeRecord,
  type ResearchRecord,
} from "./research-store.ts";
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
    expect(searchTopic("새 선생님 낯가림", DENY)).toBe("새 교사 낯가림");
    expect(searchTopic("어린이집 친구와 다툼", DENY)).toBe("등원 또래와 다툼");
    expect(searchTopic("동생 생긴 뒤 떼쓰기", DENY)).toBe("형제 생긴 뒤 떼쓰기");
  });
  // 모두 지어낸 이름이다
  it.each([
    ["햇살어린이집 적응", ["햇살어린이집"]],
    ["박지우 친구와 다툼", DENY],
    ["지우누나와 다툼", DENY],
    ["김선생님 낯가림", DENY],
    ["햇살 어린이집 적응", DENY],
    ["지우 형과 다툼", DENY],
  ])("이름일 수 있는 것이 붙은 「%s」는 빈 글", (text, deny) => {
    expect(searchTopic(text, deny)).toBe("");
    expect(gistOf(`${text} 때문에 울어요.`, deny)).toBe("");
  });
  // 호칭이 든 글의 낱말이 하나라도 정해 둔 목록에 없으면 이름일 수 있다. 모두 지어낸 이름이다
  it.each([
    "지우에게 친구가 장난쳐요",
    "친구 지우와 다툼",
    "동생 지우가 때려요",
    "친구, 지우가 때려요",
    "친구지우가 때려요",
    "지우 형이 때려요",
    "지우형이 때려요",
    "美奈형이 때려요",
    "Zoë형이 때려요",
    "친구가 자꾸 지우를 때려요",
    "지우를 자꾸 친구가 밀어요",
    "친구가 때려요 지우",
    "친구 ㅎㄴ 다툼",
    "친구 美奈 다툼",
    "친구 Анна 다툼",
    "친구 Zoë 다툼",
  ])("「%s」는 주제 문구도 요지도 빈 글", (text) => {
    expect(searchTopic(text, DENY)).toBe("");
    expect(gistOf(`${text}.`, DENY)).toBe("");
  });
  it.each([
    ["형 장난감 뺏기", "형제 장난감 뺏기"],
    ["장난감을 친구가 뺏기", "장난감을 또래가 뺏기"],
    ["놀이터 친구와 다툼", "놀이터 또래와 다툼"],
    ["친구를 깨물어요", "또래를 깨물어요"],
    ["동생이 태어난 뒤 떼쓰기", "형제가 태어난 뒤 떼쓰기"],
    ["어린이집 등원 거부", "등원 거부"],
    ["곰인형을 던져요", "곰인형을 던져요"],
  ])("사물·장소 낱말 옆의 「%s」는 남는다", (text, out) => {
    expect(searchTopic(text, DENY)).toBe(out);
    expect(gistOf(text, DENY)).toBe(out);
  });
  it("요지에는 이름이 든 문장이 없고, 목록이 없으면 빈 글", () => {
    const body = "테스트아이가 울어요. 장난감을 자주 던져요.";
    expect(gistOf(body, DENY)).toBe("장난감을 자주 던져요.");
    expect(gistOf(body, null)).toBe("");
    expect(gistOf(body, [])).toBe("");
  });
});

describe("판정 입력과 찾기 입력", () => {
  it("자료 줄은 묻는 것마다 번갈아 40줄을 채운다", () => {
    const row = (kind: GapKind, i: number) => ({
      itemId: `SYN-${kind}-${String(i)}`,
      kind,
      topic: "feeding",
      ageMin: null,
      ageMax: null,
      say: `합성 줄 ${String(i)}`,
      status: "sealed" as const,
      usable: true,
    });
    const { lines } = judgeLines(
      {
        [GAP_KINDS[0]]: Array.from({ length: 45 }, (_, i) => row(GAP_KINDS[0], i)),
        [COMMON]: [row(COMMON, 0)],
      },
      [],
    );
    expect(lines).toHaveLength(40);
    expect(lines[1]).toContain(COMMON);
  });

  it("A14: 이미 본 주소는 20개까지, 없으면 입력이 글자까지 같다", () => {
    const job = { domain: "feeding", topic: "점심", kind: COMMON };
    const urls = Array.from({ length: 21 }, (_, i) => `https://www.cdc.gov/s/${String(i)}x`);
    const text = searchInput({ ...job, exclude: urls });
    expect(text.match(/https:/g)).toHaveLength(20);
    expect(text).not.toContain(urls[20]);
    expect(searchInput({ ...job, exclude: [] })).toBe(searchMaterial(job));
    expect(searchInput(job)).toBe(searchMaterial(job));
  });

  it("짧은 답의 병명·약 줄은 그 답에 있는 칸만 말한다", () => {
    const q = { body: "합성", askedBy: "엄마", redFlag: false, scope: "all" as const };
    expect(questionBlock({ ...q, short: true })).toContain("`reply`");
    expect(questionBlock({ ...q, short: true })).not.toContain("tryNow");
    expect(questionBlock(q)).toContain("tryNow");
  });
});

describe("여러 종류를 한 번에 찾은 기록", () => {
  it("인용이 있는 출처의 종류로 센다", () => {
    const home = mkdtempSync(join(tmpdir(), "yj-find-gap-"));
    try {
      const dir = join(home, "research");
      const needsDir = join(home, "needs");
      const now = new Date("2030-01-10T00:00:00.000Z");
      const record: ResearchRecord = {
        id: "r1",
        createdAt: "2030-01-09T00:00:00.000Z",
        domain: "feeding",
        gap: GAP_KINDS[0],
        gaps: [GAP_KINDS[0], COMMON],
        topic: "점심",
        queries: [],
        sources: [
          {
            url: "https://www.cdc.gov/synthetic/a",
            title: "합성",
            org: "합성 기관",
            fetchedAt: "2030-01-09T00:00:00.000Z",
            bodySha256: "0",
            quotes: ["Synthetic quote."],
            summary: null,
            summaryReview: "skipped",
            dropped: [],
            useClass: "가",
            gap: COMMON,
          },
        ],
        result: "found",
        dropped: [],
        ms: {},
        firstQuoteMs: 1,
      };
      writeRecord(dir, record);
      const entry = { domain: "feeding", gap: COMMON, topic: "점심", search: true };
      recordNeed(needsDir, entry, now);
      setNeedResult(needsDir, needKey("feeding", "점심", COMMON), "found");
      expect(scrubNeedResults(dir, needsDir)).toEqual({ changed: 0, failed: 0 });
      const q = { domain: "feeding", topic: "다른 문구" };
      expect(researchedRecently([record], { ...q, gap: COMMON }, now, true)).toBe(true);
      expect(researchedRecently([record], { ...q, gap: GAP_KINDS[0] }, now, true)).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("확보 목록의 근거 주소", () => {
  const now = new Date("2030-01-10T00:00:00.000Z");
  const URL_A = "https://www.cdc.gov/synthetic/a";
  const source = {
    url: URL_A,
    title: "합성",
    org: "합성 기관",
    fetchedAt: "2030-01-09T00:00:00.000Z",
    bodySha256: "0",
    quotes: ["Synthetic quote."],
    summary: null,
    summaryReview: "skipped" as const,
    dropped: [],
    useClass: "가" as const,
  };
  const approved = {
    id: 1,
    url: URL_A,
    title: "합성",
    org: "합성 기관",
    domain: "feeding" as const,
    gapKind: COMMON,
    quotes: ["Synthetic quote."],
    decidedAt: null,
  };
  it.each([
    ["다른 문구의 조사 기록", "found" as const, [source], [], 0],
    ["시간 초과 기록의 인용", "timeout" as const, [source], [], 0],
    ["관리자 확인 사본", "found" as const, [], [approved], 0],
    ["인용이 남지 않음", "found" as const, [{ ...source, quotes: [] }], [], 1],
    ["자료를 찾을 수 없음(사본이 잠시 빔)", "found" as const, [], [], 0],
  ])("%s", (_n, result, sources, mirror, changed) => {
    const home = mkdtempSync(join(tmpdir(), "yj-find-from-"));
    try {
      const dir = join(home, "research");
      const needsDir = join(home, "needs");
      writeRecord(dir, {
        id: "r1",
        createdAt: "2030-01-09T00:00:00.000Z",
        domain: "feeding",
        gap: COMMON,
        topic: "점심",
        queries: [],
        sources,
        result,
        dropped: [],
        ms: {},
        firstQuoteMs: null,
      });
      const entry = { domain: "feeding", gap: COMMON, topic: "저녁", search: true };
      recordNeed(needsDir, entry, now);
      setNeedResult(needsDir, needKey("feeding", "저녁", COMMON), "found", [URL_A]);
      recordNeed(needsDir, { ...entry, search: false }, now); // 건너뛴 걸림은 근거를 지우지 않는다
      expect(scrubNeedResults(dir, needsDir, mirror)).toEqual({ changed, failed: 0 });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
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
