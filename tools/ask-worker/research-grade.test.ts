// 자료원 등급(T-K3, docs/12 §9-2) 시험. 합성 문장·합성 PDF 만 쓰고, HTTP 는 주입한 목업, claude 는 가짜다(실제 웹에 나가지 않는다).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hostClass, linkOnly, RESEARCH_HOSTS, stricter } from "../../shared/research-hosts.ts";
import type { ResearchFinish } from "../../shared/research-schema.ts";
import { createClaudeRunner, researchEnv } from "./claude.ts";
import type { ResearchClaim, ResearchClient } from "./client.ts";
import { loadConfig, REPO_ROOT } from "./config.ts";
import { EMPTY_EXPANSION } from "./expand.ts";
import { makeFakeClaude, removeFakeClaudes } from "./fake-claude.ts";
import { goodAnswer, PACK, review } from "./fixtures.ts";
import { createLogger } from "./logger.ts";
import { makePdf } from "./pdf-fixture.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";
import { createResearcher, runResearch, type ResearchDeps } from "./research.ts";
import { parseAllowlist, type HttpFetch } from "./research-fetch.ts";
import { attachedPdf, pageClass } from "./research-grade.ts";
import { readMirror, scrubMirror } from "./research-mirror.ts";
import { pdfParagraphs } from "./research-pdf.ts";
import {
  buildResearchSection,
  GAP_KINDS,
  needStatusItems,
  readRecords,
  recordNeed,
  researchedRecently,
  scrubLinkRecords,
  scrubNeedResults,
  setNeedResult,
  writeRecord,
  type ResearchRecord,
  type ResearchSource,
} from "./research-store.ts";
import { makeResearcher } from "./worker.ts";

afterAll(removeFakeClaudes);

const PYTHON = process.env.PYTHON_BIN ?? "python";
const GAP = GAP_KINDS[0];
const signal = new AbortController().signal;
const LIST = parseAllowlist(
  "cdc.gov | CDC\nwho.int | WHO\nhealthychildren.org | HealthyChildren (AAP)\nhealth.kdca.go.kr | 질병관리청\ni-nuri.go.kr | i-누리\n",
);
const HC_URL = "https://www.healthychildren.org/synthetic/example.aspx";
const CDC_URL = "https://www.cdc.gov/sleep";
const KR_URL = "https://health.kdca.go.kr/synthetic/view.do";
const MARK = "합성표지문장은어느파일에도남지않아야해요";
const MARK_SENTENCE = `${MARK} 그리고 잠자리 순서를 똑같이 해요.`;
const KO = "아이가 잠들기 전에는 같은 순서로 조용히 준비하면 도움이 될 수 있어요.";
const KO_PDF = "저녁에는 불빛을 낮추고 같은 노래를 들려주면 마음이 가라앉을 수 있어요.";
const FILLER = "저녁 시간과 쉬는 시간에 대한 합성 설명 문장이에요. ".repeat(60);
const page = (sentence: string, extra = "") =>
  `<html><head><title>합성 안내문</title></head><body><p>${sentence}</p><p>${FILLER}</p>${extra}</body></html>`;
const TYPE4 = '<img src="/img/img_opentype04.png" alt="">';
const TYPE1 = '<a href="https://www.kogl.or.kr/info/licenseType1.do">이용 조건</a>';

const json = (v: unknown) => `json:${JSON.stringify(v)}`;
const pick = (quotes: string[], summary = "합성 요약이에요") =>
  json({ relevant: true, quotes, summary });
const search = (urls: string[]) =>
  `stream:${JSON.stringify({ queries: ["q"], output: { candidates: urls.map((url) => ({ title: "합성 후보", url })) } })}`;

type Body = string | Uint8Array;
function mockFetch(routes: Record<string, Body>): HttpFetch & { urls: string[] } {
  const urls: string[] = [];
  const f = (url: string) => {
    urls.push(url);
    const body = routes[url];
    if (body === undefined) return Promise.reject(new Error("offline"));
    const type = typeof body === "string" ? "text/html; charset=utf-8" : "application/pdf";
    return Promise.resolve(new Response(body, { status: 200, headers: { "content-type": type } }));
  };
  return Object.assign(f, { urls });
}

