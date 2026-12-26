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
import { afterAll, describe, expect, it, vi } from "vitest";
import { hostClass, linkOnly, RESEARCH_HOSTS, stricter } from "../../shared/research-hosts.ts";
import type { ResearchFinish } from "../../shared/research-schema.ts";
import { createClaudeRunner, researchEnv, type ClaudeRunner } from "./claude.ts";
import type { ResearchClaim, ResearchClient } from "./client.ts";
import { loadConfig, REPO_ROOT } from "./config.ts";
import { EMPTY_EXPANSION } from "./expand.ts";
import { makeFakeClaude, removeFakeClaudes } from "./fake-claude.ts";
import { goodAnswer, PACK, review } from "./fixtures.ts";
import { createLogger } from "./logger.ts";
import { makePdf } from "./pdf-fixture.ts";
import { answerQuestion, type PipelineDeps } from "./pipeline.ts";
import { createResearcher, runResearch, type ResearchDeps } from "./research.ts";
import { fetchPage, parseAllowlist, PDF_MAX_BYTES, type HttpFetch } from "./research-fetch.ts";
import { attachedPdf, pageClass } from "./research-grade.ts";
import { readMirror, scrubMirror } from "./research-mirror.ts";
import { PDF_TIMEOUT_MS, pdfEnv, pdfParagraphs } from "./research-pdf.ts";
import {
  buildResearchSection,
  foundMaterialLines,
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
import { main, makePipelineDeps, makeResearcher, scrubStored } from "./worker.ts";

// 파일에 쓴 내용과 띄운 프로세스를 모두 모은다(원래 동작은 그대로)
const spy = vi.hoisted(() => ({
  writes: [] as { path: string; text: string }[],
  spawns: [] as { args: string[]; env: Record<string, string> }[],
}));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const seen =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A): void => {
      spy.writes.push({ path: String(a[0]), text: String(a[1]) });
      fn(...a);
    };
  return {
    ...fs,
    writeFileSync: seen(fs.writeFileSync),
    appendFileSync: seen(fs.appendFileSync),
  };
});
vi.mock("node:child_process", async (original) => {
  const cp = await original<typeof import("node:child_process")>();
  return {
    ...cp,
    spawn: (bin: string, args: string[], options: { env: Record<string, string> }) => {
      spy.spawns.push({ args, env: options.env });
      return cp.spawn(bin, args, options);
    },
  };
});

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

