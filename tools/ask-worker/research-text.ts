// 근거 빈칸 조사(T-G1)의 글 처리: 주제 문구 검사, 본문 뽑기, 글자 대조, 요약 검사, 화면에 보일 ref. 전부 순수 함수.
import { hasForbiddenWord } from "../../shared/ask-forbidden.ts";
import { ILLNESS } from "./checks.ts";
import { looksNamed } from "./topic-names.ts";

// ── 주제 문구 검사(docs/04 §3-3) ─────────────────────────────

export const DATE = /\d{4}\s*[-./년]\s*\d{1,2}|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\/\d{1,2}/;
export const LONG_NUMBER = /\d{4,}/;
const DISEASE =
  /천식|아토피|폐렴|장염|중이염|뇌전증|간질|증후군|당뇨|심장병|백혈병|수두|독감|코로나|수족구|결막염|비염|틱|autism|asperger|epilepsy/i;
export const ORG = /어린이집|유치원|학교|학원|병원|의원|센터|[가-힣]{1,8}반(?![가-힣])/;
// 이름이 붙었는지는 가리지 않는다: 호칭 낱말이 있으면 문구를 버린다(놓치는 쪽보다 버리는 쪽).
export const PERSON =
  /친구|선생|원장|누나|언니|오빠|동생|(?<![가-힣])형(?![가-힣])|[가-힣]{2}형(?![가-힣])|[가-힣]씨(?![가-힣])/;

/** 실명 목록 파일 내용 → 낱말(소문자, 공백 제거). 빈 줄·`#` 줄은 뺀다. */
export function parseDenylist(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"))
    .map((l) => l.toLowerCase().replace(/\s+/g, ""));
}

/** 문장부호·가운뎃점·붙임표를 없앤 꼴(「테스트.아이」). */
const unpunct = (s: string): string => s.replace(/[\s\p{P}\p{S}\p{Cf}ㆍᆞ]+/gu, "");

/** 실명 목록의 낱말이 글에 있는가. 공백을 없앤 꼴과 문장부호까지 없앤 꼴로 견준다. */
export function hasDenied(text: string, denylist: readonly string[]): boolean {
  const packed = text.toLowerCase().replace(/\s+/g, "");
  const bare = unpunct(packed);
  return denylist.some((w) => {
    const b = unpunct(w);
    return packed.includes(w) || (b !== "" && bare.includes(b));
  });
}

/**
 * 검색에 실어도 되는 주제 문구면 정리한 값, 아니면 빈 문자열.
 * 실명 목록이 없거나 비었으면 항상 빈 문자열(fail closed).
 */
export function checkTopic(topic: string, denylist: readonly string[] | null): string {
  if (!denylist || denylist.length === 0) return "";
  const t = topic
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (t === "" || t.length > 40) return "";
  if (hasDenied(t, denylist) || looksNamed(t)) return "";
  const bad = [DATE, LONG_NUMBER, DISEASE, ILLNESS, ORG, PERSON].some((re) => re.test(t));
  return bad || hasForbiddenWord(t) ? "" : t;
}

// ── 판정에 넘길 근거 DB 행 ──────────────────────────────────

const EVIDENCE_HEAD = "## B-2. 행동 근거 DB";
const MILESTONE_HEAD = "## B-4. 이정표";
const EVIDENCE_LINE = /^- \[ref: ([^\]]+)\] (.*)$/;
const MILESTONE_ABSENT = /^- (.+개월 점검표에는 없음\(.+\))$/;
const CAVEATS = / \/ (?:한계|금기|말할 수 없는 것) /;
const TITLE_PART = 100;

/** 근거 묶음(context.py)의 근거 DB·이정표 구역에서만 `ref: 짧은 제목` 을 뽑는다(이정표 구역은 「없음」 줄도). 가족 기록·가이드 구역은 읽지 않는다. */
export function evidenceRows(pack: string): string[] {
  const rows: string[] = [];
  let section: "evidence" | "milestone" | null = null;
  for (const line of pack.split("\n")) {
    if (line.startsWith("## ")) {
      section = line.startsWith(EVIDENCE_HEAD)
        ? "evidence"
        : line.startsWith(MILESTONE_HEAD)
          ? "milestone"
          : null;
      continue;
    }
    if (section === null) continue;
    const m = EVIDENCE_LINE.exec(line);
    if (!m) {
      const absent = section === "milestone" ? MILESTONE_ABSENT.exec(line) : null;
      if (absent?.[1]) rows.push(absent[1]);
      continue;
    }
    const [, ref = "", text = ""] = m;
    const title = (text.split(CAVEATS)[0] ?? "")
      .split(" / ")
      .map((p) => p.slice(0, TITLE_PART))
      .join(" / ");
    rows.push(`${ref}: ${title}`);
  }
  return rows;
}

// ── 본문 뽑기 ───────────────────────────────────────────────

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e.startsWith("#")) {
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const BLOCK = new Set(
  "address article aside blockquote body br caption dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead title tr ul".split(
    " ",
  ),
);
const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));

// 아래 처리는 모두 입력 길이에 비례한다. 되짚는 정규식은 악성 페이지에서 워커를 몇 분씩 멈춘다(동기 처리라 제한 시간도 못 끊는다).

/** 길이를 바꾸지 않는 소문자화(영문 태그 이름 찾기용). */
const lowerAscii = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

const RAW = /<!--|<(script|style|noscript|template|svg|title)(?![\w:-])/g;
const RAW_BUT_TITLE = /<!--|<(script|style|noscript|template|svg)(?![\w:-])/g;

/** 주석과 글이 아닌 요소를 버린다. 닫히지 않았으면 나머지를 버린다. */
function dropRaw(src: string, open = RAW): string {
  const lower = lowerAscii(src);
  open.lastIndex = 0;
  let out = "";
  let pos = 0;
  for (let m = open.exec(lower); m; m = open.exec(lower)) {
    out += `${src.slice(pos, m.index)} `;
    const close = m[1] ? `</${m[1]}` : "-->";
    // `<!-->` 도 닫힌 주석이다
    const at = lower.indexOf(close, m.index + (m[1] ? m[0].length : 2));
    const end = at < 0 ? -1 : m[1] ? lower.indexOf(">", at) : at + close.length - 1;
    if (end < 0) return out;
    pos = end + 1;
    open.lastIndex = pos;
  }
  return out + src.slice(pos);
}