function setup(plan: string[], routes: Record<string, Body>, over: Partial<ResearchDeps> = {}) {
  const fake = makeFakeClaude();
  fake.setPlan(plan);
  const home = mkdtempSync(join(tmpdir(), "yj-grade-"));
  const prompt = join(fake.home, "p.md");
  writeFileSync(prompt, "지시");
  const fetch = mockFetch(routes);
  const deps: ResearchDeps = {
    dir: join(home, "research"),
    needsDir: join(home, "research-needs"),
    digestPath: join(home, "research-digest.json"),
    allow: LIST,
    runClaude: createClaudeRunner({
      bin: fake.bin,
      argsPrefix: fake.argsPrefix,
      home,
      timeoutMs: 20_000,
      env: researchEnv,
    }),
    model: "opus",
    prompts: { judge: prompt, search: prompt, pick: prompt, review: prompt },
    fetch,
    pdf: (bytes, s) => pdfParagraphs(bytes, { pythonBin: PYTHON, signal: s }),
    timeoutMs: 20_000,
    dailyMax: 5,
    judgeDailyMax: 20,
    denylist: () => ["테스트아이"],
    log: () => undefined,
    ...over,
  };
  return { fake, home, deps, fetch };
}

const run = (deps: ResearchDeps, url: string) =>
  runResearch(deps, { domain: "sleep", topic: "", kind: GAP, url }, signal);

/** 폴더 안의 모든 파일 글. */
function allText(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .map((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? allText(p) : readFileSync(p, "utf8");
    })
    .join("\n");
}

const sourceOf = (url: string, over: Partial<ResearchSource> = {}): ResearchSource => ({
  url,
  title: "합성 안내문",
  org: "합성 기관",
  fetchedAt: "2030-01-01T00:00:00.000Z",
  bodySha256: "00",
  quotes: [MARK_SENTENCE],
  summary: `${MARK} 요약`,
  summaryReview: "pass",
  dropped: [],
  ...over,
});
const record = (id: string, sources: ResearchSource[], topic = "잠들기"): ResearchRecord => ({
  id,
  createdAt: "2030-01-01T00:00:00.000Z",
  domain: "sleep",
  gap: GAP,
  topic,
  queries: [],
  sources,
  result: "found",
  dropped: [],
  ms: {},
  firstQuoteMs: 1,
});

describe("B5 등급 판별", () => {
  const kr = (html: string) => pageClass(KR_URL, html);
  it("공공누리 0·1·2 는 가, 3·4 는 나, 여럿이면 엄격한 쪽, 없으면 다", () => {
    for (const n of [0, 1, 2]) expect(kr(`licenseType${String(n)}.do`), String(n)).toBe("가");
    for (const n of [3, 4]) expect(kr(`img_opentype0${String(n)}.png`), String(n)).toBe("나");
    expect(kr("copyright_level3")).toBe("나");
    expect(kr("공공누리 공공저작물 제4유형")).toBe("나");
    expect(kr("licenseType1.do licenseType4.do")).toBe("나");
    expect(kr("licenseType4.do licenseType1.do")).toBe("나");
    expect(kr("<p>표시 없음</p>")).toBe("다");
  });
  it("호스트 고정 등급·하위 도메인·모르는 호스트", () => {
    expect(hostClass("www.cdc.gov")).toBe("가");
    expect(hostClass("WWW.NHS.UK")).toBe("가");
    expect(hostClass("www.healthychildren.org")).toBe("다");
    expect(hostClass("sub.mogef.go.kr")).toBe("page");
    expect(hostClass("notcdc.gov")).toBe("다");
    expect(pageClass(HC_URL, TYPE1)).toBe("다");
    expect(stricter("가", "나")).toBe("나");
    expect(stricter("다", "가")).toBe("다");
    expect(linkOnly("주소 아님")).toBe(true);
    expect(RESEARCH_HOSTS).toHaveLength(12);
  });
  it("WHO 는 글 날짜: 주소, datePublished 두 꼴, 2016-11-12 앞뒤, 없음", () => {
    const who = (path: string, html = "") => pageClass(`https://www.who.int${path}`, html);
    expect(who("/news/item/24-04-2019-synthetic")).toBe("가");
    expect(who("/news/item/12-11-2016-synthetic")).toBe("가");
    expect(who("/news/item/11-11-2016-synthetic")).toBe("다");
    expect(who("/a", '"datePublished": "2019-04-24T00:00:00"')).toBe("가");
    expect(who("/a", '"datePublished": "2 April 2019"')).toBe("가");
    expect(who("/a", '"datePublished": "3 May 2012"')).toBe("다");
    expect(who("/a")).toBe("다");
  });
});

