// 위급 질문(redFlag)에 붙이는 응급처치 틀. 정본은 prompts/emergency.md(공식 지침 요약)이고 파일을 고치지 않는다.
// 절 제목의 「(ref …)」 에서 ref 를 읽어, 질문의 위급 규칙(server/ask/redflags.ts)에 맞는 절만 근거 묶음에 덧붙인다.
// 그 절의 ref 만 tryNow.basis 로 쓸 수 있다(질문 상황과 다른 절은 인용 금지).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RULE_CHOKE_CONTEXT } from "../../server/ask/redflags.ts";

export const EMERGENCY_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "prompts",
  "emergency.md",
);
export const loadEmergencyMd = (): string => readFileSync(EMERGENCY_FILE, "utf8");

/** redflags.ts 규칙 번호 → 응급 절. (규칙 번호는 RED_FLAG_PATTERNS 의 순서)
 *  숨·호흡·막힘·파래짐·삼킴→A, 의식·깨워도·반응·고열·탈수→B, 경련→C, 약·독→D, 외상·출혈→E, 자해·학대→F, 갑자기 못 함→G, 알레르기→I, 켁켁·걸림→A, 화상→H, 추락→E */
const RULE_SECTIONS: Record<number, readonly string[]> = {
  // 0~5(숨·파래짐)는 막힌 정황을 모른다. 걸림·삼킴 규칙(10·22·26)이 함께 걸릴 때만 A 가 붙는다
  0: [],
  1: [],
  2: [],
  3: [],
  4: [],
  5: [],
  6: ["B"],
  7: ["B"],
  8: ["B"],
  9: ["C"],
  10: ["A", "D"],
  11: ["D"],
  12: ["E"],
  13: ["E"],
  14: ["E"],
  15: ["B"],
  16: ["B"],
  17: ["F"],
  18: ["F"],
  19: ["G"],
  20: ["G"],
  21: ["I"],
  22: ["A"],
  23: ["H"],
  24: ["E"],
  25: [],
  26: ["A"],
  27: ["B"],
  28: ["C"],
  29: ["D"],
  30: ["E"],
  31: ["E"],
  32: ["E"],
  33: [],
  34: ["I"],
  35: ["H"],
  36: ["G"],
  37: [],
  // 숨 신호에 붙는 표시(redflags.ts 38 목 걸림, 39 가슴압박)
  38: ["A"],
  39: ["B"],
};

/** 맞는 처치 절이 없을 때의 일반 안내. 붙는 ref 가 없으므로 근거는 「일반 권고」다. */
const GENERAL = [
  "## 일반 응급 안내",
  "1. 바로 119에 전화해요(옆 사람이 있으면 부탁해요). 혼자면 스피커로 켜고 안내를 들어요.",
  "2. 아이 곁에서 숨 쉬는 모습과 반응을 지켜보고, 상황에 맞지 않는 처치를 지어내지 않아요.",
].join("\n");

/** 낱말 규칙 번호만(38·39 는 절을 가르는 표시라 뺀다). */
export const RULE_NUMBERS_WITH_SECTIONS = Object.keys(RULE_SECTIONS)
  .map(Number)
  .filter((n) => n < RULE_CHOKE_CONTEXT);

export function sectionsForRules(rules: readonly number[]): string[] {
  const set = new Set<string>();
  for (const r of rules) for (const s of RULE_SECTIONS[r] ?? []) set.add(s);
  return [...set].sort();
}

export interface EmergencySection {
  text: string;
  /** 포함된 절의 ref(허용 basis). */
  refs: string[];
  sections: string[];
}

/** 「## C. 경련 (ref EMERG-SEIZURE)」 → ["EMERG-SEIZURE"] */
export function refsOfHeading(heading: string): string[] {
  const m = /\(ref\s+([^)]+)\)/.exec(heading);
  return m?.[1]
    ? m[1]
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "")
    : [];
}

/** emergency.md 에서 머리말(원칙)과 필요한 절만 골라, 포함된 절의 ref 만 달아 묶음에 붙일 글을 만든다. */
export function buildEmergencySection(md: string, rules: readonly number[]): EmergencySection {
  const sections = sectionsForRules(rules);
  const parts = md.split(/^## /m);
  const rawHead = (parts[0] ?? "").replace(/^# .*\n/, "");
  const picked = parts.slice(1).filter((p) => sections.includes((p[0] ?? "").toUpperCase()));
  const refs = [...new Set(picked.flatMap((p) => refsOfHeading(p.split("\n")[0] ?? "")))];
  // 머리말의 출처 목록은 이번에 포함된 ref 것만 남긴다
  const head = rawHead
    .split("\n")
    .filter((l) => {
      const m = /^- (EMERG-[A-Z0-9-]+):/.exec(l);
      return m?.[1] ? refs.includes(m[1]) : true;
    })
    .join("\n")
    .trim();
  const body = picked.map((p) => {
    const [first = "", ...rest] = p.trim().split("\n");
    const tag = refsOfHeading(first)
      .map((r) => `[ref: ${r}]`)
      .join(" ");
    return [`## ${first}`, tag, ...rest].filter((x) => x !== "").join("\n");
  });
  if (body.length === 0) body.push(GENERAL);
  const text = ["## 위급 처치 틀 (위급 신호가 있는 질문에만 붙어요)", head, ...body].join("\n");
  return { text, refs, sections };
}
