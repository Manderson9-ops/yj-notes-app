// 글마다 이용 조건 등급을 정한다(docs/12 §9-2). 표시를 읽지 못하면 언제나 「다」다.
import { hostClass, linkOnly, type UseClass } from "../../shared/research-hosts.ts";
import {
  attrOf,
  jsonLdBlocks,
  links,
  textWithLabels,
  visibleHtml,
  withoutChrome,
} from "./research-text.ts";

/** 주소·그림 파일 이름에 든 공공누리 유형 번호. */
const MARK_CODE =
  /licenseType([0-4])\.do|img_opentype0?([0-4])|copyright_level([0-4])|kogl[\w-]{0,20}?type[_-]?0?([0-4])/gi;
const MARK_NAME = /공공누리|KOGL|공공저작물\s*자유\s*이용\s*허락/gi;
/** 표시 이름 뒤에서 유형을 찾는 범위. */
const MARK_WINDOW = 80;
/** 표시 이름 앞에서 부정·조건 말을 찾는 범위. */
const MARK_LEAD = 40;
const MARK_TYPE = /(?<![0-9])([0-9])\s*유형|유형\s*:?\s*([0-9])(?![0-9])|type\s*([0-9])(?![0-9])/gi;
/** 표시를 부정하는 말: 있으면 「다」. */
const NEGATED =
  /(?:적용|해당|유형|표시)[^.]{0,10}?(?:지\s*(?:않|아니|아닙)|제외|대상이\s*아|아니|아닙|아닌|아님|없)/;
/** 표시 둘레에 있으면 「가」라고 확신하지 않는 말. */
const DOUBT = /아니|아닙|아닌|아님|않|없|못|제외|불가|금지/;
/** 표시 앞쪽이나 그림 표시 곁의 분명한 부정: 있으면 「다」. 제4유형의 「변경금지」는 걸리지 않는다. */
const DENIED = /적용되지\s*않|(?:공공누리|KOGL)[^.]{0,20}?자료가\s*(?:아니|아닙|아닌)/i;
/** 글 어디에든 있으면 「가」라고 확신하지 않는 이용 조건 말. */
const CONDITION =
  /(?:변경|상업|영리|배포|전재|복제|개작)[^.]{0,12}?(?:금지|불가)|비영리|BY-N[CD]|(?:변경|상업|영리|이용|사용|적용|허락)[^.]{0,20}?(?:수\s*없|않|제외)/i;
/** WHO 가 비영리 번역·개작을 허용하기 시작한 날. */
const WHO_OPEN_FROM = "2016-11-12";
const MONTH_DAY = /(?:^|[/_-])(\d{2})-(\d{2})-(\d{4})(?=[-/]|$)/;
const PUBLISHED = /"datePublished"\s*:\s*"([^"]{0,60})"/g;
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
interface Marks {
  types: Set<number>;
  /** 표시 이름은 있는데 유형 번호도 「변경금지」도 읽지 못했다. */
  unread: boolean;
  negated: boolean;
  /** 표시 둘레에 부정·조건일 수 있는 말이 있다. */
  doubted: boolean;
}

/** 유형을 찾을 글. 전각 숫자·기호는 보통 글자로 맞춘다. */
const markText = (html: string): string => textWithLabels(html).normalize("NFKC");

const typeOf = (m: RegExpMatchArray): number => Number(m.slice(1).find(Boolean));

function marksOf(html: string): Marks {
  const out: Marks = { types: new Set(), unread: false, negated: false, doubted: false };
  for (const m of html.matchAll(MARK_CODE)) out.types.add(typeOf(m));
  const text = markText(html);
  if (DENIED.test(text)) out.negated = true;
  for (const m of text.matchAll(MARK_NAME)) {
    const near = text.slice(m.index, m.index + MARK_WINDOW);
    if (NEGATED.test(near)) out.negated = true;
    if (DOUBT.test(text.slice(Math.max(0, m.index - MARK_LEAD), m.index) + near))
      out.doubted = true;
    let read = false;
    if (/변경\s*금지/.test(near)) {
      out.types.add(3);
      read = true;
    }
    for (const t of near.matchAll(MARK_TYPE)) {
      const n = typeOf(t);
      if (n > 4) continue;
      out.types.add(n);
      read = true;
    }
    if (!read) out.unread = true;
  }
  return out;
}