describe("B7 첨부 링크와 PDF 글", () => {
  it("같은 호스트의 첫 PDF 만 고르고, 다른 호스트·href=#·javascript 는 따라가지 않는다", () => {
    const html = `<a href="#" title="a.pdf">내려받기</a><a href="javascript:dl('b.pdf')">b.pdf</a>
<a href="https://evil.test/c.pdf">c.pdf</a><a href="/files/d.pdf?x=1&amp;y=2">자료</a><a href="/files/e.pdf">e</a>`;
    expect(attachedPdf(KR_URL, html)).toBe("https://health.kdca.go.kr/files/d.pdf?x=1&y=2");
    expect(attachedPdf(KR_URL, '<a href="#" title="a.pdf">a</a>')).toBeNull();
    expect(attachedPdf(KR_URL, '<a href="https://evil.test/c.pdf">c.pdf</a>')).toBeNull();
  });
  it("합성 PDF 의 한글 문장이 문단으로 나오고, 암호화·빈 파일·깨진 파일은 빈 결과", async () => {
    const read = (b: Uint8Array) => pdfParagraphs(b, { pythonBin: PYTHON, signal });
    await expect(read(makePdf([KO, KO_PDF]))).resolves.toEqual([`${KO} ${KO_PDF}`]);
    await expect(read(makePdf([KO], true))).resolves.toEqual([]);
    await expect(read(new Uint8Array())).resolves.toEqual([]);
    await expect(read(Buffer.from("%PDF-1.7\n깨진 파일"))).resolves.toEqual([]);
    await expect(
      pdfParagraphs(makePdf([KO]), { pythonBin: "no-such-python", signal }),
    ).resolves.toEqual([]);
    await expect(
      pdfParagraphs(makePdf([KO]), { pythonBin: PYTHON, signal, maxBytes: 3 }),
    ).resolves.toEqual([]);
  });
  it("「나」 글의 같은 호스트 첨부 1개를 본문 뒤에 붙이고, 등급과 주소는 글의 것", async () => {
    const pdfUrl = "https://health.kdca.go.kr/files/a.pdf";
    const s = setup([pick([KO_PDF])], {
      [KR_URL]: page(KO, `${TYPE4}<a href="/files/a.pdf">첨부</a>`),
      [pdfUrl]: makePdf([KO_PDF]),
    });
    const { record: r } = await run(s.deps, KR_URL);
    expect(s.fetch.urls).toEqual([KR_URL, pdfUrl]);
    expect(r.sources).toMatchObject([{ url: KR_URL, useClass: "나", quotes: [KO_PDF] }]);
  });
  it("첨부가 실패하면 글 문단만으로 이어 가고, 표시 없는 글의 첨부는 받지 않는다", async () => {
    const link = '<a href="/files/a.pdf">첨부</a>';
    const failed = setup([pick([KO])], { [KR_URL]: page(KO, `${TYPE4}${link}`) });
    expect((await run(failed.deps, KR_URL)).record.sources).toMatchObject([{ quotes: [KO] }]);
    const plain = setup([pick([KO])], { [KR_URL]: page(KO, link) });
    expect((await run(plain.deps, KR_URL)).record.sources).toMatchObject([
      { useClass: "다", quotes: [] },
    ]);
    expect(plain.fetch.urls).toEqual([KR_URL]);
  });
  it("PDF 주소를 바로 받으면 CDC 는 「가」, 한국 호스트는 「다」이고 제목은 후보 제목", async () => {
    const long = Array.from({ length: 45 }, () => KO);
    const cdc = "https://www.cdc.gov/a.pdf";
    const s = setup([pick([KO], ""), json({ pass: true })], { [cdc]: makePdf(long) });
    expect((await run(s.deps, cdc)).record.sources).toMatchObject([
      { useClass: "가", title: "CDC", quotes: [KO] },
    ]);
    const kr = "https://health.kdca.go.kr/a.pdf";
    const k = setup([pick([KO])], { [kr]: makePdf(long) });
    expect((await run(k.deps, kr)).record.sources).toMatchObject([{ useClass: "다", quotes: [] }]);
    const none = setup([], { [cdc]: makePdf(long) });
    delete none.deps.pdf;
    expect((await run(none.deps, cdc)).record.dropped).toEqual(["fetch_failed"]);
  });
});

