// 답의 근거를 화면까지(T-K6, docs/12 §9-9): 출처는 코드만 붙인다. 모델은 주소·기관을 쓰지 않는다.
import { hasForbiddenWord } from "../../shared/ask-forbidden.ts";
import {
  ANSWER_SOURCES_MAX,
  AnswerSourceSchema,
  GENERAL_BASIS,
  SOURCE_ORG_MAX,
  type Answer,
  type AnswerSource,
  type Followup,
  type SourceMode,
} from "../../shared/ask-schema.ts";
import { hostClass, NHS_LICENSE, type UseClass } from "../../shared/research-hosts.ts";
import { CONFIRMED_PREFIX, UNCHECKED_PREFIX } from "./checks.ts";

export const CDC_LICENSE =
  "자료: 미국 질병통제예방센터(CDC). CDC 가 이 앱을 보증하지 않아요. 원문은 CDC 누리집에서 무료로 볼 수 있어요.";

const QUOTE_MAX = 300;
const OTHER_ORG = "바깥 기관";

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
const under = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

/** 300자를 넘으면 299자까지 자르고 「…」. 낱말 중간이면 앞 빈칸에서 자른다. */
export function clipQuote(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= QUOTE_MAX) return s;
  let cut = s.slice(0, QUOTE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  if (s[QUOTE_MAX - 1] !== " " && space > 0) cut = cut.slice(0, space);
  return `${cut.trimEnd()}…`;
}

/** 찾은 자료 한 건의 출처 칸(T-K6). 확인 전은 링크만이고, 「해 볼 것」에 쓰인 「나」만 발췌를 함께 보인다. */
export function foundSource(o: {
  ref: string;
  url: string;
  org: string;
  title: string;
  quotes: readonly string[];
  grade: UseClass | undefined;
  confirmed: boolean;
  /** 「해 볼 것」의 basis 로 쓰였는가. */
  action?: boolean;
  checkedAt?: string | undefined;
}): AnswerSource {
  const host = hostOf(o.url);
  let mode: SourceMode = "link";
  if (o.confirmed) {
    if (o.grade === undefined) mode = "brief";
    else if (o.grade === "가") mode = "full";
    else if (o.grade === "나") mode = "excerpt";
    else mode = under(host, "healthychildren.org") ? "brief" : "link";
  } else if (o.grade === "나" && o.action === true) mode = "excerpt";
  const quote =
    mode === "full" || mode === "excerpt" ? clipQuote(o.quotes[0] ?? "") || undefined : undefined;
  const nhs = under(host, "nhs.uk");
  const license =
    mode === "full"
      ? nhs
        ? NHS_LICENSE
        : under(host, "cdc.gov")
          ? CDC_LICENSE
          : undefined
      : undefined;
  // NHS 이용 조건 글은 「해 볼 것」 옆에서 화면이 기관 자리에 쓴다(근거 줄의 기관 이름은 「NHS」)
  const org = nhs ? "NHS" : o.org.trim() || host || OTHER_ORG;
  const day = o.checkedAt?.slice(0, 10);
  return {
    ref: o.ref,
    mode,
    status: o.confirmed ? "confirmed" : "unconfirmed",
    org: org.slice(0, SOURCE_ORG_MAX),
    ...(mode === "link" && o.title.trim() ? { title: o.title.trim().slice(0, 200) } : {}),
    ...(quote ? { quote, quoteLang: /[가-힣]/.test(quote) ? "ko" : "en" } : {}),
    url: o.url,
    ...(day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? { checkedAt: day } : {}),
    ...(license ? { license } : {}),
  };
}

/** 「다」 호스트 밖에서 서버·찾기가 등급을 남기지 않은 옛 자료의 등급(주소만으로 확실할 때). */
export function gradeOfHost(url: string): UseClass | undefined {
  const c = hostClass(hostOf(url));
  return c === "page" ? undefined : c;
}

