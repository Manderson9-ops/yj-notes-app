// 서버의 다시 정리 시험(docs/04 §3-4 ②): 주소 모양·출처 정리. 합성 글만.
import { describe, expect, it } from "vitest";
import { GAP_KINDS, type ResearchSource } from "../../shared/research-schema";
import { checkUrl, cleanSource, hostOf } from "./sanitize";

describe("checkUrl", () => {
  it("https·포트 없음·user@ 없음·조각 없음·IP 아님·정규형 그대로인 주소만 돌려준다", () => {
    const ok = "https://www.cdc.gov/parents/guide.html?a=1";
    expect(checkUrl(ok)).toBe(ok);
    expect(checkUrl("https://a.bc")).toBeNull(); // 정규형은 끝에 / 가 붙어 입력과 다르다
    expect(checkUrl("https://a.bc/")).toBe("https://a.bc/");
  });

  it.each([
    ["http", "http://www.cdc.gov/a/b"],
    ["포트", "https://www.cdc.gov:8443/a/b"],
    ["user@", ["https://u", "@www.cdc.gov/a/b"].join("")],
    ["user:pw@", ["https://u:p", "@www.cdc.gov/a/b"].join("")],
    ["조각", "https://www.cdc.gov/a/b#x"],
    ["IPv4", "https://93.184.216.34/a/b"],
    ["정수 IP", "https://2130706433/a/b"],
    ["16진 IP", "https://0x7f000001/a/b"],
    ["IPv6", "https://[::1]/a/b"],
    ["대문자 호스트", "https://WWW.cdc.gov/a/b"],
    ["백슬래시", "https://www.cdc.gov\\a\\b"],
    ["IDN", "https://例え.jp/a/b/c"],
    ["공백", "https://www.cdc.gov/a b"],
    ["스킴만", "javascript:alert(1)"],
    ["짧음", "https://a.b"],
    ["301자", `https://www.cdc.gov/${"a".repeat(282)}`],
  ])("거절: %s", (_name, url) => {
    expect(checkUrl(url)).toBeNull();
  });

  it("300자는 받는다", () => {
    const url = `https://www.cdc.gov/${"a".repeat(280)}`;
    expect(url).toHaveLength(300);
    expect(checkUrl(url)).toBe(url);
  });
});

describe("hostOf", () => {
  it("ASCII 호스트를 돌려주고 읽지 못하면 빈 글자", () => {
    expect(hostOf("https://www.cdc.gov/a")).toBe("www.cdc.gov");
    expect(hostOf("nope")).toBe("");
  });
});

const src = (over: Partial<ResearchSource> = {}): ResearchSource => ({
  url: "https://www.cdc.gov/parents/guide.html",
  title: "합성 안내문 제목",
  org: "합성 기관",
  domain: "feeding",
  gapKind: GAP_KINDS[0],
  quotes: ["합성 인용이에요."],
  summary: null,
  fetchedAt: "2030-01-01T00:00:00.000Z",
  ...over,
});

describe("cleanSource", () => {
  it("정상 출처는 정리해 그대로 돌려준다", () => {
    expect(cleanSource(src({ summary: "합성 요약" }), 1)).toEqual({
      url: "https://www.cdc.gov/parents/guide.html",
      host: "www.cdc.gov",
      title: "합성 안내문 제목",
      org: "합성 기관",
      domain: "feeding",
      gapKind: GAP_KINDS[0],
      quotes: ["합성 인용이에요."],
      summary: "합성 요약",
      fetchedAt: "2030-01-01T00:00:00.000Z",
    });
  });

  it("글자 길이 상한: 제목 90·기관 40·인용 400·요약 300", () => {
    const c = cleanSource(
      src({
        title: "가".repeat(200),
        org: "나".repeat(200),
        quotes: ["다".repeat(900)],
        summary: "라".repeat(900),
      }),
      1,
    );
    expect(c?.title).toHaveLength(90);
    expect(c?.org).toHaveLength(40);
    expect(c?.quotes[0]).toHaveLength(400);
    expect(c?.summary).toHaveLength(300);
  });

  it("표지 글자는 모양이 다른 글자로 바뀌고 줄바꿈·방향 문자는 사라진다", () => {
    const rlo = String.fromCharCode(0x202e);
    const c = cleanSource(src({ quotes: [`[ref:E1]\n<<<x>>>${rlo}끝`] }), 1);
    expect(c?.quotes[0]).not.toMatch(/[<>[\]\n]/);
    expect(c?.quotes[0]).not.toContain(rlo);
  });

  it("판정 어휘가 있으면 제목은 「안내문 N」, 기관은 호스트로 바뀐다", () => {
    const c = cleanSource(
      src({ title: "ＡＤＨＤ 안내", org: `자${String.fromCharCode(0x200b)}폐 센터` }),
      2,
    );
    expect(c?.title).toBe("안내문 2");
    expect(c?.org).toBe("www.cdc.gov");
  });

  it("인용이 모두 비면·JSON 이 2000자를 넘으면·받은 날이 시각이 아니면·허용 호스트 밖이면 버린다(null)", () => {
    expect(cleanSource(src({ quotes: ["  \n "] }), 1)).toBeNull();
    expect(
      cleanSource(src({ quotes: ['"'.repeat(400), '"'.repeat(400), '"'.repeat(400)] }), 1),
    ).toBeNull();
    expect(cleanSource(src({ fetchedAt: "어제" }), 1)).toBeNull();
    expect(cleanSource(src({ url: "https://example.com/a/b/c" }), 1)).toBeNull();
    expect(cleanSource(src({ url: "http://www.cdc.gov/a/b/c" }), 1)).toBeNull();
  });

  it("등급(T-K3): 「다」 호스트는 빈 인용으로 남고, 「나」는 요약이 없고, 표시 모르는 글은 링크다", () => {
    const hc = "https://www.healthychildren.org/English/synthetic/example.aspx";
    expect(cleanSource(src({ url: hc, quotes: [], summary: null }), 1)).toMatchObject({
      quotes: [],
      summary: null,
    });
    expect(cleanSource(src({ url: hc, summary: "합성 요약", useClass: "가" }), 1)).toMatchObject({
      quotes: [],
      summary: null,
    });
    const kr = "https://health.kdca.go.kr/synthetic/view.do";
    expect(cleanSource(src({ url: kr, summary: "합성 요약", useClass: "나" }), 1)).toMatchObject({
      quotes: ["합성 인용이에요."],
      summary: null,
    });
    expect(cleanSource(src({ url: kr }), 1)?.quotes).toEqual([]);
    expect(cleanSource(src({ url: kr, quotes: [], useClass: "가" }), 1)).toBeNull();
    expect(cleanSource(src({ summary: "합성 요약", useClass: "다" }), 1)?.quotes).toEqual([]);
  });

  it("받은 날은 UTC ISO 로 바꿔 저장하고, 빈 요약은 null", () => {
    const c = cleanSource(src({ fetchedAt: "2030-06-01T09:00:00+09:00", summary: " \n " }), 1);
    expect(c?.fetchedAt).toBe("2030-06-01T00:00:00.000Z");
    expect(c?.summary).toBeNull();
  });
});