describe("B6 「나」는 인용만", () => {
  it("요약을 저장하지 않고 검토를 부르지 않는다", async () => {
    const s = setup([pick([KO], "합성 요약이에요")], { [KR_URL]: page(KO, TYPE4) });
    const { record: r } = await run(s.deps, KR_URL);
    expect(r.sources).toMatchObject([
      { useClass: "나", quotes: [KO], summary: null, summaryReview: "skipped" },
    ]);
    expect(s.fake.seen()).toHaveLength(1);
  });
});

describe("B2 「다」 글은 어느 파일에도 남지 않는다", () => {
  it("조사(중간 포함)와 답을 다시 쓴 뒤의 홈 폴더 전체에 표지 문장이 없다", async () => {
    const s = setup([search([HC_URL]), pick([MARK_SENTENCE], `${MARK} 요약`)], {
      [HC_URL]: page(MARK_SENTENCE),
    });
    const write = createLogger(join(s.home, "logs"));
    let checks = 0;
    s.deps.log = (event, fields) => {
      write(event, fields);
      checks += 1;
      expect(allText(s.home)).not.toContain(MARK); // 기록 쓰기 사이사이
    };
    const mirror = join(s.home, "research-approved.json");
    s.deps.mirrorPath = mirror;
    writeFileSync(
      mirror,
      JSON.stringify({
        updatedAt: "2030-01-01T00:00:00.000Z",
        items: [
          {
            id: 1,
            url: HC_URL,
            title: "합성",
            org: "합성",
            domain: "sleep",
            gapKind: GAP,
            quotes: [MARK_SENTENCE],
            decidedAt: null,
          },
        ],
      }),
    );
    expect(readMirror(mirror)).toEqual([]);
    expect(scrubMirror(mirror)).toBe(1);
    const r = createResearcher(s.deps);
    r.offer({
      redFlag: false,
      questionId: 3,
      answer: goodAnswer(),
      expansion: { domains: ["sleep"], topic: "잠들기 어려움" },
    });
    await r.runOne(signal);
    expect(checks).toBeGreaterThan(3);
    const [rec] = readRecords(s.deps.dir);
    expect(rec).toMatchObject({ result: "found", firstQuoteMs: null });
    expect(rec?.sources).toMatchObject([{ useClass: "다", quotes: [], summary: null }]);
    expect(s.fake.seen()).toHaveLength(2); // 검토 호출 없음
    // 링크만 찾았으면 「확보했어요」가 아니다
    expect(needStatusItems(join(s.home, "research-needs"), true)).toMatchObject([
      { questionId: 3, status: "searching" },
    ]);

    const prompts: string[] = [];
    const outputs = [goodAnswer(), review()];
    const pipeline = {
      runClaude: (req: { prompt: string }) => {
        prompts.push(req.prompt);
        return Promise.resolve({ output: outputs.shift() ?? review(), model: "opus", ms: 1 });
      },
      expand: () =>
        Promise.resolve({
          ok: true,
          model: "sonnet",
          expansion: {
            ...EMPTY_EXPANSION,
            domains: ["sleep"],
            topic: "잠",
            isBehaviorQuestion: true,
          },
        }),
      researchSection: () =>
        buildResearchSection(
          readRecords(s.deps.dir),
          { domains: ["sleep"], topic: "" },
          readMirror(mirror),
        ),
      emergencyMd: "",
      today: () => "2030-01-02",
      buildPack: () => Promise.resolve(PACK),
      systemPromptFile: "s",
      reviewPromptFile: "r",
      answerSchemaJson: "{}",
      targetScore: 0,
      minPublishScore: 0,
    } as unknown as PipelineDeps;
    await answerQuestion(pipeline, { body: "잠을 안 자요", askedBy: "테스트", redFlag: false });
    expect(prompts.join("\n")).not.toContain(MARK);
    expect(allText(s.home)).not.toContain(MARK);
  });

  it("가족 요청: 올리기에는 링크만 싣고 확보 목록은 empty", async () => {
    const finish: ResearchFinish[] = [];
    const claim: ResearchClaim = {
      id: 1,
      attempts: 1,
      source: "family",
      question: { id: 9, body: "합성 질문" },
    };
    const queue = [claim];
    const api: ResearchClient = {
      researchClaim: () => Promise.resolve(queue.shift() ?? null),
      researchProgress: () => Promise.resolve(),
      researchFinish: (_id, body) => {
        finish.push(body);
        return Promise.resolve();
      },
      researchNeeds: () => Promise.resolve(),
      researchApproved: () => Promise.resolve({ enabled: true, items: [] }),
    };
    const s = setup(
      [json({ gap: true, kind: GAP }), search([HC_URL]), pick([MARK_SENTENCE])],
      { [HC_URL]: page(MARK_SENTENCE) },
      {
        api,
        useResearch: true,
        expand: () =>
          Promise.resolve({
            ok: true,
            model: "sonnet",
            expansion: { ...EMPTY_EXPANSION, domains: ["sleep"], topic: "잠들기 어려움" },
          }),
      },
    );
    await createResearcher(s.deps).runOne(signal);
    expect(finish).toMatchObject([
      { code: "found", sources: [{ url: HC_URL, quotes: [], summary: null, useClass: "다" }] },
    ]);
    expect(JSON.stringify(finish)).not.toContain(MARK);
    expect(needStatusItems(join(s.home, "research-needs"), true)).toMatchObject([
      { status: "searching" },
    ]);
  });
});

