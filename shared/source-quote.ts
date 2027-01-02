// 찾은 자료의 인용·이용 조건 규칙. 집 PC 워커(출처 붙이기)와 서버(응답에서 내용 되살리기)가 같이 쓴다.
import { NHS_LICENSE } from "./research-hosts.ts";

export const CDC_LICENSE =
  "자료: 미국 질병통제예방센터(CDC). CDC 가 이 앱을 보증하지 않아요. 원문은 CDC 누리집에서 무료로 볼 수 있어요.";

const QUOTE_MAX = 300;

/** 300자를 넘으면 299자까지 자르고 「…」. 낱말 중간이면 앞 빈칸에서 자른다. */
export function clipQuote(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  if (s.length <= QUOTE_MAX) return s;
  let cut = s.slice(0, QUOTE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  if (s[QUOTE_MAX - 1] !== " " && space > 0) cut = cut.slice(0, space);
  return `${cut.trimEnd()}…`;
}

export const quoteLangOf = (quote: string) => (/[가-힣]/.test(quote) ? "ko" : "en");

/** 「가」 원문을 옮긴 줄(full)에 꼭 붙이는 이용 조건 글. */
export function licenseOf(host: string): string | undefined {
  const under = (base: string) => host === base || host.endsWith(`.${base}`);
  if (under("nhs.uk")) return NHS_LICENSE;
  return under("cdc.gov") ? CDC_LICENSE : undefined;
}