export function pageTitle(source: string): string {
  const html = dropRaw(source, RAW_BUT_TITLE); // 주석·svg 안의 title 은 문서 제목이 아니다
  const lower = lowerAscii(html);
  const at = lower.search(/<title(?![\w:-])/);
  const from = at < 0 ? -1 : lower.indexOf(">", at);
  const to = from < 0 ? -1 : lower.indexOf("</title", from);
  if (to < 0) return "";
  return decodeEntities(html.slice(from + 1, Math.min(to, from + 500)))
    .replace(/\s+/g, " ")
    .trim();
}

interface Tag {
  start: number;
  end: number;
  closing: boolean;
  name: string;
  attrs: string;
}

/** 태그를 앞에서부터 한 번만 훑는다. 따옴표 안의 `>` 는 태그 끝이 아니다. */
function* tags(src: string): Generator<Tag> {
  const head = /<(\/?)([a-zA-Z][\w:-]*)/y;
  let i = src.indexOf("<");
  while (i >= 0) {
    head.lastIndex = i;
    const m = head.exec(src);
    if (!m) {
      i = src.indexOf("<", i + 1);
      continue;
    }
    let k = head.lastIndex;
    let prev = "";
    for (; k < src.length; k++) {
      const c = src.charAt(k);
      if (c === ">" || c === "<") break;
      if (prev === "=" && (c === '"' || c === "'")) {
        const close = src.indexOf(c, k + 1);
        k = close < 0 ? src.length : close;
      }
      if (!/\s/.test(c)) prev = c;
    }
    if (k >= src.length) {
      // 끝까지 닫히지 않은 태그·따옴표: 브라우저처럼 나머지를 보이지 않는 것으로 버린다
      yield { start: i, end: src.length, closing: false, name: "", attrs: "" };
      return;
    }
    if (src[k] === "<") {
      i = k; // 닫히지 않은 `<` 는 글로 둔다
      continue;
    }
    yield {
      start: i,
      end: k + 1,
      closing: m[1] === "/",
      name: (m[2] ?? "").toLowerCase(),
      attrs: src.slice(head.lastIndex, k),
    };
    i = src.indexOf("<", k + 1);
  }
}

