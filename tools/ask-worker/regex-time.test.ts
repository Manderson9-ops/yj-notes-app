// 정규식이 1000자 반복 입력에서 오래 걸리지 않는지(겹친 반복의 지수 시간 막기). 합성 글자만.
import { describe, expect, it } from "vitest";
import { doseHit, drugTold, hazardHit } from "./hazard.ts";
import * as research from "./research-text.ts";
import { looksNamed } from "./topic-names.ts";
import { callsNow, deniesCall } from "./urgent-text.ts";

const UNITS = [
  "가",
  "a",
  "1",
  " ",
  ".",
  ". ",
  "-",
  "<",
  "&",
  "<a ",
  "<p>",
  "<!--",
  "아이 ",
  "아이를 ",
  "방에 ",
  "문을 ",
  "베개 ",
  "덴 ",
  "약 ",
  "혼자 ",
  "억지로 ",
  "경련 입 ",
  "먹 ",
  "에서",
  "이",
  "a ",
  "꿀 돌 전 ",
  "욕조 ",
  "두꺼운 ",
  "해열제 ",
  "119 ",
  "119에 전화 ",
  "면 ",
  "먹여",
  "1 ",
  "12 months ",
  "for ",
  "e.g. ",
];

const long = (unit: string): string => unit.repeat(Math.ceil(1000 / unit.length)).slice(0, 1000);

const CALLS: Record<string, (s: string) => unknown> = {
  hazardHit,
  doseHit,
  drugTold,
  looksNamed,
  callsNow,
  deniesCall,
  checkTopic: (s) => research.checkTopic(s, ["없는낱말"]),
  evidenceRows: research.evidenceRows,
  decodeEntities: research.decodeEntities,
  pageTitle: research.pageTitle,
  extractBlocks: research.extractBlocks,
  visibleHtml: research.visibleHtml,
  withoutChrome: research.withoutChrome,
  textWithLabels: research.textWithLabels,
  links: research.links,
  jsonLdBlocks: research.jsonLdBlocks,
  matchQuote: (s) => research.matchQuote(s, [s]),
  restrictedHeading: research.restrictedHeading,
  parseAge: research.parseAge,
  numbers: research.numbers,
  summaryPasses: (s) => research.summaryPasses(s, [s]),
};

/** 지수 시간이면 몇 초가 넘는다. 커버리지를 켜거나 바쁜 PC 에서도 흔들리지 않게 넉넉히 둔다. */
const LIMIT_MS = 200;

describe("1000자 반복 입력", () => {
  it.each(Object.entries(CALLS))("%s 는 한 번에 200ms 아래다", (_name, call) => {
    for (const unit of UNITS) {
      const input = long(unit);
      // 바쁜 PC 의 순간 지연은 여러 번 재서 가장 빠른 값으로 거른다(지수 시간이면 모두 느리다)
      const once = () => {
        const start = performance.now();
        call(input);
        return performance.now() - start;
      };
      let ms = once();
      for (let n = 0; n < 4 && ms >= LIMIT_MS; n++) ms = Math.min(ms, once());
      expect(ms, JSON.stringify(unit)).toBeLessThan(LIMIT_MS);
    }
  });
});
