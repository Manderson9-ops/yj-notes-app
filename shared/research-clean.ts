// 웹에서 온 글(제목·기관·인용·요약)을 정리하는 순수 함수. 서버(server/research/*)와 워커(tools/ask-worker)가 함께 쓴다(docs/04 §3-4 ②).
// shared/ask-forbidden.ts 를 import 하므로 화면 번들(src/**)은 이 파일을 import 하지 않는다.
import { hasForbiddenWord } from "./ask-forbidden.ts";

/** 한 줄로 만들고 표지(<<< >>>, [ref:) 모양을 지운다. */
export function cleanLine(s: string, max: number): string {
  return s
    .replace(/<<<[^>]*|[^<]*>>>/g, "")
    .replace(/\[\s*ref\s*:/gi, "[")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, max);
}

const invisible = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
const MARKS: Record<string, string> = { "<": "‹", ">": "›", "[": "(", "]": ")" };

/**
 * 웹 글을 저장·묶음에 넣기 전 정리: 길이를 먼저 자르고, 표지에 쓰는 글자는 모양이 다른 글자로 바꾼다
 * (지우면 남은 조각이 붙어 표지가 다시 생긴다). 한 줄, 제어·방향 문자 제거.
 */
export function cleanWeb(s: string, max: number): string {
  const safe = invisible(s.slice(0, max * 2)).replace(/[<>[\]]/g, (c) => MARKS[c] ?? c);
  return cleanLine(safe, max);
}

const EN_JUDGMENT = /disorder|delay|autis|abnormal|disabilit|deficit|impair/i;

const judged = (folded: string, joined: string): boolean =>
  hasForbiddenWord(folded) ||
  hasForbiddenWord(joined) ||
  EN_JUDGMENT.test(joined) ||
  /\d\s*건/.test(folded);

/** 판정 어휘가 있는가. NFKC 로 정규화하고 공백·보이지 않는 글자를 없앤 사본으로 본다(「자(보이지 않는 글자)폐」·전각 「ＡＤＨＤ」 우회를 막는다). */
export function hasJudgmentWord(text: string): boolean {
  const folded = text.normalize("NFKC");
  return judged(folded, folded.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ""));
}

/**
 * 화면에 되살리는 인용용. 낱말 사이의 빈칸은 붙이지 않는다(「감정 상태」는 판정 낱말이 아니다).
 * 보이지 않는 글자는 없애고, 한 글자씩 띄어 쓴 것만 붙여 본다(「지 연」).
 */
export function hasJudgmentWordShown(text: string): boolean {
  const folded = text.normalize("NFKC");
  const joined = folded
    .replace(/\p{Cf}|(?!\s)\p{Cc}/gu, "")
    .replace(/[\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/(?<=(?<![\p{L}\p{N}])\p{L}) (?=\p{L}(?![\p{L}\p{N}]))/gu, "");
  return judged(folded, joined);
}

export const TITLE_MAX = 90;
export const ORG_MAX = 40;
export const QUOTE_MAX_CHARS = 400;
export const SUMMARY_MAX = 300;

/** 제목: 비었거나 판정 어휘가 있으면 「안내문 N」(N = 출처 순번). */
export function cleanTitle(title: string, n: number): string {
  const t = cleanWeb(title, TITLE_MAX);
  return t !== "" && !hasJudgmentWord(t) ? t : `안내문 ${String(n)}`;
}

/** 기관: 판정 어휘가 있거나 비면 대신 쓸 값(호스트)을 돌려준다. */
export function cleanOrg(org: string, fallbackHost: string): string {
  const o = cleanWeb(org, ORG_MAX);
  return o !== "" && !hasJudgmentWord(o) ? o : fallbackHost.slice(0, ORG_MAX);
}

/** 「기관 · 제목」(≤120자). 제목이 비었거나 판정 어휘가 있으면 「안내문 N」. */
export function researchRef(org: string, title: string, n: number): string {
  return `${cleanWeb(org, ORG_MAX)} · ${cleanTitle(title, n)}`.slice(0, 120).trim();
}
