// 보류 자료(T-K5 A8): 집 PC 목록과 근거 묶음의 「새로 찾은 자료」 구역. 합성 자료만.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  addHeld,
  buildResearchSection,
  readHeld,
  TAG_HELD,
  type ResearchRecord,
} from "./research-store.ts";

const dir = mkdtempSync(join(tmpdir(), "yj-held-"));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const URL_A = "https://www.cdc.gov/synthetic/a";
const URL_B = "https://www.cdc.gov/synthetic/b";
const URL_C = "https://www.cdc.gov/synthetic/c";

const source = (url: string): ResearchRecord["sources"][number] => ({
  url,
  title: `합성 안내 ${url.slice(-1)}`,
  org: "합성 기관",
  fetchedAt: "2030-01-01T00:00:00.000Z",
  bodySha256: "0",
  quotes: [`A synthetic quote for ${url.slice(-1)} page.`],
  summary: null,
  summaryReview: "skipped",
  dropped: [],
  useClass: "가",
});

const records: ResearchRecord[] = [
  {
    id: "r1",
    createdAt: "2030-01-01T00:00:00.000Z",
    domain: "feeding",
    gap: "흔한 모습",
    topic: "합성",
    queries: [],
    sources: [source(URL_A), source(URL_B), source(URL_C)],
    result: "found",
    dropped: [],
    ms: {},
    firstQuoteMs: null,
  },
];
const q = { domains: ["feeding"], topic: "합성" };

describe("보류 자료", () => {
  it("파일이 없거나 깨지면 빈 목록이고, 처음 적은 까닭이 남는다", () => {
    const path = join(dir, "held.json");
    expect(readHeld(path).size).toBe(0);
    writeFileSync(path, "{");
    expect(readHeld(path).size).toBe(0);
    addHeld(path, [], new Date());
    addHeld(path, [{ url: URL_A, code: "conflict" }], new Date());
    addHeld(path, [{ url: URL_A, code: "earlier_consult" }], new Date());
    expect([...readHeld(path)]).toEqual([[URL_A, "conflict"]]);
  });

  it("어긋난 자료는 빼고, 더 이른 상담 신호는 상의할 때에만 1건 싣는다", () => {
    const held = new Map([
      [URL_A, "conflict" as const],
      [URL_B, "earlier_consult" as const],
    ]);
    const text = buildResearchSection(records, q, [], held)?.text ?? "";
    expect(text).not.toContain("quote for a");
    expect(text.split(TAG_HELD)).toHaveLength(2);
    expect(text).toContain("이 자료는 `upIf`에만 써요");
    expect(text.indexOf("quote for c")).toBeLessThan(text.indexOf(TAG_HELD));
    expect(text.indexOf(TAG_HELD)).toBeLessThan(text.indexOf("quote for b"));
  });
});