type Body = string | Uint8Array | { to: string };
function mockFetch(routes: Record<string, Body>): HttpFetch & { urls: string[] } {
  const urls: string[] = [];
  const f = (url: string) => {
    urls.push(url);
    const body = routes[url];
    if (body === undefined) return Promise.reject(new Error("offline"));
    if (typeof body === "object" && "to" in body)
      return Promise.resolve(new Response(null, { status: 302, headers: { location: body.to } }));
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
  it("태그·문자 참조·「제」 없는 꼴을 읽고, 여러 유형이면 엄격한 쪽", () => {
    const type1 = '<img src="/img/img_opentype01.png">';
    for (const html of [
      "공공누리 제1유형 또는 제4유형",
      `${type1}<p>공공누리 <b>제4유형</b></p>`,
      `${type1}<p>공공누리 4유형</p>`,
      `${type1}<p>공공누리&nbsp;제&nbsp;4유형</p>`,
      '<a href="/LicenseType4.do">a</a><a href="/licenseType1.do">b</a>',
      `${type1}<p>공공누리 "출처표시+상업적이용금지+변경금지" 조건</p>`,
      '<img src="/a.png" alt="공공누리 제4유형">',
      `${type1}<div hidden>공공누리 제4유형</div>`,
      `${type1}<!-- licenseType3.do -->`,
    ])
      expect(kr(html), html).toBe("나");
  });
  it("확실하지 않으면 「가」가 아니다: 앞선 유형·부정·이름 없는 조건·먼 유형·그림 파일 이름", () => {
    const type1 = '<img src="/img/img_opentype01.png">';
    const far = "합성 설명이에요 ".repeat(12);
    const strict: [string, "나" | "다"][] = [
      [`${type1}<p>제4유형(공공누리 출처표시)</p>`, "다"],
      ["공공누리 제1유형이 아닙니다", "다"],
      ["공공누리 제1유형 표시가 없는 자료는 이용할 수 없습니다", "다"],
      [`${type1}<p>공공저작물 자유이용허락 : 출처표시, 상업적 이용금지, 변경금지</p>`, "나"],
      [`${type1}<p>공공누리 출처표시 ${far}제4유형</p>`, "다"],
      [`${type1}<img src="/img/kogl_type4.png">`, "나"],
      [`${type1}<p>상업적 이용금지</p>`, "다"],
      [`${type1}<p>${far}무단 전재 및 재배포 금지</p>`, "다"],
      [`${type1}<p>${far}2유형</p>`, "다"],
      [`${type1}<img src="/img/img_opentype02.png">`, "다"],
      [`${type1}<!-- licenseType2.do -->`, "다"],
      ["licenseType1.do licenseType0.do", "다"],
      ["이 자료는 아닌 경우를 빼고 공공누리 제1유형", "다"],
      [`${type1}<p>이 표시는 아래 자료에 적용되지 않습니다</p>`, "다"],
      [`${type1}<p>사진과 그림은 이용허락 대상에서 제외됩니다</p>`, "다"],
      [`${type1}<p>내용을 변경할 수 없습니다</p>`, "다"],
      [`${type1}<p>저작권자의 허락 없이 사용할 수 없습니다</p>`, "다"],
      [`${type1}<p>CC BY-NC-ND 4.0</p>`, "다"],
      [`${type1}<p>이용허락 유형 : 4</p>`, "다"],
      [`${type1}<p>${far}제４유형</p>`, "다"],
      ['<img src="/img/img_opentype04.png"><p>이 표시는 적용되지 않습니다</p>', "다"],
      ['<img src="/img/img_opentype04.png"><p>이 자료는 공공누리 자료가 아닙니다</p>', "다"],
      ["다음은 적용되지 않습니다: 공공누리 제4유형", "다"],
    ];
    for (const [html, cls] of strict) expect(kr(html), html).toBe(cls);
    const sure = `<img src="/img/kogl-type1.png" alt="OPEN 공공누리 공공저작물 자유이용허락-본 저작물은 “공공누리 제1유형(출처표시)” 조건에 따라 이용할 수 있습니다.">`;
    expect(kr(sure)).toBe("가");
  });
  it("인라인 style 로 숨긴 표시는 보이는 것으로 치지 않는다", () => {
    const type1 = '<img src="/img/img_opentype01.png">';
    for (const html of [
      `<div style="display:none">${type1}</div>`,
      `<div style="color:red; VISIBILITY : hidden">${type1}</div>`,
      '<img style="display: none !important" src="/img/img_opentype01.png">',
      `<div style="/**/display:none">${type1}</div>`,
      `<div style="${"color:red;".repeat(120)}display:none">${type1}</div>`,
    ])
      expect(kr(html), html).toBe("다");
    expect(kr(`<div style="display:block">${type1}</div>`)).toBe("가");
    const pdf = '<div style="display:none"><a href="/old.pdf">o</a></div><a href="/g.pdf">g</a>';
    expect(attachedPdf(KR_URL, pdf)).toBe("https://health.kdca.go.kr/g.pdf");
    for (const cls of ["footer-wrap", "siteFooter"])
      expect(
        attachedPdf(
          KR_URL,
          `<div class="${cls}"><a href="/p.pdf">p</a></div><a href="/g.pdf">g</a>`,
        ),
      ).toBe("https://health.kdca.go.kr/g.pdf");
  });
  it("읽지 못한 표시·「적용되지 않는다」는 다, 3·4 를 읽었으면 나", () => {
    const type1 = '<img src="/img/img_opentype01.png">';
    expect(kr("공공누리 제1유형이 적용되지 않습니다")).toBe("다");
    expect(kr(`${type1}<p>공공누리 적용 대상이 아닙니다</p>`)).toBe("다");
    expect(kr(`${type1}<p>KOGL 안내</p>`)).toBe("다");
    expect(kr(`${type1}<p>공공누리 제7유형</p>`)).toBe("다");
    expect(kr("공공누리 출처표시")).toBe("다");
    expect(kr(`${type1}<p>공공누리 제1유형(출처표시)</p>`)).toBe("가");
    expect(kr(`<img src="/img/img_opentype04.png"><p>공공누리 유형을 확인하세요</p>`)).toBe("나");
  });
  it("화면에 없는 표시(주석·script·hidden)만 있으면 다", () => {
    for (const html of [
      "<!-- <img src='img_opentype01.png'> -->",
      "<script>var a='licenseType1.do'</script>",
      "<div hidden>공공누리 제1유형</div>",
      '<div aria-hidden="true"><img src="img_opentype01.png"></div>',
      "<!-- <img src='img_opentype04.png'> -->",
    ])
      expect(kr(html), html).toBe("다");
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
    const at = (path: string, html = "") => pageClass(`https://www.who.int${path}`, html);
    const ld = (body: string) => `<script type="application/ld+json">{${body}}</script>`;
    const who = (path: string, body = "") => at(path, body === "" ? "" : ld(body));
    expect(who("/news/item/24-04-2019-synthetic")).toBe("가");
    expect(who("/news/item/12-11-2016-synthetic")).toBe("가");
    expect(who("/news/item/11-11-2016-synthetic")).toBe("다");
    expect(who("/a", '"datePublished": "2019-04-24T00:00:00"')).toBe("가");
    expect(who("/a", '"datePublished": "2 April 2019"')).toBe("가");
    expect(who("/a", '"datePublished": "3 May 2012"')).toBe("다");
    expect(who("/a")).toBe("다");
  });
  it("WHO 날짜: 여럿이면 가장 이른 것, 없는 날·주석 안·스크립트 밖은 읽지 않는다", () => {
    const at = (path: string, html = "") => pageClass(`https://www.who.int${path}`, html);
    const ld = (day: string) =>
      `<script type="application/ld+json">{"datePublished":"${day}"}</script>`;
    expect(at("/a", ld("2020-01-01") + ld("2010-01-01"))).toBe("다");
    expect(at("/a", ld("2020-01-01") + ld("2021-01-01"))).toBe("가");
    expect(at("/a", ld("2020-01-01") + ld("언젠가"))).toBe("다");
    expect(at("/a", ld("2020-13-01"))).toBe("다");
    expect(at("/a", `<!-- ${ld("2020-01-01")} -->`)).toBe("다");
    expect(at("/a", '<p>"datePublished":"2020-01-01"</p>')).toBe("다");
    expect(at("/a/99-99-9999")).toBe("다");
    expect(at("/a/31-02-2020", ld("2020-01-01"))).toBe("다");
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
  it("머리·메뉴·꼬리말·주석의 PDF 는 건너뛰고, 자식 태그·따옴표 없는 href·속성 안의 > 를 읽는다", () => {
    const pick = (html: string) => attachedPdf(KR_URL, html);
    const base = "https://health.kdca.go.kr";
    const chrome = `<header><a href="/h.pdf">h</a></header><nav><a href="/n.pdf">n</a></nav>
<!-- <a href="/old.pdf">old</a> --><script>'<a href="/s.pdf">s</a>'</script>`;
    const foot = '<footer><a href="/privacy.pdf">개인정보</a></footer>';
    expect(pick(`${chrome}${foot}<a href="/guide.pdf">안내</a>`)).toBe(`${base}/guide.pdf`);
    expect(pick(foot)).toBeNull();
    expect(pick('<a href="/down.do?id=1"><span>자료.pdf</span></a>')).toBe(`${base}/down.do?id=1`);
    expect(pick("<a href=/files/u.pdf>u</a>")).toBe(`${base}/files/u.pdf`);
    expect(pick('<a data-x="a>b" href="/q.pdf">q</a>')).toBe(`${base}/q.pdf`);
  });
  it("틀은 id·class·role 로도 가리고, 글 머리의 첨부와 닫히지 않은 틀 뒤의 첨부는 찾는다", () => {
    const pick = (html: string) => attachedPdf(KR_URL, html);
    const base = "https://health.kdca.go.kr";
    const privacy = '<a href="/privacy.pdf">개인정보</a>';
    for (const [open, close] of [
      ['<div id="footer">', "</div>"],
      ['<div class="wrap gnb">', "</div>"],
      ['<ul role="contentinfo"><li>', "</li></ul>"],
      ['<div id="nav"><div>안</div>', "</div>"],
    ])
      expect(pick(`${open ?? ""}${privacy}${close ?? ""}<a href="/g.pdf">g</a>`), open).toBe(
        `${base}/g.pdf`,
      );
    expect(pick('<article><header><a href="/att.pdf">a</a></header></article>')).toBe(
      `${base}/att.pdf`,
    );
    expect(pick('<main><header><a href="/att.pdf">a</a></header></main>')).toBe(`${base}/att.pdf`);
    expect(pick('<nav><a href="/menu">메뉴</a><div><a href="/att.pdf">a</a></div>')).toBe(
      `${base}/att.pdf`,
    );
    expect(pick('<body class="nav"><a href="/att.pdf">a</a></body>')).toBe(`${base}/att.pdf`);
  });
  it("첨부가 다른 허용 호스트로 리디렉트되면 그 글은 붙이지 않는다", async () => {
    const pdfUrl = "https://health.kdca.go.kr/files/a.pdf";
    const other = "https://i-nuri.go.kr/files/b.pdf";
    const s = setup([pick([KO_PDF, KO])], {
      [KR_URL]: page(KO, `${TYPE4}<a href="/files/a.pdf">첨부</a>`),
      [pdfUrl]: { to: other },
      [other]: makePdf([KO_PDF]),
    });
    const { record: r } = await run(s.deps, KR_URL);
    expect(s.fetch.urls).toEqual([KR_URL, pdfUrl, other]);
    expect(r.sources).toMatchObject([{ url: KR_URL, quotes: [KO] }]);
    expect(r.sources[0]?.quotes).toEqual([KO]); // PDF 문장은 인용에 없다
  });
  it("WHO 글의 첨부는 찾지 않는다", async () => {
    const url = "https://www.who.int/news/item/24-04-2019-synthetic";
    const s = setup([pick([KO], ""), json({ pass: true })], {
      [url]: page(KO, '<a href="/a.pdf">첨부</a>'),
      "https://www.who.int/a.pdf": makePdf([KO_PDF]),
    });
    expect((await run(s.deps, url)).record.sources).toMatchObject([{ useClass: "가" }]);
    expect(s.fetch.urls).toEqual([url]);
  });
  it("찾기로 받은 PDF 의 제목은 후보 제목", async () => {
    const url = "https://www.cdc.gov/a.pdf";
    const long = Array.from({ length: 45 }, () => KO);
    const s = setup([search([url]), pick([KO], ""), json({ pass: true })], {
      [url]: makePdf(long),
    });
    const { record: r } = await runResearch(
      s.deps,
      { domain: "sleep", topic: "", kind: GAP },
      signal,
    );
    expect(r.sources).toMatchObject([{ title: "합성 후보", org: "CDC" }]);
  });
  it("링크만 남길 후보는 뒤로 미뤄 쓸 글이 있는 후보를 연다", async () => {
    const hc2 = "https://www.healthychildren.org/synthetic/second.aspx";
    const s = setup([search([HC_URL, hc2, CDC_URL]), pick([KO], ""), pick([KO])], {
      [HC_URL]: page(KO),
      [hc2]: page(KO),
      [CDC_URL]: page(KO),
    });
    await runResearch(s.deps, { domain: "sleep", topic: "", kind: GAP }, signal);
    expect(s.fetch.urls).toEqual([CDC_URL, HC_URL]);
  });
  it("PDF 는 12 MB 까지 받는다(2 MB 를 넘는 것은 통과)", async () => {
    const get = (size: number) => {
      const url = "https://www.cdc.gov/big.pdf";
      const fetch = mockFetch({ [url]: new Uint8Array(size) });
      return fetchPage(url, LIST, { fetch, signal });
    };
    expect(PDF_MAX_BYTES).toBe(12 * 1024 * 1024);
    await expect(get(2 * 1024 * 1024 + 1)).resolves.toMatchObject({ ok: true });
    await expect(get(PDF_MAX_BYTES)).resolves.toMatchObject({ ok: true });
    await expect(get(PDF_MAX_BYTES + 1)).resolves.toMatchObject({ code: "fetch_failed" });
  });
  it("파이썬에는 PATH·SYSTEMROOT 만 넘기고, 시간을 넘기면 빈 결과", async () => {
    expect(pdfEnv({ Path: "p", SystemRoot: "s", ASK_WORKER_TOKEN: "t", DATA_DIR: "d" })).toEqual({
      Path: "p",
      SystemRoot: "s",
    });
    expect(PDF_TIMEOUT_MS).toBe(20_000);
    vi.stubEnv("ASK_WORKER_TOKEN", "synthetic");
    spy.spawns.length = 0;
    await expect(
      pdfParagraphs(makePdf([KO]), { pythonBin: PYTHON, signal, timeoutMs: 1 }),
    ).resolves.toEqual([]);
    vi.unstubAllEnvs();
    const [call] = spy.spawns.filter((c) => c.args[1]?.endsWith("pdf_text.py"));
    expect(Object.keys(call?.env ?? {}).map((k) => k.toUpperCase())).toEqual(
      expect.not.arrayContaining(["ASK_WORKER_TOKEN"]),
    );
    expect(Object.keys(call?.env ?? {}).length).toBeLessThanOrEqual(2);
  });
  it("워커가 만든 조사원이 PDF 를 파이썬으로 읽어 인용을 남긴다", async () => {
    const home = mkdtempSync(join(tmpdir(), "yj-wire-"));
    const url = "https://www.cdc.gov/a.pdf";
    const cfg = {
      ...loadConfig({ requireToken: false, file: join(home, "none.env"), env: {} }),
      research: true,
      home,
      dataDir: "",
      pythonBin: PYTHON,
      researchAllowlist: join(home, "allow.txt"),
    };
    writeFileSync(cfg.researchAllowlist, "cdc.gov | CDC\n");
    const outputs: unknown[] = [{ relevant: true, quotes: [KO], summary: "" }, { pass: true }];
    const runClaude: ClaudeRunner = () =>
      Promise.resolve({ output: outputs.shift(), model: "opus", ms: 1 });
    const claims: ResearchClaim[] = [{ id: 1, attempts: 1, source: "admin", url, domain: "sleep" }];
    const client = {
      researchClaim: () => Promise.resolve(claims.shift() ?? null),
      researchProgress: () => Promise.resolve(),
      researchFinish: () => Promise.resolve(),
      researchNeeds: () => Promise.resolve(),
      researchApproved: () => Promise.resolve({ enabled: true, items: [] }),
    } as ResearchClient;
    const r = makeResearcher(cfg, {
      log: () => undefined,
      ping: () => Promise.resolve(),
      fetch: mockFetch({ [url]: makePdf(Array.from({ length: 45 }, () => KO)) }),
      client,
      runClaude,
    });
    await r?.runOne(signal);
    expect(readRecords(join(home, "research"))[0]?.sources).toMatchObject([{ quotes: [KO] }]);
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
    // 로그 콜백에서 던지면 조사기의 catch 가 삼키므로 모아 두고 끝에서 본다
    const leaks: string[] = [];
    let checks = 0;
    s.deps.log = (event, fields) => {
      write(event, fields);
      checks += 1;
      if (allText(s.home).includes(MARK)) leaks.push(`log ${event}`);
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
    spy.writes.length = 0; // 여기부터 조사·답이 쓰는 모든 내용을 모은다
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

    // 답 다시 쓰기: 워커의 배선(makePipelineDeps)과 같은 홈의 가짜 claude 실행 파일
    s.fake.setPlan([json(goodAnswer()), json(review())]);
    const cfg = {
      ...loadConfig({ requireToken: false, file: join(s.home, "none.env"), env: {} }),
      home: s.home,
    };
    const pipeline: PipelineDeps = {
      ...makePipelineDeps(
        cfg,
        { dataDir: "", cacheDir: join(s.home, "cache") },
        undefined,
        s.deps.dir,
        mirror,
      ),
      runClaude: createClaudeRunner({
        bin: s.fake.bin,
        argsPrefix: s.fake.argsPrefix,
        home: s.home,
        timeoutMs: 20_000,
      }),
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
      today: () => "2030-01-02",
      buildPack: () => Promise.resolve(PACK),
      targetScore: 0,
      minPublishScore: 0,
    };
    await answerQuestion(pipeline, { body: "잠을 안 자요", askedBy: "테스트", redFlag: false });
    const asked = s.fake.seen().map((c) => c.stdin);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.join("\n")).not.toContain(MARK);
    expect(existsSync(join(s.home, "work"))).toBe(true);
    expect(readdirSync(join(s.home, "logs")).length).toBeGreaterThan(0);
    expect(allText(s.home)).not.toContain(MARK);
    const inHome = spy.writes.filter((w) => w.path.startsWith(s.home));
    expect(inHome.some((w) => w.path.endsWith(".json.tmp"))).toBe(true);
    expect(inHome.filter((w) => w.text.includes(MARK)).map((w) => w.path)).toEqual([]);
    expect(leaks).toEqual([]);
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

describe("굵은 글씨 소제목의 대상(T-K5 3번 검사)", () => {
  const QUOTE = "Offer one calm bedtime routine every evening.";
  const sourceUnder = async (label: string) => {
    const s = setup(
      [
        json({
          relevant: true,
          quotes: [QUOTE],
          summary: "합성 요약이에요",
          age: "ages 2 to 5 years",
        }),
        json({ pass: true }),
      ],
      {
        [CDC_URL]: page(
          "This page is for ages 2 to 5 years.",
          `<p><strong>${label}</strong></p><p>${QUOTE}</p>`,
        ),
      },
      { find: { revise: { brief: new Map() } } as unknown as NonNullable<ResearchDeps["find"]> },
    );
    const out = await run(s.deps, CDC_URL);
    return out.record.sources[0];
  };

  it("나이 식이 없는 다른 나이대 소제목 아래면 나이를 저장하지 않는다", async () => {
    const source = await sourceUnder("Teens");
    expect(source?.quotes).toEqual([QUOTE]);
    expect(source?.ageMin).toBeUndefined();
    expect(source?.context?.[0]?.heading).toContain("Teens");
  });

  it("어린아이 소제목 아래면 나이를 저장한다", async () => {
    expect((await sourceUnder("Toddlers"))?.ageMin).toBe(24);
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

    expect(scrubLinkRecords(dir)).toEqual({ changed: 1, failed: 1 }); // broken.json
    expect(scrubNeedResults(dir, needsDir)).toEqual({ changed: 1, failed: 0 });
    expect(JSON.parse(bytes(join(dir, "hc.json")))).toMatchObject({
      sources: [{ quotes: [], summary: null, summaryReview: "skipped", useClass: "다" }],
    });
    expect(bytes(join(dir, "cdc.json"))).toBe(cdcBefore);
    expect(bytes(done)).toBe(doneBefore);
    const result = (key: string) =>
      (JSON.parse(bytes(join(needsDir, `${key}.json`))) as { lastResult: string }).lastResult;
    expect(result(hcKey)).toBe("empty");
    expect(result(cdcKey)).toBe("found");
    const statuses = needStatusItems(needsDir, true).map((i) => i.status);
    expect(statuses.filter((s) => s === "secured")).toHaveLength(1);

    const after = allText(dir) + allText(needsDir);
    expect(scrubLinkRecords(dir).changed).toBe(0);
    expect(scrubNeedResults(dir, needsDir).changed).toBe(0);
    expect(allText(dir) + allText(needsDir)).toBe(after);
  });

  it("CDC 인용이 함께 있으면 「확보했어요」 그대로", () => {
    const { dir, needsDir, need } = old();
    writeRecord(dir, record("mix", [sourceOf(HC_URL), sourceOf(CDC_URL)]));
    need("잠들기");
    expect(scrubLinkRecords(dir).changed).toBe(1);
    expect(scrubNeedResults(dir, needsDir).changed).toBe(0);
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

  const item = (id: number, url: string) => ({
    id,
    url,
    title: "합성",
    org: "합성",
    domain: "sleep",
    gapKind: GAP,
    quotes: [MARK_SENTENCE],
    decidedAt: null,
  });
  const mirrorText = (url: string) =>
    JSON.stringify({ updatedAt: "2030-01-01T00:00:00.000Z", items: [item(1, url)] });
  const collect = () => {
    const logs: unknown[] = [];
    return { logs, log: (e: string, f?: object) => logs.push({ e, ...f }) };
  };

  it("기록·확보 목록·미러를 모두 정리하고 건수를 남긴다", () => {
    const { home, dir, needsDir, need } = old();
    writeRecord(dir, record("hc", [sourceOf(HC_URL)]));
    const key = need("잠들기");
    const mirror = join(home, "research-approved.json");
    writeFileSync(mirror, mirrorText(HC_URL));
    const c = collect();
    scrubStored({ home, dataDir: "" }, c.log);
    expect(c.logs).toEqual([{ e: "research_step", step: "scrub", count: 3 }]);
    expect(allText(home)).not.toContain(MARK);
    expect(readFileSync(join(needsDir, `${key}.json`), "utf8")).toContain('"empty"');
  });

  it("쓰기에 실패하면 scrub_error 와 건수를 남기고 다음 정리를 한다. 그래도 묶음에는 안 실린다", () => {
    const { home, dir } = old();
    writeRecord(dir, record("hc", [sourceOf(HC_URL)]));
    mkdirSync(join(dir, "hc.json.tmp")); // 임시 파일 자리가 폴더면 쓰기가 실패한다
    const mirror = join(home, "research-approved.json");
    writeFileSync(mirror, mirrorText(HC_URL));
    const c = collect();
    scrubStored({ home, dataDir: "" }, c.log);
    expect(c.logs).toEqual([
      { e: "research_step", step: "scrub", count: 1 },
      { e: "research_off", code: "scrub_error", count: 2 },
    ]);
    expect(readFileSync(join(dir, "hc.json"), "utf8")).toContain(MARK); // 파일에는 남아 있다
    expect(readFileSync(mirror, "utf8")).not.toContain(MARK);
    const q = { domains: ["sleep"], topic: "" };
    expect(buildResearchSection(readRecords(dir), q)).toBeNull();
    expect(foundMaterialLines(readRecords(dir), { domain: "sleep", topic: "" })).toEqual([]);
  });

  it("미러를 읽지 못해도 scrub_error", () => {
    const { home } = old();
    mkdirSync(join(home, "research-approved.json"));
    const c = collect();
    scrubStored({ home, dataDir: "" }, c.log);
    expect(c.logs).toContainEqual({ e: "research_off", code: "scrub_error", count: 1 });
  });

  it("쓰다 멈춘 임시 파일을 지우고, 깨진 미러는 빈 목록으로 다시 쓴다", () => {
    const { home, dir } = old();
    writeRecord(dir, record("cdc", [sourceOf(CDC_URL)]));
    writeFileSync(join(dir, "x.json.tmp"), MARK);
    const mirror = join(home, "research-approved.json");
    writeFileSync(mirror, mirrorText(HC_URL).slice(0, -3));
    writeFileSync(`${mirror}.tmp`, MARK);
    expect(scrubLinkRecords(dir)).toEqual({ changed: 1, failed: 0 });
    expect(scrubMirror(mirror)).toBe(2);
    expect(JSON.parse(readFileSync(mirror, "utf8"))).toMatchObject({ items: [] });
    expect(readdirSync(dir)).toEqual(["cdc.json"]);
    expect(existsSync(`${mirror}.tmp`)).toBe(false);
  });

  it("등급이 없는 옛 WHO 기록은 주소 날짜로 정하고, 모르면 비운다", () => {
    const { dir } = old();
    const who = (path: string) => `https://www.who.int${path}`;
    writeRecord(dir, record("a", [sourceOf(who("/news/item/01-01-2010-synthetic"))]));
    writeRecord(dir, record("b", [sourceOf(who("/synthetic"))]));
    writeRecord(dir, record("c", [sourceOf(who("/news/item/24-04-2019-synthetic"))]));
    writeRecord(dir, record("d", [sourceOf(who("/synthetic"), { useClass: "가" })]));
    const quoted = () =>
      readRecords(dir)
        .filter((r) => (r.sources[0]?.quotes.length ?? 0) > 0)
        .map((r) => r.id)
        .sort();
    expect(quoted()).toEqual(["c", "d"]); // 정리 전에도 읽을 때 거른다
    expect(scrubLinkRecords(dir)).toEqual({ changed: 2, failed: 0 });
    expect(quoted()).toEqual(["c", "d"]);
  });

  it("main 은 ASK_RESEARCH=0 · --once 여도 정리한다", async () => {
    const profile = mkdtempSync(join(tmpdir(), "yj-main-"));
    const home = join(profile, ".yj-ask");
    const data = mkdtempSync(join(tmpdir(), "yj-main-data-"));
    mkdirSync(home, { recursive: true });
    writeFileSync(
      join(home, "worker.env"),
      `APP_ORIGIN=http://127.0.0.1:9\nASK_WORKER_TOKEN=${"x".repeat(32)}\nDATA_DIR=${data}\nASK_AUTH_PAUSE=0\n`,
    );
    writeRecord(join(home, "research"), record("hc", [sourceOf(HC_URL)]));
    vi.stubEnv("USERPROFILE", profile);
    try {
      await main(["--once"]).catch(() => undefined); // 서버가 없어 claim 은 실패한다
    } finally {
      vi.unstubAllEnvs();
    }
    expect(allText(join(home, "research"))).not.toContain(MARK);
  });
});

describe("B11 문서의 허용 목록", () => {
  it("docs/12 §9-2 의 호스트가 RESEARCH_HOSTS 와 똑같다", () => {
    const doc = readFileSync(join(REPO_ROOT, "docs", "12-ask-worker.md"), "utf8");
    const block = /```\r?\n(cdc\.gov \| CDC[\s\S]*?)```/.exec(doc)?.[1] ?? "";
    expect(parseAllowlist(block).allow.map((a) => a.host)).toEqual([...RESEARCH_HOSTS]);
  });
});
