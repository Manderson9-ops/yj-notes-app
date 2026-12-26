// 워커에 내주는 가족 기록의 칸(T-K8, docs/04 §3-2). 여기 적은 칸과 값만 나간다. 서버·워커가 함께 쓰고 앱 번들에는 넣지 않는다.
import { z } from "zod";

export const FAMILY_LOG_TYPES = ["meal", "cry", "skin_pick", "bandage_step"] as const;
export type FamilyLogType = (typeof FAMILY_LOG_TYPES)[number];

export const FAMILY_LOG_DAYS_DEFAULT = 120;
export const FAMILY_LOG_DAYS_MAX = 180;
export const FAMILY_LOG_ROWS_MAX = 500;
export const FAMILY_LOG_BYTES_MAX = 100 * 1024;
/** 워커가 읽는 응답 글자 수 상한. */
export const FAMILY_LOG_READ_MAX = 200_000;

/** 글 값은 목록에 있는 것만, 숫자는 0 부터 max 까지의 정수만. */
type Rule = readonly string[] | { max: number };

/** 보내는 칸은 이 목록뿐이다. 「없음」·「기타」·「정상」 값과 메모·자유 글 칸은 여기 없다. */
export const FAMILY_LOG_FIELDS: Record<FamilyLogType, Readonly<Record<string, Rule>>> = {
  meal: {
    came: ["바로 옴", "달래서 옴", "안 옴"],
    amount: ["많이", "조금", "안 먹음"],
    tantrum_min: { max: 120 },
    aggression: ["물건 던짐", "사람 때림"],
    snack_before: ["조금", "많이"],
    sick: ["O"],
  },
  cry: {
    trigger: ["밴드", "잠자리", "식사", "분리"],
    minutes: { max: 120 },
    soothed_by: ["안아줌", "주의 돌림", "스스로"],
    place: ["집", "외출"],
  },
  skin_pick: {
    when: ["영상", "차", "잠자리"],
    hand_state: ["거스러미", "건조", "상처"],
  },
  bandage_step: {
    step: { max: 5 },
    result: ["성공", "한 칸 내림", "중단"],
  },
};

export const familyLogItemSchema = z.object({
  type: z.enum(FAMILY_LOG_TYPES),
  on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  values: z.record(z.string(), z.union([z.string().max(20), z.number().int()])),
});
export type FamilyLogItem = z.infer<typeof familyLogItemSchema>;

export const familyLogsResponseSchema = z.object({
  items: z.array(familyLogItemSchema).max(FAMILY_LOG_ROWS_MAX),
});

/** 워커가 읽는 겉모양. 항목은 하나씩 familyLogItemSchema 로 거른다. */
export const familyLogsEnvelopeSchema = z.object({
  items: z.array(z.unknown()).max(FAMILY_LOG_ROWS_MAX),
});

const allowed = (rule: Rule, v: unknown): v is string | number =>
  "max" in rule
    ? typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= rule.max
    : typeof v === "string" && rule.includes(v);

/**
 * 저장된 payload(JSON 글)에서 보낼 값만 고른다. null 이면 그 기록을 건너뛴다(깨진 payload 이거나 남은 칸이 없음).
 * skin_pick 은 칸이 남지 않아도 「뜯은 날」이라는 사실이 내용이라 {} 를 돌려준다.
 */
export function familyLogValues(
  type: FamilyLogType,
  payload: string,
): Record<string, string | number> | null {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, string | number> = {};
  for (const [key, rule] of Object.entries(FAMILY_LOG_FIELDS[type])) {
    const v = Object.hasOwn(raw, key) ? (raw as Record<string, unknown>)[key] : undefined;
    if (allowed(rule, v)) out[key] = v;
  }
  return Object.keys(out).length > 0 || type === "skin_pick" ? out : null;
}

/** 응답이 상한을 넘으면 뒤(오래된 것)부터 버린다. items 는 최신 순이어야 한다. */
export function fitFamilyLogs(
  items: readonly FamilyLogItem[],
  maxBytes: number = FAMILY_LOG_BYTES_MAX,
): FamilyLogItem[] {
  const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).byteLength;
  let total = bytes({ items: [] });
  const out: FamilyLogItem[] = [];
  for (const item of items) {
    total += bytes(item) + (out.length > 0 ? 1 : 0);
    if (total > maxBytes) break;
    out.push(item);
  }
  return out;
}
