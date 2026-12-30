// 주소의 `#번호` 항목의 월령, 없으면 `?age=` → 보여 줄 월령. 둘 다 없거나 목록에 없는 값이면 기본(지금 목록, 없으면 첫 목록).
import { currentListAge, listAges } from "../../../shared/milestone-source";
import type { Milestones } from "../../lib/milestoneSchemas";

export function agesOf(data: Milestones): number[] {
  return [...new Set(data.items.map((i) => i.ageMonth))].sort((a, b) => a - b);
}

export function selectedAge(data: Milestones, param: string | null, hashId = ""): number | null {
  const ages = agesOf(data);
  const linked = data.items.find((i) => i.id === hashId)?.ageMonth;
  if (linked !== undefined) return linked;
  const wanted = Number(param);
  if (ages.includes(wanted)) return wanted;
  const all = data.items.map((i) => i.ageMonth);
  return currentListAge(all, data.ageMonths) ?? listAges(all)[0] ?? ages[0] ?? null;
}