/** 인라인 style 로 숨겼는가. style 이 있는데 값을 읽지 못하면 숨긴 것으로 본다. CSS 파일·class 로 숨긴 것은 알 수 없다. */
function styleHidden(attrs: string): boolean {
  const style = attrOf(attrs, "style").replace(/\/\*[\s\S]*?\*\//g, "");
  if (style === "") return /(?:^|\s)style\s*=\s*(?:"[^"]|'[^']|[^\s"'>])/i.test(attrs);
  return /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(style);
}

function isHidden(attrs: string): boolean {
  if (/aria-hidden\s*=\s*["']?true/i.test(attrs)) return true;
  return /(?:^|\s)hidden(?=\s|=|\/|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'));
}

/** 문단 하나와 그 글이 시작한 블록. 목록 안의 글은 `li`, 제목은 `h1`~`h6`, 나머지는 `p`. */
export interface Block {
  tag: string;
  text: string;
}

const HEADING = /^h[1-6]$/;

/** 보이는 글을 블록 태그에서 문단으로 나눈다. 스크립트·주석·숨긴 요소는 버린다. */
export function extractParagraphs(html: string): string[] {
  return extractBlocks(html).map((b) => b.text);
}

export function extractBlocks(html: string): Block[] {
  const src = dropRaw(html);
  const out: Block[] = [];
  let buf = "";
  let skip: { name: string; depth: number } | null = null;
  let last = 0;
  let lists = 0;
  let heading = "";
  const flush = () => {
    const p = decodeEntities(buf).replace(/\s+/g, " ").trim();
    if (p !== "") out.push({ tag: heading || (lists > 0 ? "li" : "p"), text: p });
    buf = "";
  };
  for (const t of tags(src)) {
    if (!skip) buf += src.slice(last, t.start);
    last = t.end;
    const selfClosed = VOID.has(t.name) || t.attrs.trimEnd().endsWith("/");
    if (skip) {
      if (t.name === skip.name && !selfClosed) {
        skip.depth += t.closing ? -1 : 1;
        if (skip.depth === 0) skip = null;
      }
      continue;
    }
    if (BLOCK.has(t.name)) flush();
    if (HEADING.test(t.name)) heading = t.closing ? "" : t.name;
    if (t.name === "ul" || t.name === "ol") lists = Math.max(0, lists + (t.closing ? -1 : 1));
    if (!t.closing && !selfClosed && isHidden(t.attrs)) skip = { name: t.name, depth: 1 };
  }
  if (!skip) buf += src.slice(last);
  flush();
  return out;
}

/** 보이는 마크업만: 주석·script·svg 와 hidden·인라인 style 로 숨긴 요소를 버린다(태그와 속성은 남긴다). */
export function visibleHtml(html: string): string {
  const src = dropRaw(html);
  let out = "";
  let skip: { name: string; depth: number } | null = null;
  let last = 0;
  for (const t of tags(src)) {
    if (!skip) out += src.slice(last, t.start);
    last = t.end;
    const selfClosed = VOID.has(t.name) || t.attrs.trimEnd().endsWith("/");
    if (skip) {
      if (t.name === skip.name && !selfClosed) {
        skip.depth += t.closing ? -1 : 1;
        if (skip.depth === 0) skip = null;
      }
      continue;
    }
    const gone = !t.closing && (isHidden(t.attrs) || styleHidden(t.attrs));
    if (gone && !selfClosed) skip = { name: t.name, depth: 1 };
    else if (!gone && t.name !== "") out += src.slice(t.start, t.end);
  }
  return skip ? out : out + src.slice(last);
}

const CHROME_TAGS: ReadonlySet<string> = new Set(["header", "nav", "footer"]);
/** nav 는 본문 class 에도 흔해 정확히 같을 때만, 나머지는 이름의 한 조각이어도 틀로 본다. */
const CHROME_WORD = /^nav$|(?:^|[-_])(?:footer|gnb|contentinfo)(?=$|[-_])/i;
const CONTENT_TAGS: ReadonlySet<string> = new Set(["article", "main"]);

/**
 * 틀 영역(머리·메뉴·꼬리말)을 뺀다: `header`·`nav`·`footer` 요소와 id·class·role 이 footer·gnb·nav·contentinfo 인 요소.
 * `article`·`main` 안의 `header` 는 글의 머리라서 남긴다. 닫히지 않은 요소는 어디서 끝나는지 몰라 빼지 않는다.
 */
export function withoutChrome(html: string): string {
  const open = new Map<string, { start: number; chrome: boolean }[]>();
  const cut: [number, number][] = [];
  let content = 0;
  for (const t of tags(html)) {
    if (t.name === "" || VOID.has(t.name) || t.attrs.trimEnd().endsWith("/")) continue;
    const stack = open.get(t.name) ?? [];
    open.set(t.name, stack);
    if (t.closing) {
      const from = stack.pop();
      if (!from) continue;
      if (CONTENT_TAGS.has(t.name)) content--;
      if (from.chrome) cut.push([from.start, t.end]);
      continue;
    }
    const words = ["id", "class", "role"].flatMap((n) => attrOf(t.attrs, n).split(/\s+/));
    const chrome =
      !["html", "body", "main", "article"].includes(t.name) &&
      ((CHROME_TAGS.has(t.name) && !(t.name === "header" && content > 0)) ||
        words.some((w) => CHROME_WORD.test(w.replace(/([a-z])(?=[A-Z])/g, "$1-"))));
    stack.push({ start: t.start, chrome });
    if (CONTENT_TAGS.has(t.name)) content++;
  }
  let out = "";
  let at = 0;
  for (const [start, end] of cut.sort((p, q) => p[0] - q[0])) {
    if (start >= at) out += `${html.slice(at, start)} `;
    at = Math.max(at, end);
  }
  return out + html.slice(at);
}

const attrPattern = (name: string): RegExp =>
  new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]{0,1000})"|'([^']{0,1000})'|([^\\s"'>]{1,1000}))`,
    "i",
  );

/** 태그의 속성 값(따옴표 없는 값 포함). 없으면 빈 글자. */
export function attrOf(attrs: string, name: string): string {
  const m = attrPattern(name).exec(attrs);
  return m?.[1] ?? m?.[2] ?? m?.[3] ?? "";
}

/** 태그를 벗긴 글. 그림·링크의 설명 속성(alt·title·aria-label)은 글로 남긴다. */
export function textWithLabels(html: string): string {
  let out = "";
  let last = 0;
  for (const t of tags(html)) {
    out += `${html.slice(last, t.start)} `;
    for (const name of ["alt", "title", "aria-label"]) out += `${attrOf(t.attrs, name)} `;
    last = t.end;
  }
  return decodeEntities(out + html.slice(last)).replace(/\s+/g, " ");
}

/** a 태그의 속성과 안쪽 글(자식 태그는 벗긴다). */
export function links(html: string): { attrs: string; text: string }[] {
  const out: { attrs: string; text: string }[] = [];
  let open: { attrs: string; text: string } | null = null;
  let last = 0;
  for (const t of tags(html)) {
    if (open && open.text.length < 300) open.text += html.slice(last, t.start).slice(0, 300);
    last = t.end;
    if (t.name !== "a") continue;
    if (open) out.push(open);
    open = t.closing ? null : { attrs: t.attrs, text: "" };
  }
  if (open) out.push(open);
  return out;
}

const RAW_HEAD = /<!--|<script(?![\w:-])/g;

/** `application/ld+json` 스크립트의 내용. 주석 안의 것은 뺀다. */
export function jsonLdBlocks(html: string): string[] {
  const lower = lowerAscii(html);
  const out: string[] = [];
  const head = new RegExp(RAW_HEAD);
  for (let m = head.exec(lower); m; m = head.exec(lower)) {
    const comment = m[0] === "<!--";
    const open = comment ? m.index + 2 : lower.indexOf(">", m.index);
    const close = open < 0 ? -1 : lower.indexOf(comment ? "-->" : "</script", open);
    if (close < 0) break;
    if (!comment && lower.slice(m.index, open).includes("application/ld+json"))
      out.push(html.slice(open + 1, close));
    head.lastIndex = close + 1;
  }
  return out;
}

// ── 글자 대조 ───────────────────────────────────────────────

export const QUOTE_MIN = 20;
export const QUOTE_MAX = 400;

/** 공백·따옴표·줄표의 모양만 맞춘다. map[i] = 맞춘 글 i번째 글자의 원문 위치. */
function fold(s: string): { text: string; map: number[] } {
  // 한 글자씩 이어 붙인 문자열을 매번 살피면 긴 문단에서 제곱으로 느려진다
  const parts: string[] = [];
  const map: number[] = [];
  let spaced = false;
  for (let i = 0; i < s.length; i++) {
    let c = s.charAt(i);
    if (/\s/.test(c)) c = " ";
    else if (/[\u2018\u2019\u201a\u2032]/.test(c)) c = "'";
    else if (/[\u201c\u201d\u201e\u2033]/.test(c)) c = '"';
    else if (/[\u2010-\u2015\u2212]/.test(c)) c = "-";
    if (c === " " && spaced) continue;
    spaced = c === " ";
    parts.push(c);
    map.push(i);
  }
  return { text: parts.join(""), map };
}

// 문장 경계. 조각을 받으면 앞의 부정어가 빠져 뜻이 뒤집힐 수 있다.
const SENTENCE_BEFORE = /[.!?]["')\]]*\s["'([]*$/;
const OPENERS_ONLY = /^["'([]*$/;
const SENTENCE_AFTER = /^[.!?]*["')\]]*(?=\s|$)/;
const SENTENCE_END = /[.!?]["')\]]*$/;
const ABBREVIATION = /\b(?:e\.g|i\.e|etc|vs|approx|Dr|Mr|Mrs|St)\.["')\]]*\s?["'([]*$/i;
// 경계로 보지 않는 앞 낱말: 안에 마침표가 있는 꼴(U.S., p.m.)과 대문자 한 글자(이름 머리글자)
const DOTTED_OR_INITIAL = /(?:\p{L}\.\p{L}[\p{L}.]*|(?<![\p{L}\p{N}])\p{Lu})\.["')\]]*\s["'([]*$/u;
const AROUND = 16;

/** text 의 [at, end) 가 문장 처음에서 시작해 문장 끝에서 끝나면 끝 부호까지의 위치, 아니면 -1. */
function sentenceEnd(text: string, at: number, end: number): number {
  const head = text.slice(Math.max(0, at - AROUND), at);
  const starts =
    (at <= AROUND && OPENERS_ONLY.test(head)) ||
    (SENTENCE_BEFORE.test(head) && !ABBREVIATION.test(head) && !DOTTED_OR_INITIAL.test(head));
  if (!starts) return -1;
  const tail = SENTENCE_AFTER.exec(text.slice(end, end + AROUND));
  if (!tail) return -1;
  const stop = end + tail[0].length;
  if (stop === text.length) return stop;
  // 뒤가 소문자·숫자로 이어지면 그 마침표는 줄임말이다(`6 mo. only if …`)
  if (/^\s*[\p{Ll}\p{N}]/u.test(text.slice(stop, stop + AROUND))) return -1;
  const last = text.slice(Math.max(0, stop - AROUND), stop);
  return SENTENCE_END.test(last) && !ABBREVIATION.test(last) ? stop : -1;
}

/** 고른 글이 한 문단의 온전한 문장(하나 또는 이어진 여럿)이면 **원문 구간**을, 아니면 null. */
export function matchQuote(candidate: string, paragraphs: readonly string[]): string | null {
  if (candidate.length > QUOTE_MAX * 4) return null;
  const needle = fold(candidate.trim())
    .text.replace(/^["']+|["']+$/g, "")
    .trim();
  if (needle.length < QUOTE_MIN || needle.length > QUOTE_MAX) return null;
  if (/^[a-z]/.test(needle)) return null; // 소문자로 시작하면 문장 중간이다
  for (const p of paragraphs) {
    const hay = fold(p);
    for (
      let at = hay.text.indexOf(needle);
      at >= 0;
      at = hay.text.indexOf(needle, at + needle.length)
    ) {
      const stop = sentenceEnd(hay.text, at, at + needle.length);
      if (stop < 0) continue;
      const from = hay.map[at] ?? 0;
      const span = p.slice(from, (hay.map[stop - 1] ?? from) + 1);
      if (span.length <= QUOTE_MAX) return span;
    }
  }
  return null;
}

// ── 인용의 앞뒤 글 · 대상 나이(T-K5) ─────────────────────────

export const CONTEXT_MAX = 300;

export interface QuoteContext {
  /** 위 제목들을 큰 것부터(없으면 빈 글): 「h2 / h3」. 목록 안의 글이면 끝에 「/ 목록 바로 앞 문단」. */
  heading: string;
  prev: string;
  paragraph: string;
  next: string;
}

/** 인용이 든 문단과 그 둘레. 못 찾으면 모두 빈 글. */
export function quoteContext(blocks: readonly Block[], quote: string): QuoteContext {
  const needle = fold(quote.trim()).text;
  const at = needle === "" ? -1 : blocks.findIndex((b) => fold(b.text).text.includes(needle));
  const cut = (i: number): string => (i < 0 ? "" : (blocks[i]?.text ?? "").slice(0, CONTEXT_MAX));
  if (at < 0) return { heading: "", prev: "", paragraph: "", next: "" };
  // 목록 안의 글은 목록 앞 문단(「하지 마세요:」)도, 그 위의 진짜 제목도 함께 본다
  let start = at;
  while (blocks[at]?.tag === "li" && start > 0 && blocks[start - 1]?.tag === "li") start--;
  const lead = blocks[at]?.tag === "li" ? start - 1 : -1;
  // 가장 가까운 제목에서 위로 거슬러, 더 높은 단계의 제목을 차례로 모은다(작은 제목이 「하지 말 것」을 가리지 않게)
  const heads: number[] = [];
  let level = 7;
  for (let i = lead >= 0 ? lead : at - 1; i >= 0 && level > 1; i--) {
    const tag = blocks[i]?.tag ?? "";
    if (!HEADING.test(tag) || Number(tag.slice(1)) >= level) continue;
    level = Number(tag.slice(1));
    heads.unshift(i);
  }
  const heading = [...heads, ...(lead >= 0 && !heads.includes(lead) ? [lead] : [])]
    .map(cut)
    .filter(Boolean)
    .join(" / ");
  return { heading, prev: cut(at - 1), paragraph: cut(at), next: cut(at + 1) };
}

/** 낱말 뒤의 조사. 「까지」「부터」는 넣지 않는다(뜻이 바뀐다). */
const PARTICLE = /(?:에게|을|를|의|은|는|이|가|용)$/;

export const AGE_PHRASE_MAX = 120;
/** 나이 구절이 든 문장(여럿이면 이어 붙인 것)의 한도. 넘으면 잘라 싣지 않고 모름으로 본다. */
export const AGE_SENTENCE_MAX = 900;

const CLOSERS = /[.!?。]+["')\]]*(?=\s|$)/g;
const MORE_ABBREVIATION = /\b(?:ca|no|yrs?|mos?|incl|esp|max|min)\.["')\]]*\s["'([]*$/i;

/** 문장이 끝나는 자리들(끝 포함). 줄임말 같으면 나누지 않는다: 덜 나누면 더 많이 막는다. */
function sentenceCuts(text: string): number[] {
  const cuts = [0];
  for (const m of text.matchAll(CLOSERS)) {
    const stop = m.index + m[0].length;
    const head = text.slice(Math.max(0, stop - AROUND), stop + 1);
    if (ABBREVIATION.test(head) || MORE_ABBREVIATION.test(head) || DOTTED_OR_INITIAL.test(head))
      continue;
    if (/^\s*[\p{Ll}\p{Nd}]/u.test(text.slice(stop, stop + AROUND))) continue;
    cuts.push(stop);
  }
  cuts.push(text.length);
  return cuts;
}

// 구절 밖의 절에 있으면 범위를 바꿀 수 있는 말. 넓게 잡는다(막는 쪽으로 틀리는 것은 괜찮다).
const AGE_QUALIFIER =
  /\b(?:less|under|below|younger|older|up|until|till|before|after|over|above|beyond|than|from|least|most|birth|born|not|no|never|except|excluding|unless|prior|onwards?|upwards?|minimum|maximum|max|min|newborns?|infants?|avoid|stop|without|first|within|through|thru|almost|nearly|limit|cut-?off|unsuitable|skip|ends?|lasts?|continue|other|another|average|developmental|related|too|wrong|dangerous|siblings?)\b|n't\b|[<>≤≥+~]|미만|이하|이상|초과|이전|이후|전(?!문|체|반)|후(?!기)|까지|부터|보다|아닌|아니|않|제외|말고|넘|지나|지난|아래|상한|최대|최소|피하|피해|금지|그만|끝나|다른|마지막|밑으|동생|누나|오빠|언니|어리|어린(?!이)|못|안\s*(?:된|돼|되)/;
/** 다른 나이 식: 숫자, 단위·이음말이 붙은 영어 수, 우리말 나이. */
const OTHER_AGE =
  /\p{Nd}|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen)\b[\s-]*(?:years?|months?|weeks?|yrs?|to|through|and|or)\b|(?:첫|한|두|세|네|다섯)\s*(?:돌|살)/u;
/** 앞 절이 이렇게 끝나거나 뒤 절이 이렇게 시작하면 세미콜론·줄 너머의 조건이다(`2 years; or younger`). */
const DANGLING_BEFORE =
  /(?:\b(?:than|under|below|least|most|to|from|before|until|till|over|above|not|no|of|up|and|or|except|excluding|birth)|\p{Nd})\s*$/u;
const DANGLING_AFTER =
  /^\s*(?:(?:(?:and|or|but)\s+)?(?:not\b|younger|under|less|below|older|over|up\b|more|above|beyond|before|after|until)|\p{Nd}|이하|미만|이상|초과|전(?!문|체|반)|이전|이후|까지|부터|위(?!한|해))/u;
/**
 * 구절과 맞닿은 말은 허용 목록으로 본다: 막을 말을 다 적을 수는 없다(`through 2 years`·`by age 2 years`·`24개월 이내`).
 * 앞은 나이를 가리키는 말을 건너뛴 다음 낱말, 뒤는 바로 다음 낱말이 여기에 없으면 모르는 것으로 본다.
 */
const NEAR_SKIP = new Set(["age", "ages", "aged", "만"]);
const NEAR_BEFORE = new Set(
  (
    "for are is suit suits child children kid kids toddler toddlers preschooler preschoolers " +
    "아이 아이들 어린이 유아 영유아 아동 대상 생후"
  ).split(" "),
);
const NEAR_AFTER = new Set(
  (
    "old olds child children kid kids toddler toddlers preschooler preschoolers " +
    "아이 아이들 어린이 유아 영유아 아동 대상 자녀"
  ).split(" "),
);

/** 나이인지 기간인지 모르는 꼴(`for 2 years`). 뒤에 아이를 가리키는 말이 있어야 나이로 본다. */
const BARE_SPAN = /^(?:for\s+)?\d+(?:\s*(?:-|to)\s*\d+)?[\s-]*(?:years?|months?|yrs?|mos?)$/;
/** 마침표로 끊었지만 앞 문장의 나이를 바꾸는 말(`2 years. Or younger.`). */
const NEXT_SENTENCE =
  /^\s*(?:or|and)\s+(?:younger|under|less|below|older|over|up|above|more|before|after)\b/;

function nearOk(needle: string, left: string, right: string): boolean {
  const words = left.match(/[\p{L}\p{N}]+/gu) ?? [];
  while (NEAR_SKIP.has(words.at(-1) ?? "")) words.pop();
  const last = words.at(-1);
  const leftOk =
    last === undefined ||
    needle.startsWith("for ") ||
    NEAR_BEFORE.has(last) ||
    /[은는]$/.test(last) ||
    (last === "of" && /^(?:parents|children)$/.test(words.at(-2) ?? ""));
  // 문장부호로 끊기면 그 뒤의 말은 위의 막을 말 목록이 본다
  const next = /^\s*([\p{L}\p{N}]+)/u.exec(right)?.[1];
  const rightOk =
    next === undefined
      ? /^\s*(?:[.,:;!?)"'」]|$)/.test(right)
      : NEAR_AFTER.has(next) || NEAR_AFTER.has(next.replace(PARTICLE, ""));
  const duration =
    BARE_SPAN.test(needle) && /\bfor\s*$/.test(needle.startsWith("for ") ? "for" : left);
  return leftOk && rightOk && !(duration && next === undefined);
}

/** 절 나누기. 쉼표로는 나누지 않는다: `under, say, 2 years` 처럼 조건이 쉼표 너머에 남는다. */
const CLAUSE_CUT = /[;\n]/;

interface AgeSpot {
  /** 원문 구간 */
  span: string;
  /** 그 자리가 든 문장 */
  sentence: string;
  /** 같은 절에 범위를 바꾸는 말이나 다른 나이 식이 없는가 */
  clean: boolean;
}

/** 제목·문단에서 구절이 나오는 모든 자리(대소문자 무시). 글자·숫자로 이어지는 자리는 구절이 아니다. */
function ageSpots(phrase: string, title: string, paragraphs: readonly string[]): AgeSpot[] {
  const needle = lowerAscii(fold(phrase.trim()).text);
  if (needle === "" || needle.length > AGE_PHRASE_MAX) return [];
  const joined = /[\p{L}\p{N}]/u;
  const texts = [title, ...paragraphs];
  const spots: AgeSpot[] = [];
  texts.forEach((p, index) => {
    const hay = fold(p);
    const low = lowerAscii(hay.text);
    let cuts: number[] | null = null;
    for (let at = low.indexOf(needle); at >= 0; at = low.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      if (joined.test(low.charAt(at - 1)) || joined.test(low.charAt(end))) continue;
      cuts ??= sentenceCuts(hay.text);
      const start = cuts.findLast((c) => c <= at) ?? 0;
      const stop = cuts.find((c) => c >= end) ?? hay.text.length;
      const before = low.slice(start, at).split(CLAUSE_CUT);
      const after = low.slice(end, stop).split(CLAUSE_CUT);
      const left = before.pop() ?? "";
      const right = after.shift() ?? "";
      // 문단이 나뉜 자리(PDF 의 줄)도 본다: 문단 처음이면 앞 문단의 끝, 끝이면 뒤 문단의 처음
      const prev = before.at(-1) ?? (low.slice(0, at).trim() === "" ? texts[index - 1] : "") ?? "";
      const next = after[0] ?? (low.slice(end).trim() === "" ? texts[index + 1] : "") ?? "";
      const outside = `${left} | ${right}`;
      const from = hay.map[at] ?? 0;
      spots.push({
        span: p.slice(from, (hay.map[end - 1] ?? from) + 1),
        sentence: hay.text.slice(start, stop).trim(),
        clean:
          nearOk(needle, left, right) &&
          !AGE_QUALIFIER.test(outside) &&
          !OTHER_AGE.test(outside) &&
          !/^\s*위(?!한|해)/.test(right) &&
          !NEXT_SENTENCE.test(low.slice(stop)) &&
          !DANGLING_BEFORE.test(lowerAscii(prev)) &&
          !DANGLING_AFTER.test(lowerAscii(next)),
      });
    }
  });
  return spots;
}

/** 검토 입력에 실을, 구절이 든 문장 전체(자리가 여럿이면 「 / 」로 잇는다). */
export function ageSentences(phrase: string, title: string, paragraphs: readonly string[]): string {
  return [...new Set(ageSpots(phrase, title, paragraphs).map((s) => s.sentence))].join(" / ");
}

/**
 * 나이 구절이 제목이나 문단에 글자 그대로(모양만 맞추고) 있고, **나온 모든 자리**의 같은 문장(세미콜론·줄로 나뉘면 그 절)에
 * 범위를 바꾸는 말(under·less than·미만·까지 따위)이나 다른 나이 식이 없으면 원문 구간, 아니면 null.
 * 앞뒤가 글자·숫자로 이어지면 맞지 않은 것이다(`2 to 5` 는 `12 to 5` 안에 있어도 아니다).
 */
export function matchAge(
  phrase: string,
  title: string,
  paragraphs: readonly string[],
): string | null {
  const spots = ageSpots(phrase, title, paragraphs);
  if (spots.some((s) => !s.clean)) return null;
  if (ageSentences(phrase, title, paragraphs).length > AGE_SENTENCE_MAX) return null;
  return spots[0]?.span ?? null;
}

/** 개월 범위. max 가 null 이면 위가 열려 있다. */
export interface AgeRange {
  min: number;
  max: number | null;
}

const YEARS = "(?:-?\\s*year(?:s)?(?:[- ]olds?)?(?:\\s+of\\s+age)?|\\s*yrs?\\b|\\s*세|\\s*살)";
const MONTHS = "(?:-?\\s*month(?:s)?(?:[- ]olds?)?(?:\\s+of\\s+age)?|\\s*개월)";
const isMonths = (unit: string): boolean => /month|개월/.test(unit);

/** [식, 범위 만들기]. 앞의 것이 먼저다. */
const AGE_FORMS: readonly [RegExp, (m: RegExpExecArray) => AgeRange | null][] = [
  [
    new RegExp(`(\\d+)(${YEARS}|${MONTHS})?\\s*-\\s*(\\d+)(${YEARS}|${MONTHS})`, "g"),
    (m) => {
      const [a, first, b, unit] = [Number(m[1]), m[2], Number(m[3]), m[4] ?? ""];
      // 앞뒤 단위가 다르면(「2 years to 36 months」) 모르는 것으로 본다
      if (a > b || (first !== undefined && isMonths(first) !== isMonths(unit))) return null;
      return isMonths(unit) ? { min: a, max: b } : { min: a * 12, max: b * 12 + 11 };
    },
  ],
  [
    new RegExp(`(?:under|younger than|below)\\s+(\\d+)(${YEARS}|${MONTHS}|s\\b)`, "g"),
    (m) => ({ min: 0, max: Number(m[1]) * (isMonths(m[2] ?? "") ? 1 : 12) - 1 }),
  ],
  [
    new RegExp(`(\\d+)(${YEARS}|${MONTHS})\\s*미만`, "g"),
    (m) => ({ min: 0, max: Number(m[1]) * (isMonths(m[2] ?? "") ? 1 : 12) - 1 }),
  ],
  [
    new RegExp(`(?:over|older than|above)\\s+(\\d+)(${YEARS}|${MONTHS})`, "g"),
    (m) => ({ min: Number(m[1]) * (isMonths(m[2] ?? "") ? 1 : 12), max: null }),
  ],
  [
    new RegExp(`(\\d+)(${YEARS}|${MONTHS})\\s*(?:이상|(?:and|or)\\s+(?:older|over|up|above))`, "g"),
    (m) => ({ min: Number(m[1]) * (isMonths(m[2] ?? "") ? 1 : 12), max: null }),
  ],
  [
    new RegExp(`(\\d+)(${YEARS}|${MONTHS})`, "g"),
    (m) => {
      const n = Number(m[1]);
      return isMonths(m[2] ?? "") ? { min: n, max: n } : { min: n * 12, max: n * 12 + 11 };
    },
  ],
];

/**
 * 나이 식을 뺀 나머지에 남아도 뜻을 바꾸지 않는 낱말. 여기에 없는 말(less than·or less·at least·
 * not·birth·전·보다 어린 따위)이 하나라도 남으면 범위를 모르는 것으로 본다.
 */
const AGE_FILLER = new Set(
  (
    "a the of for and your age ages aged child children kid kids toddler toddlers preschooler " +
    "preschoolers tips parents 만 아이 아이들 아동 어린이 영유아 유아 대상 위한"
  ).split(" "),
);
const AGE_PUNCT = /[^\p{L}\s.,:;!?()'"’·|-]/u;

const onlyFiller = (rest: string): boolean =>
  !AGE_PUNCT.test(rest) &&
  (rest.match(/\p{L}+/gu) ?? []).every(
    (w) => AGE_FILLER.has(w) || AGE_FILLER.has(w.replace(PARTICLE, "")),
  );

/** 글 안의 나이 식을 모두 읽는다. 읽지 못한 식은 null, rest 는 식을 뺀 나머지. */
function scanAges(text: string): { found: (AgeRange | null)[]; rest: string } {
  let rest = fold(text.toLowerCase())
    .text.replace(/[~∼〜]/g, "-")
    .replace(/(\d)\s*to\s*(\d)/g, "$1-$2")
    .replace(/(months?|years?|개월|세)\s+to\s+(\d)/g, "$1-$2")
    // 범위 앞의 from(「from 2 to 5 years」). 「from 2 years」의 from 은 남는다
    .replace(/\bfrom\s+(?=\d+\s*(?:months?|years?|개월|세)?\s*-\s*\d)/g, "");
  const found: (AgeRange | null)[] = [];
  for (const [form, read] of AGE_FORMS) {
    for (const m of [...rest.matchAll(form)]) found.push(read(m));
    rest = rest.replace(form, " ");
  }
  return { found, rest };
}

/**
 * 인용 둘레(위 제목·앞 문단·인용이 든 문단)에 나이 식이 있으면 그 나이와 겹치는 만큼으로 좁힌다.
 * 한 글에 나이별 절이 여럿이면 다른 절의 대상 나이가 붙을 수 있다. 겹치지 않거나 읽지 못하면 null.
 */
export function narrowAge(
  range: AgeRange,
  around: readonly string[],
  headings: readonly string[] = [],
): AgeRange | null {
  const other = (h: string): boolean => {
    const rest = lowerAscii(scanAges(h).rest);
    return otherStage(rest) || NOT_A_CHILD.test(rest);
  };
  if (headings.some(other)) return null;
  let { min, max } = range;
  for (const age of [...headings, ...around].flatMap((t) => scanAges(t).found)) {
    if (!age) return null;
    min = Math.max(min, age.min);
    if (age.max !== null) max = max === null ? age.max : Math.min(max, age.max);
    if (max !== null && min > max) return null;
  }
  return { min, max };
}

/** 제목 태그 없이 굵게만 쓴 소제목 한 줄의 한도. */
const LABEL_MAX = 80;
/** 개월로 읽을 수 없는 연령대 제목: 단위 없는 나이(`Ages 9-12`·`Grade 3`)와 다른 연령대 낱말. */
const OTHER_STAGE =
  /\bages?\s+\p{Nd}|\bgrades?\s*\p{Nd}|\b(?:teen\p{L}*|pre-?teen\p{L}*|tweens?|adolescen\p{L}*|pubert\p{L}*|youth|baby|babies|newborns?|infants?|kindergart\p{L}*|school[-\s]?age\p{L}*|school[-\s]?(?:children|child|kids?)|(?:elementary|primary|middle|high)[-\s]school\p{L}*|(?:big|older)\s(?:kids|children)|young\sadults?|adults?\sonly|for\sadults)\b|초등|중학|고등학생|고학년|학령기|사춘기|청소년|성인|신생아|영아|(?<!유)아기/u;
/** 다른 연령대 낱말이 있어도 어린아이가 대상인 제목: 입학 준비와 「youth sports」. */
const ENTRY =
  /\byouth\ssports?\b|\b(?:ready\sfor|prepar\p{L}+[^.]{0,20}\sfor|start(?:ing)?|transition\p{L}*\sto)\skindergarten\b|(?:유치원|초등(?:학교)?)\s*입학\s*(?:준비|전)/u;
/** 학령기·청소년·어른: 유아 낱말이 함께 있어도 다른 나이대다. */
const OLDER =
  /\bgrades?\s*\p{Nd}|\b(?:teen\p{L}*|pre-?teen\p{L}*|tweens?|adolescen\p{L}*|pubert\p{L}*|youth|school[-\s]?age\p{L}*|school[-\s]?(?:children|child|kids?)|(?:elementary|primary|middle|high)[-\s]school\p{L}*|(?:big|older)\s(?:kids|children)|adults?)\b|초등|중학|고등학생|고학년|학령기|사춘기|청소년|성인/u;
const YOUNG = /\b(?:toddlers?|preschool\p{L}*|young\schildren)\b|(?<![가-힣])(?:영)?유아|유치원/u;
const otherStage = (low: string): boolean =>
  OTHER_STAGE.test(low) && !ENTRY.test(low) && (OLDER.test(low) || !YOUNG.test(low));
/** 아이가 아닌 사람(임신·수유 중인 사람)을 위한 제목. */
const NOT_A_CHILD =
  /\b(?:pregnan\p{L}*|expectant\s(?:mothers?|parents?)|breastfeeding\s(?:women|mothers?|moms?))\b|임신부|임산부|임신\s?중|수유부/u;
/** 특정 병이 있는 아이를 위한 제목. */
const SPECIAL_NEEDS =
  /\b(?:diabet\p{L}*|asthma\p{L}*|epilep\p{L}*|autis\p{L}*|adhd|eczema|cerebral palsy)\b|당뇨|천식|뇌전증|자폐|아토피/u;
/**
 * 하지 말라는 것의 목록을 여는 제목. 「Avoid power struggles」「강요하지 않는 식사 지도」처럼 방법을 말하는 제목은 아니다:
 * 영어는 그 말만 있거나 this/these 로 가리키거나 「:」로 끝날 때, 한국어는 하지 말라는 말로 맺거나 목록을 가리킬 때.
 */
const PROHIBITS =
  /^\s*(?:do not|don['’]?ts?|never|avoid|stop)(?:\s+(?:do|say|doing|saying))?(?:\s+(?:this|these(?:\s+things)?|that|the following))?\s*[:!.]?\s*$|^\s*(?:do not|don['’]?t|never|avoid)\b.*:\s*$|^\s*(?:do not|don['’]?t|never|avoid)\s+(?:(?:these|this|the following)\b|(?:giv|feed|offer|serv|leav|shak|hit|spank|forc)(?:e|ing)?\b|(?:let|put)(?:ting)?\b)|^\s*(?:what not to|things (?:not to|to avoid)|not to do)\b|\bdo not do\b|\b(?:to avoid|to stop doing)\s*:?\s*$|하지\s*(?:마세요|마십시오|마요|마라|말아요|말아\s*주세요|말아야|말\s*것|않아야)|(?:이런|다음)[^.]*지\s*(?:않|말)|(?:하지|지)\s*(?:말아야|않아야)\s*할|^\s*하지\s*(?:말|않)[가-힣]*\s*(?:것|행동|일|말)|금지\s*(?:행동|사항|목록|해야|:|$)|피해야\s*할|피할\s*(?:것|일|행동|말)|삼가/;
/** 다시 어린아이 이야기로 돌아오는 짧은 줄과, 하라는 말을 여는 짧은 줄. */
const OWN_STAGE = /^\s*(?:for\s+)?(?:toddlers?|preschool\p{L}*)\b|^\s*(?:유아|영유아)(?!아)/u;
const DO_LABEL =
  /^\s*(?:do this|do\s*:|try\b|tips\b|what (?:you can|to) do|instead\b)|해\s*보세요|이렇게 해|좋은 방법/;

/** 이 제목 아래의 인용은 새 할 일이 될 수 없다(대상이 다르거나 하지 말라는 목록). 긴 문단은 제목으로 보지 않는다. */
export function restrictedHeading(heading: string): boolean {
  return heading.split(" / ").some((part) => {
    const h = lowerAscii(part).trim();
    if (h.length > LABEL_MAX && !h.endsWith(":")) return false;
    return PROHIBITS.test(h) || NOT_A_CHILD.test(h) || SPECIAL_NEEDS.test(h);
  });
}

const isLabel = (p: string): boolean => p.length <= LABEL_MAX && !/[.!?。]["')\]]*\s*$/.test(p);

/**
 * 인용 위의 굵은 글씨 소제목(제목 태그가 없는 짧은 줄) 가운데 대상이나 하지 말 것을 말하는 가장 가까운 것.
 * 어린아이 제목이나 「해 보세요」 줄, 진짜 제목 태그를 만나면 그친다. 없으면 빈 글.
 */
export function sectionLabel(blocks: readonly Block[], quote: string): string {
  const needle = fold(quote.trim()).text;
  const at = needle === "" ? -1 : blocks.findIndex((b) => fold(b.text).text.includes(needle));
  for (let i = at - 1; i >= 0; i--) {
    const { tag, text } = blocks[i] ?? { tag: "", text: "" };
    if (HEADING.test(tag)) return "";
    if (tag === "li" || !isLabel(text)) continue; // 메뉴·형제 항목은 소제목이 아니다
    const low = lowerAscii(text);
    if (restrictedHeading(text) || otherStage(low)) return text;
    if (OWN_STAGE.test(low) || DO_LABEL.test(low)) return "";
  }
  return "";
}

/**
 * 인용 앞에서 가장 가까운, 나이 식이 든 문단. 제목 태그가 없는 소제목에서 절의 나이를 어림한다.
 * labelsOnly 면 문장으로 끝나지 않는 짧은 줄만 본다(제목을 아는 HTML 에서 본문 속 나이까지 보지 않게).
 * 나이 식이 없는 소제목(`Teens`·`Avoid`)은 `sectionLabel` 이 본다.
 */
export function nearestAgeBefore(
  paragraphs: readonly string[],
  quote: string,
  labelsOnly = false,
): string {
  const needle = fold(quote.trim()).text;
  const at = paragraphs.findIndex((p) => fold(p).text.includes(needle));
  return (
    paragraphs
      .slice(0, Math.max(at, 0))
      .findLast((p) => scanAges(p).found.length > 0 && (!labelsOnly || isLabel(p))) ?? ""
  );
}

/** 나이 구절 → 개월 범위. 단위가 없거나, 범위가 둘 이상이거나, 모르는 말·기호가 남으면 null. */
export function parseAge(text: string): AgeRange | null {
  const { found, rest } = scanAges(text);
  const only = found[0];
  if (found.length !== 1 || !only) return null;
  return onlyFiller(rest) ? only : null;
}

export const ageFits = (range: AgeRange | null, ageMonths: number | null | undefined): boolean =>
  range !== null &&
  ageMonths !== null &&
  ageMonths !== undefined &&
  range.min <= ageMonths &&
  (range.max === null || ageMonths <= range.max);

export const numbers = (s: string): string[] =>
  (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));

/** 요약의 숫자가 모두 인용에 있고 판정 어휘가 없으면 true. */
export function summaryPasses(summary: string, quotes: readonly string[]): boolean {
  if (summary.trim() === "" || hasForbiddenWord(summary)) return false;
  const have = new Set(numbers(quotes.join(" ")));
  return numbers(summary).every((n) => have.has(n));
}

// ── 화면에 보일 ref ─────────────────────────────────────────

// 서버와 같은 함수(shared/research-clean.ts)를 쓴다: 정리 규칙이 둘로 갈라지지 않게.
export { cleanWeb, researchRef } from "../../shared/research-clean.ts";
