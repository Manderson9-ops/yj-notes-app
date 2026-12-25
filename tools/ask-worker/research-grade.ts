// 글마다 이용 조건 등급을 정한다(docs/12 §9-2). 표시를 읽지 못하면 언제나 「다」다.
import { hostClass, linkOnly, type UseClass } from "../../shared/research-hosts.ts";
import { attrOf, jsonLdBlocks, links, textWithLabels, visibleHtml } from "./research-text.ts";

/** 주소·그림 파일 이름에 든 공공누리 유형 번호. */
const MARK_CODE = /licenseType([0-4])\.do|img_opentype0?([0-4])|copyright_level([0-4])/gi;
const MARK_NAME = /공공누리|KOGL/gi;
/** 표시 이름 뒤에서 유형을 찾는 범위. */
const MARK_WINDOW = 80;
const MARK_TYPE = /(?<![0-9])([0-9])\s*유형|유형\s*([0-9])(?![0-9])|type\s*([0-9])(?![0-9])/gi;
const NEGATED = /(?:적용|해당)[^.]{0,10}?(?:지\s*(?:않|아니)|제외|대상이\s*아)/;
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
/** 첨부를 찾지 않는 틀 영역. */
const SITE_CHROME: ReadonlySet<string> = new Set(["header", "nav", "footer"]);

interface Marks {
  types: Set<number>;
  /** 표시 이름은 있는데 유형도 이용 조건 이름도 읽지 못했다. */
  unread: boolean;
  negated: boolean;
}

function marksOf(html: string): Marks {
  const out: Marks = { types: new Set(), unread: false, negated: false };
  for (const m of html.matchAll(MARK_CODE)) out.types.add(Number(m.slice(1).find(Boolean)));
  const text = textWithLabels(html);
  for (const m of text.matchAll(MARK_NAME)) {
    const near = text.slice(m.index, m.index + MARK_WINDOW);
    if (NEGATED.test(near)) out.negated = true;
    let read = /출처\s*표시/.test(near);
    if (/변경\s*금지/.test(near)) {
      out.types.add(3);
      read = true;
    }
    for (const t of near.matchAll(MARK_TYPE)) {
      const n = Number(t.slice(1).find(Boolean));
      if (n > 4) continue;
      out.types.add(n);
      read = true;
    }
    if (!read) out.unread = true;
  }
  return out;
}

const restricted = (m: Marks): boolean => m.types.has(3) || m.types.has(4);

/**
 * 공공누리 표시 → 등급. 저장 허락(「가」「나」)은 화면에 보이는 표시에서만 얻고, 3·4 유형은 주석·숨긴 곳의 것도 센다.
 * 「적용되지 않는다」는 글이 있거나, 3·4 가 없는데 읽지 못한 표시가 있으면 「다」다.
 */
function koglClass(html: string): UseClass {
  const shown = marksOf(visibleHtml(html));
  if (shown.negated || shown.types.size === 0) return "다";
  if (restricted(shown) || restricted(marksOf(html))) return "나";
  return shown.unread ? "다" : "가";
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
  for (const { attrs, text } of links(visibleHtml(html, SITE_CHROME))) {
    const href = attrOf(attrs, "href").replace(/&amp;/g, "&");
    if (href === "" || href.startsWith("#") || /^javascript:/i.test(href)) continue;
    if (!/\.pdf\b/i.test([attrOf(attrs, "title"), text, href].join(" "))) continue;
    if (!URL.canParse(href, url)) continue;
    const u = new URL(href, url);
    if (u.protocol === "https:" && u.hostname === new URL(url).hostname) return u.href;
  }
  return null;
}