describe("B9 30일 규칙: 링크만 찾은 기록", () => {
  const now = new Date("2030-01-02T00:00:00.000Z");
  const linkOnlyRecord = record("a", [
    sourceOf(HC_URL, { quotes: [], summary: null, useClass: "다" }),
  ]);
  const q = (topic: string) => ({ domain: "sleep", topic, gap: GAP });
  it("같은 영역의 다른 주제는 다시 찾고, 같은 주제는 되풀이하지 않는다(가족 요청은 새로)", () => {
    expect(researchedRecently([linkOnlyRecord], q("밤중에 깨기"), now)).toBe(false);
    expect(researchedRecently([linkOnlyRecord], q("잠들기"), now)).toBe(true);
    expect(researchedRecently([linkOnlyRecord], q("잠들기"), now, true)).toBe(false);
    expect(researchedRecently([record("b", [sourceOf(CDC_URL)])], q("밤중에 깨기"), now)).toBe(
      true,
    );
  });
});

describe("B3·B9 옛 기록 정리", () => {
  function old() {
    const home = mkdtempSync(join(tmpdir(), "yj-scrub-"));
    const dir = join(home, "research");
    const needsDir = join(home, "research-needs");
    mkdirSync(needsDir, { recursive: true });
    const at = new Date("2030-01-01T00:00:00.000Z");
    const need = (topic: string) => {
      const key = recordNeed(
        needsDir,
        { domain: "sleep", topic, gap: GAP, search: true, questionId: topic.length },
        at,
      )?.key;
      if (!key) throw new Error("no key");
      setNeedResult(needsDir, key, "found");
      return key;
    };
    return { home, dir, needsDir, need };
  }

  it("healthychildren 의 인용·요약만 비우고 CDC 기록은 바이트까지 그대로, 두 번 돌려도 같다", () => {
    const { dir, needsDir, need } = old();
    writeRecord(dir, record("hc", [sourceOf(HC_URL)], "잠들기"));
    writeRecord(dir, record("cdc", [sourceOf(CDC_URL)], "밤에 자주 깨요"));
    writeFileSync(join(dir, "broken.json"), "{");
    const hcKey = need("잠들기");
    const cdcKey = need("밤에 자주 깨요");
    const done = join(needsDir, `${hcKey}.done.json`);
    writeFileSync(done, '{"at":"2029-01-01T00:00:00Z","status":"none"}');
    const bytes = (p: string) => readFileSync(p, "utf8");
    const cdcBefore = bytes(join(dir, "cdc.json"));
    const doneBefore = bytes(done);

    expect(scrubLinkRecords(dir)).toBe(1);
    expect(scrubNeedResults(dir, needsDir)).toBe(1);
    expect(readRecords(dir).find((r) => r.id === "hc")?.sources).toMatchObject([
      { quotes: [], summary: null, summaryReview: "skipped", useClass: "다" },
    ]);
    expect(bytes(join(dir, "cdc.json"))).toBe(cdcBefore);
    expect(bytes(done)).toBe(doneBefore);
    const result = (key: string) =>
      (JSON.parse(bytes(join(needsDir, `${key}.json`))) as { lastResult: string }).lastResult;
    expect(result(hcKey)).toBe("empty");
    expect(result(cdcKey)).toBe("found");
    const statuses = needStatusItems(needsDir, true).map((i) => i.status);
    expect(statuses.filter((s) => s === "secured")).toHaveLength(1);

    const after = allText(dir) + allText(needsDir);
    expect(scrubLinkRecords(dir)).toBe(0);
    expect(scrubNeedResults(dir, needsDir)).toBe(0);
    expect(allText(dir) + allText(needsDir)).toBe(after);
  });

  it("CDC 인용이 함께 있으면 「확보했어요」 그대로", () => {
    const { dir, needsDir, need } = old();
    writeRecord(dir, record("mix", [sourceOf(HC_URL), sourceOf(CDC_URL)]));
    need("잠들기");
    expect(scrubLinkRecords(dir)).toBe(1);
    expect(scrubNeedResults(dir, needsDir)).toBe(0);
    expect(needStatusItems(needsDir, true)).toMatchObject([{ status: "secured" }]);
  });

  it("미러는 「다」 항목만 지우고, 없으면 만들지 않는다", () => {
    const { home } = old();
    const path = join(home, "research-approved.json");
    expect(scrubMirror(path)).toBe(0);
    expect(existsSync(path)).toBe(false);
    const item = (id: number, url: string) => ({
      id,
      url,
      title: "합성",
      org: "합성",
      domain: "sleep",
      gapKind: GAP,
      quotes: ["합성 인용"],
      decidedAt: null,
    });
    writeFileSync(
      path,
      JSON.stringify({
        updatedAt: "2030-01-01T00:00:00.000Z",
        items: [item(1, HC_URL), item(2, CDC_URL)],
      }),
    );
    expect(scrubMirror(path)).toBe(1);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      updatedAt: "2030-01-01T00:00:00.000Z",
      items: [item(2, CDC_URL)],
    });
    expect(scrubMirror(path)).toBe(0);
  });

  it("워커가 조사원을 만들 때 정리하고 건수만 남긴다. 실패하면 scrub_error 만 남기고 이어 간다", () => {
    const { home, dir } = old();
    writeRecord(dir, record("hc", [sourceOf(HC_URL)]));
    const cfg = {
      ...loadConfig({ requireToken: false, file: join(home, "none.env"), env: {} }),
      research: true,
      home,
      dataDir: "",
      researchAllowlist: join(home, "allow.txt"),
    };
    writeFileSync(cfg.researchAllowlist, "cdc.gov | CDC\n");
    const logs: unknown[] = [];
    const o = { log: (_e: string, f?: unknown) => logs.push(f), ping: () => Promise.resolve() };
    const mirrorPath = join(home, "mirror-is-a-folder");
    mkdirSync(mirrorPath);
    writeFileSync(join(mirrorPath, "x"), "");
    expect(makeResearcher(cfg, { ...o, mirrorPath })).toBeDefined();
    expect(logs).toContainEqual({ step: "scrub", count: 1 });
    expect(allText(dir)).not.toContain(MARK);
  });
});

describe("B11 문서의 허용 목록", () => {
  it("docs/12 §9-2 의 호스트가 RESEARCH_HOSTS 와 똑같다", () => {
    const doc = readFileSync(join(REPO_ROOT, "docs", "12-ask-worker.md"), "utf8");
    const block = /```\r?\n(cdc\.gov \| CDC[\s\S]*?)```/.exec(doc)?.[1] ?? "";
    expect(parseAllowlist(block).allow.map((a) => a.host)).toEqual([...RESEARCH_HOSTS]);
  });
});
