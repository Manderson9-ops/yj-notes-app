// 고쳐 쓰기 자료의 ref 는 지금 답·앞 판의 ref 와 겹치지 않는다(T-K5). 합성 자료만.
import { describe, expect, it } from "vitest";
import type { FindJob } from "./find-store.ts";
import type { ResearchRecord } from "./research-store.ts";
import { reviseMaterials } from "./revise-material.ts";

const URL_A = "https://www.cdc.gov/synthetic/a";
const URL_B = "https://www.cdc.gov/synthetic/b";
const REF = "CDC · 안내문 1";

const job = { questionId: 1, turnId: 0, ageMonths: 30, recordIds: ["r1"] } as unknown as FindJob;
const records = (url: string): ResearchRecord[] => [
  {
    id: "r1",
    createdAt: "2030-01-01T00:00:00.000Z",
    domain: "feeding",
    gap: "흔한 모습",
    topic: "합성",
    queries: [],
    sources: [
      {
        url,
        title: "",
        org: "CDC",
        fetchedAt: "2030-01-01T00:00:00.000Z",
        bodySha256: "0",
        quotes: ["A synthetic quote."],
        summary: null,
        summaryReview: "skipped",
        dropped: [],
        useClass: "가",
        ageText: "2-3 years",
        ageMin: 24,
        ageMax: 47,
      },
    ],
    result: "found",
    dropped: [],
    ms: {},
    firstQuoteMs: null,
  },
];

const refOf = (url: string, over: Partial<Parameters<typeof reviseMaterials>[0]> = {}) =>
  reviseMaterials({
    records: records(url),
    job,
    urls: new Set([url]),
    brief: new Map(),
    held: new Map(),
    ...over,
  })[0]?.ref;

describe("확인한 날", () => {
  it("출처를 받은 때가 checkedAt 으로 실린다", () => {
    const [m] = reviseMaterials({
      records: records(URL_A),
      job,
      urls: new Set([URL_A]),
      brief: new Map(),
      held: new Map(),
    });
    expect(m?.checkedAt).toBe("2030-01-01T00:00:00.000Z");
  });
});

describe("ref 겹침", () => {
  const known = [{ ref: REF, url: URL_A }];
  it("다른 주소면 번호를 붙이고, 이미 붙은 번호도 건너뛴다", () => {
    expect(refOf(URL_A)).toBe(REF);
    expect(refOf(URL_B, { used: [REF], known })).toBe(`${REF} (2)`);
    expect(refOf(URL_B, { used: [REF, `${REF} (2)`], known })).toBe(`${REF} (3)`);
    // 지금 답에서 빠진 앞 판의 ref 와도 겹치지 않는다
    expect(refOf(URL_B, { known })).toBe(`${REF} (2)`);
  });
  it("같은 주소면 앞 판의 ref 를 다시 쓴다", () => {
    expect(refOf(URL_A, { used: [REF], known })).toBe(REF);
    const numbered = [{ ref: `${REF} (2)`, url: URL_B }];
    expect(refOf(URL_B, { used: [`${REF} (2)`], known: numbered })).toBe(`${REF} (2)`);
  });
});
