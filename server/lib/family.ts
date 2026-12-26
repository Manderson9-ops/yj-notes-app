// 이정표 목록·「오늘 하나」·「작년 오늘」(docs/05 「발달 이정표」). 고르는 규칙은 순수 함수로 둔다.
import { currentListAge, listAges, milestoneSource } from "../../shared/milestone-source";
import { minusMonths, seoulDateOf } from "../../src/lib/dateFormat";
import type { Answer, MilestoneItem } from "../../src/lib/milestoneSchemas";

const CANDIDATES_PER_ITEM = 3;
/** 알림장에서 후보로 보는 관측 조건(낱말이 비슷해서 고른 것이지 확인이 아니다). */
export const CANDIDATE_WHERE = "o.confidence = 'HIGH' AND o.subject_near = 1";

interface MilestoneRow {
  evidence_id: string;
  domain_ko: string;
  age_month: number;
  milestone_ko: string;
  source_id: string;
  answer: Answer | null;
  recorder: string | null;
  updated_at: string | null;
}

export async function latestNote(
  db: D1Database,
): Promise<{ date: string; age_months: number } | null> {
  return db
    .prepare("SELECT date, age_months FROM note_day ORDER BY date DESC LIMIT 1")
    .first<{ date: string; age_months: number }>();
}

export async function loadMilestones(db: D1Database): Promise<MilestoneItem[]> {
  const { results } = await db
    .prepare(
      `SELECT m.evidence_id, m.domain_ko, m.age_month, m.milestone_ko, m.source_id,
              c.answer, c.recorder, c.updated_at
       FROM milestone m LEFT JOIN milestone_check c ON c.evidence_id = m.evidence_id
       ORDER BY m.age_month, m.domain_ko, m.evidence_id`,
    )
    .all<MilestoneRow>();
  const seen = await db
    .prepare(
      `SELECT DISTINCT o.evidence_id, o.date FROM observation o
       JOIN note_day d ON d.date = o.date
       WHERE ${CANDIDATE_WHERE} ORDER BY o.evidence_id, o.date DESC`,
    )
    .all<{ evidence_id: string; date: string }>();
  const candidates = new Map<string, string[]>();
  for (const r of seen.results) {
    const list = candidates.get(r.evidence_id) ?? [];
    if (list.length < CANDIDATES_PER_ITEM) list.push(r.date);
    candidates.set(r.evidence_id, list);
  }
  return results.map((r) => ({
    id: r.evidence_id,
    domain: r.domain_ko,
    ageMonth: r.age_month,
    text: r.milestone_ko,
    source: milestoneSource(r.source_id, r.age_month),
    check:
      r.answer !== null && r.recorder !== null && r.updated_at !== null
        ? { answer: r.answer, recorder: r.recorder, updatedAt: r.updated_at }
        : null,
    candidates: candidates.get(r.evidence_id) ?? [],
  }));
}

/**
 * 오늘 하나: 지금 목록의 답 없는 것 → 다음 목록의 답 없는 것 → 두 목록의 「잘 모르겠어요」.
 * 첫 번째로 비지 않은 묶음에서 날짜로 정한 자리를 고른다(같은 날에는 같은 것).
 */
export function pickToday(
  items: readonly MilestoneItem[],
  ageMonths: number | null,
  today: string,
): MilestoneItem | null {
  if (ageMonths === null) return null;
  const ages = items.map((i) => i.ageMonth);
  const current = currentListAge(ages, ageMonths);
  const next = listAges(ages).find((a) => a > ageMonths) ?? null;
  const inList = (age: number | null) => items.filter((i) => i.ageMonth === age);
  const groups = [
    inList(current).filter((i) => i.check === null),
    inList(next).filter((i) => i.check === null),
    [...inList(current), ...inList(next)].filter((i) => i.check?.answer === "unsure"),
  ];
  const group = groups.find((g) => g.length > 0);
  if (!group) return null;
  const sorted = [...group].sort((a, b) => (a.id < b.id ? -1 : 1));
  const dayNumber = Math.floor(Date.parse(today) / 86_400_000);
  return sorted[dayNumber % sorted.length] ?? null;
}

/** 한국 날짜 `today`(YYYY-MM-DD)의 0시를 UTC ISO 로. */
export const seoulDayStart = (today: string): string =>
  new Date(Date.parse(`${today}T00:00:00+09:00`)).toISOString();

export const todayInSeoul = (nowMs: number): string => seoulDateOf(nowMs);

/** 작년 오늘 후보(가까운 순): 1·2·3년 전 같은 날, 그다음 6개월 전. 그 달에 없는 날짜(2월 29일·31일)는 뺀다. */
export function onThisDayCandidates(today: string): { date: string; label: string }[] {
  const day = today.slice(8);
  return [
    { months: 12, label: "1년 전 오늘" },
    { months: 24, label: "2년 전 오늘" },
    { months: 36, label: "3년 전 오늘" },
    { months: 6, label: "6개월 전 오늘" },
  ]
    .map(({ months, label }) => ({ date: minusMonths(today, months), label }))
    .filter((c) => c.date.slice(8) === day);
}
