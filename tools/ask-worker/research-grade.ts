// 글마다 이용 조건 등급을 정한다(docs/12 §9-2). 표시를 읽지 못하면 언제나 「다」다.
import { hostClass, stricter, type UseClass } from "../../shared/research-hosts.ts";

const KOGL =
  /licenseType([0-4])\.do|img_opentype0?([0-4])|copyright_level([0-4])|공공누리[^<>]{0,40}?제\s*([0-4])\s*유형/g;
/** WHO 가 비영리 번역·개작을 허용하기 시작한 날. */
const WHO_OPEN_FROM = "2016-11-12";
const MONTH_DAY = /(?:^|[/_-])(\d{2})-(\d{2})-(\d{4})(?=[-/]|$)/;
const PUBLISHED =
  /"datePublished"\s*:\s*"(?:(\d{4}-\d{2}-\d{2})|(\d{1,2})\s+([A-Za-z]+)\s+(\d{4}))/;
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** 공공누리 표시 → 등급. 여럿이면 가장 엄격한 것, 없으면 「다」. */
function koglClass(html: string): UseClass {
  let out: UseClass | null = null;
  for (const m of html.matchAll(KOGL)) {
    const n = Number(m.slice(1).find(Boolean));
    out = stricter(out ?? "가", n >= 3 ? "나" : "가");
  }
  return out ?? "다";
}

/** `datePublished` → 연-월-일. 「2 April 2019」 꼴도 읽는다. 못 읽으면 빈 글자. */
function publishedDay(html: string): string {
  const m = PUBLISHED.exec(html);
  if (!m) return "";
  if (m[1]) return m[1];
  const month = MONTHS.indexOf((m[3] ?? "").toLowerCase()) + 1;
  if (month === 0) return "";
  return [m[4], String(month).padStart(2, "0"), (m[2] ?? "").padStart(2, "0")].join("-");
}

function whoClass(url: string, html: string): UseClass {
  const inUrl = MONTH_DAY.exec(new URL(url).pathname);
  const day = inUrl ? [inUrl[3], inUrl[2], inUrl[1]].join("-") : publishedDay(html);
  return day >= WHO_OPEN_FROM ? "가" : "다";
}

export function pageClass(url: string, html: string): UseClass {
  const host = new URL(url).hostname;
  const c = hostClass(host);
  if (c !== "page") return c;
  return host === "who.int" || host.endsWith(".who.int") ? whoClass(url, html) : koglClass(html);
}

const A_TAG = /<a\s([^<>]{1,2000})>([^<]{0,300})/gi;
const attr = (attrs: string, name: string): string =>
  new RegExp("(?:^|\\s)" + name + "\\s*=\\s*[\"']([^\"']{0,1000})[\"']", "i").exec(attrs)?.[1] ??
  "";

/** 같은 호스트의 첫 PDF 첨부 주소. 없으면 null. 자바스크립트 내려받기(href="#")는 따라가지 않는다. */
export function attachedPdf(url: string, html: string): string | null {
  for (const [, attrs = "", text = ""] of html.matchAll(A_TAG)) {
    const href = attr(attrs, "href").replace(/&amp;/g, "&");
    if (href === "" || href.startsWith("#") || /^javascript:/i.test(href)) continue;
    if (!/\.pdf\b/i.test([attr(attrs, "title"), text, href].join(" "))) continue;
    if (!URL.canParse(href, url)) continue;
    const u = new URL(href, url);
    if (u.protocol === "https:" && u.hostname === new URL(url).hostname) return u.href;
  }
  return null;
}
