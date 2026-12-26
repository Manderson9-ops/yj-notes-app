// 출처가 답까지 가는 연결(T-K6): context.py → pack.ts, 찾은 자료 구역, addResearch. 합성 자료만.
import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { goodAnswer, PACK } from "./fixtures.ts";
import { buildPack } from "./pack.ts";
import { addResearch } from "./pipeline.ts";
import { buildResearchSection, type ResearchRecord } from "./research-store.ts";
import { attachSources } from "./sources.ts";
import { makeFixture, SYNTHETIC_QUESTION } from "./worker.ts";
import { GAP_KINDS, type ApprovedItem } from "../../shared/research-schema.ts";
import type { UseClass } from "../../shared/research-hosts.ts";

const python = process.env.PYTHON_BIN ?? "python";

describe("context.py → pack.ts → 답", () => {
  it("합성 DB 의 출처가 진짜 buildPack 을 거쳐 답에 붙는다", async () => {
    const fx = makeFixture(python);
    try {
      const pack = await buildPack(
        {
          pythonBin: python,
          dataDir: fx.dataDir,
          ingestRoot: fx.ingestRoot,
          cacheDir: join(fx.root, "cache"),
        },
        SYNTHETIC_QUESTION,
      );
      const ref = pack.refs.find((r) => r.startsWith("INT-"));
      expect(ref).toBeDefined();
      const answer = goodAnswer({ evidence: [{ ref: ref!, point: "합성 근거" }] });
      const [source] = attachSources(answer, pack.sources).sources ?? [];
      expect(source).toMatchObject({ ref, status: "sealed" });
      expect(source?.org).toBeTruthy();
      expect(source?.url).toMatch(/^https:/);
    } finally {
      rmSync(fx.root, { recursive: true, force: true });
    }
  });
});

const URL = "https://www.cdc.gov/synthetic/sleep";
const QUOTE = "This synthetic sentence is long enough to be quoted in a section.";
const record = (id: string, useClass?: UseClass): ResearchRecord => ({
  id,
  createdAt: "2020-03-05T01:00:00.000Z",
  domain: "sleep",
  gap: GAP_KINDS[0],
  topic: "잠들기",
  queries: [],
  sources: [
    {
      url: URL,
      title: "Synthetic sleep page",
      org: "합성 기관",
      fetchedAt: "2020-03-05T01:00:00.000Z",
      bodySha256: "00",
      quotes: [QUOTE],
      summary: "합성 요약",
      summaryReview: "pass",
      dropped: [],
      ...(useClass ? { useClass } : {}),
    },
  ],
  result: "found",
  dropped: [],
  ms: { search: 1 },
  firstQuoteMs: 1,
});
const approved: ApprovedItem = {
  id: 1,
  url: URL,
  title: "Synthetic sleep page",
  org: "합성 기관",
  domain: "sleep",
  gapKind: GAP_KINDS[0],
  quotes: [QUOTE],
  decidedAt: "2030-01-02T00:00:00.000Z",
};
const q = { domains: ["sleep"], topic: "" };
const cards = (records: ResearchRecord[], mirror: ApprovedItem[] = []) =>
  Object.values(buildResearchSection(records, q, mirror)?.sources ?? {});

describe("찾은 자료 구역의 출처", () => {
  it("확인 전은 링크, 확인된 자료는 등급대로", () => {
    expect(cards([record("a", "가")])).toMatchObject([{ mode: "link", status: "unconfirmed" }]);
    expect(cards([record("a", "가")], [approved])).toMatchObject([
      { mode: "full", status: "confirmed", quote: QUOTE, checkedAt: "2030-01-02" },
    ]);
  });

  it("같은 주소의 등급은 더 엄한 것이고, 등급 없는 옛 기록이 덮지 않는다", () => {
    for (const records of [
      [record("a", "나"), record("b")],
      [record("a", "나"), record("b", "가")],
      [record("a", "가"), record("b", "나")],
    ])
      expect(cards(records, [approved])).toMatchObject([{ mode: "excerpt" }]);
  });

  it("addResearch 뒤에 근거 DB 와 찾은 자료의 출처가 함께 있다", () => {
    const found = buildResearchSection([record("a")], q)!;
    const { info } = addResearch({ researchSection: () => found }, q, PACK.pack, {
      ...PACK,
      sources: { "SYN-IV-01": { mode: "cite" } },
    });
    expect(Object.keys(info.sources ?? {})).toEqual(["SYN-IV-01", ...found.refs]);
  });
});