/**
 * 공공누리 표시 → 등급. **확실할 때만 느슨하게** 정한다.
 * - 저장 허락(「가」「나」)은 화면에 보이는 글·그림에서 읽은 표시가 있을 때만 얻는다. 표시를 부정하는 말이 있으면 「다」다.
 * - 3·4 유형이 하나라도 있으면(주석·숨긴 곳 포함) 「나」다.
 * - 「가」는 유형이 0·1·2 가운데 정확히 한 가지이고 읽지 못한 표시, 부정·조건 말, 다른 유형 숫자가 하나도 없을 때뿐이다.
 *   그 밖은 모두 「다」다.
 */
function koglClass(html: string): UseClass {
  const visible = visibleHtml(html);
  const shown = marksOf(visible);
  if (shown.negated || shown.types.size === 0) return "다";
  const types = new Set([...shown.types, ...marksOf(html).types]);
  if (types.has(3) || types.has(4)) return "나";
  const [only] = types;
  const text = markText(visible);
  const sure =
    types.size === 1 &&
    !shown.unread &&
    !shown.doubted &&
    !CONDITION.test(text) &&
    [...text.matchAll(MARK_TYPE)].every((m) => typeOf(m) === only);
  return sure ? "가" : "다";
}

/** 달력에 있는 날이면 연-월-일, 아니면 빈 글자. */
function isoDay(year: string, month: number, day: string): string {
  const d = new Date(Date.UTC(Number(year), month - 1, Number(day)));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === Number(day)
    ? d.toISOString().slice(0, 10)
    : "";
}

/**
 * JSON-LD 의 `datePublished`(「2019-04-02」 · 「2 April 2019」). 여럿이면 가장 이른 날.
 * 없거나 하나라도 읽지 못하면 빈 글자.
 */
function publishedDay(html: string): string {
  const days: string[] = [];
  for (const block of jsonLdBlocks(html))
    for (const [, value = ""] of block.matchAll(PUBLISHED)) {
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
      const words = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(value);
      const day = iso
        ? isoDay(iso[1] ?? "", Number(iso[2]), iso[3] ?? "")
        : words
          ? isoDay(
              words[3] ?? "",
              MONTHS.indexOf((words[2] ?? "").toLowerCase()) + 1,
              words[1] ?? "",
            )
          : "";
      if (day === "") return "";
      days.push(day);
    }
  return days.sort()[0] ?? "";
}

function whoClass(url: string, html: string): UseClass {
  const inUrl = MONTH_DAY.exec(new URL(url).pathname);
  const day = inUrl ? isoDay(inUrl[3] ?? "", Number(inUrl[2]), inUrl[1] ?? "") : publishedDay(html);
  return day >= WHO_OPEN_FROM ? "가" : "다";
}

export function pageClass(url: string, html: string): UseClass {
  const host = new URL(url).hostname;
  const c = hostClass(host);
  if (c !== "page") return c;
  return host === "who.int" || host.endsWith(".who.int") ? whoClass(url, html) : koglClass(html);
}

/**
 * 저장돼 있는 출처의 글을 쓰면 안 되는가. 「다」 호스트이거나, 글마다 정하는 호스트인데 「다」로 적혔거나,
 * 등급이 없는 옛 기록이고 주소만으로는 「다」가 아니라고 할 수 없으면 참.
 */
export function storedLinkOnly(s: { url: string; useClass?: UseClass | undefined }): boolean {
  if (linkOnly(s.url) || s.useClass === "다") return true;
  return s.useClass === undefined && pageClass(s.url, "") === "다";
}

/** 같은 호스트의 첫 PDF 첨부 주소. 없으면 null. 자바스크립트 내려받기(href="#")는 따라가지 않는다. */
export function attachedPdf(url: string, html: string): string | null {
  for (const { attrs, text } of links(withoutChrome(visibleHtml(html)))) {
    const href = attrOf(attrs, "href").replace(/&amp;/g, "&");
    if (href === "" || href.startsWith("#") || /^javascript:/i.test(href)) continue;
    if (!/\.pdf\b/i.test([attrOf(attrs, "title"), text, href].join(" "))) continue;
    if (!URL.canParse(href, url)) continue;
    const u = new URL(href, url);
    if (u.protocol === "https:" && u.hostname === new URL(url).hostname) return u.href;
  }
  return null;
}