const bad = (v: unknown): boolean => typeof v === "string" && hasForbiddenWord(v);

/**
 * 기관 이름에 금지어가 들면 이름만 바꾼다(항목을 빼면 근거 줄이 「짝 없음」이 되어 보이지 말아야 할 point 가 보인다).
 * 논문 서지는 「저자 (연도)」를 남기고, 그래도 걸리면 「바깥 기관」이다.
 */
function safeOrg(org: unknown): unknown {
  if (!bad(org)) return org;
  const [head = ""] = String(org).split(" · ");
  return head !== org && !bad(head) ? head : OTHER_ORG;
}

/** 금지어가 든 칸은 그 칸만(기관은 이름만 바꾸고), ref 에 들면 항목을 뺀다. 모양이 안 맞는 항목도 뺀다. */
function cleanSource(ref: string, raw: unknown): AnswerSource | null {
  if (typeof raw !== "object" || raw === null) return null;
  const item: Record<string, unknown> = { ...(raw as Record<string, unknown>), ref };
  if (bad(ref)) return null;
  item.org = safeOrg(item.org);
  for (const k of ["quote", "title", "license", "url"] as const) {
    if (bad(item[k])) item[k] = undefined;
  }
  if (typeof item.url === "string" && (!item.url.startsWith("https://") || item.url.length > 500))
    item.url = undefined;
  if (item.quote === undefined) {
    item.quoteLang = undefined;
    if (item.mode === "excerpt") item.mode = "link";
  }
  const parsed = AnswerSourceSchema.safeParse(item);
  return parsed.success ? parsed.data : null;
}

/**
 * 답이 쓰는 ref(근거 줄, 그다음 할 일의 basis)의 출처를 붙인다. 앞에 있던 sources 는 버리고 새로 붙인다.
 * 던지지 않는다: 잘못되면 받은 답 그대로 돌려준다.
 */
export function attachSources(
  answer: Answer,
  map: Readonly<Record<string, unknown>> | undefined,
): Answer {
  try {
    if (answer.kind !== "behavior") return answer;
    const rest: Answer = { ...answer };
    delete rest.sources;
    const refs = new Set([
      ...answer.evidence.map((e) => e.ref),
      ...answer.tryNow.map((t) => t.basis).filter((b) => b !== GENERAL_BASIS),
    ]);
    const sources: AnswerSource[] = [];
    for (const ref of refs) {
      if (sources.length >= ANSWER_SOURCES_MAX) break;
      if (!map || !Object.hasOwn(map, ref)) continue;
      const source = cleanSource(ref, map[ref]);
      if (source) sources.push(source);
    }
    return sources.length > 0 ? { ...rest, sources } : rest;
  } catch {
    return answer;
  }
}

/**
 * 후속 짧은 답의 말풍선은 point 를 그대로 보인다: 발췌·링크만 보일 수 있는 자료의 point(모델이 옮긴 말)는
 * 「{기관} 자료예요」로 바꾼다. 찾은 자료의 머리말(확인 여부)은 남긴다.
 */
export function hideReplyPoints(
  reply: Followup,
  map: Readonly<Record<string, unknown>> | undefined,
): Followup {
  if (!map) return reply;
  return {
    ...reply,
    evidence: reply.evidence.map((e) => {
      if (!Object.hasOwn(map, e.ref)) return e;
      const raw = map[e.ref] as { mode?: unknown; org?: unknown } | null;
      if (raw?.mode !== "link" && raw?.mode !== "excerpt") return e;
      const org = typeof raw.org === "string" && !bad(raw.org) ? raw.org : OTHER_ORG;
      const prefix = [CONFIRMED_PREFIX, UNCHECKED_PREFIX].find((p) => e.point.startsWith(p));
      return { ...e, point: `${prefix ? `${prefix} ` : ""}${org} 자료예요`.slice(0, 200) };
    }),
  };
}
