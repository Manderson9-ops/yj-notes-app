// 「오늘 하나」·「작년 오늘」을 고르는 순수 규칙(docs/05). DB 를 쓰지 않아 e2e 목업(vite-plugins/mock)도 그대로 쓴다.
import { currentListAge, listAges } from "../../shared/milestone-source.ts";
import { minusMonths } from "../../src/lib/dateFormat.ts";
import type { MilestoneItem } from "../../src/lib/milestoneSchemas.ts";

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
