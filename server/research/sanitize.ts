// 워커가 올린 웹 글·주소를 서버에서 다시 정리·검사한다(docs/04 §3-4 ②). 워커를 믿지 않는다.
// 글은 로그·오류에 쓰지 않는다.
import {
  QUOTE_MAX_CHARS,
  SUMMARY_MAX,
  cleanOrg,
  cleanTitle,
  cleanWeb,
} from "../../shared/research-clean";
import { hostAllowed, hostClass, stricter } from "../../shared/research-hosts";
import {
  RESEARCH_QUOTES_JSON_MAX,
  RESEARCH_URL_MAX,
  type ResearchSource,
} from "../../shared/research-schema";

const IPV4_LIKE = /^[0-9.]+$/;

/**
 * 저장·링크로 쓸 수 있는 주소면 정규형(`href`)을, 아니면 null.
 * https · 300자 이하 · 포트·`user@`·조각 없음 · IP 모양 호스트 아님 · 입력이 정규형과 같음(IDN·백슬래시·정수 IP 차단).
 */
export function checkUrl(raw: string): string | null {
  if (raw.length < 12 || raw.length > RESEARCH_URL_MAX) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.port !== "" || u.username !== "" || u.password !== "" || u.hash !== "") return null;
  if (u.hostname.startsWith("[") || IPV4_LIKE.test(u.hostname)) return null;
  if (u.href !== raw) return null;
  return u.href;
}

/** 링크 옆에 보이는 ASCII 호스트. 읽지 못하면 빈 글자. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

export interface CleanSource {
  url: string;
  host: string;
  title: string;
  org: string;
  domain: ResearchSource["domain"];
  gapKind: ResearchSource["gapKind"];
  quotes: string[];
  summary: string | null;
  fetchedAt: string;
}

/** 출처 하나를 정리한다. 형식이 틀리거나 호스트가 허용 목록 밖이면(주소·인용·받은 날·인용 JSON 2000자 초과) null — 그 출처만 버린다. n = finish 안의 출처 순번(1~2). */
export function cleanSource(src: ResearchSource, n: number): CleanSource | null {
  const url = checkUrl(src.url);
  if (url === null) return null;
  const host = hostOf(url);
  if (host === "" || !hostAllowed(host)) return null;
  // 등급을 서버가 다시 정한다: 호스트 등급과 워커가 보낸 값 가운데 엄격한 쪽(docs/04 §3-4)
  const fixed = hostClass(host);
  const cls = fixed === "page" ? (src.useClass ?? "다") : stricter(fixed, src.useClass ?? fixed);
  const quotes =
    cls === "다" ? [] : src.quotes.map((q) => cleanWeb(q, QUOTE_MAX_CHARS)).filter((q) => q !== "");
  if (cls !== "다" && quotes.length === 0) return null;
  if (JSON.stringify(quotes).length > RESEARCH_QUOTES_JSON_MAX) return null;
  const fetchedMs = Date.parse(src.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return null;
  const summary = cls !== "가" || src.summary === null ? "" : cleanWeb(src.summary, SUMMARY_MAX);
  return {
    url,
    host,
    title: cleanTitle(src.title, n),
    org: cleanOrg(src.org, host),
    domain: src.domain,
    gapKind: src.gapKind,
    quotes,
    summary: summary === "" ? null : summary,
    fetchedAt: new Date(fetchedMs).toISOString(),
  };
}
