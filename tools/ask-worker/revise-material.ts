// 고쳐 쓰기(T-K5)에 쓸 수 있는 출처 고르기. 찾기가 `revise` 를 붙일 때와 고쳐 쓸 때가 같은 함수를 쓴다.
import { findKeyOf, type FindJob } from "./find-store.ts";
import type { ResearchRecord, ResearchSource, HeldCodes } from "./research-store.ts";
import { storedLinkOnly } from "./research-grade.ts";
import { ageFits, cleanWeb, researchRef } from "./research-text.ts";
import { REVISE_SOURCES_MAX, type ReviseMaterial } from "./revise.ts";

/** 대상 나이를 읽었고 아이 월령이 그 안인가. 모르면 아니다. */
export const sourceFitsAge = (s: ResearchSource, ageMonths: number | null): boolean =>
  s.ageMin !== undefined && ageFits({ min: s.ageMin, max: s.ageMax ?? null }, ageMonths);

/**
 * 가·나(근거로 쓸 수 있음) 먼저, 그다음 메모리에 쥔 healthychildren.org(근거 줄에만). 최대 2.
 * `urls` = 찾기가 쓸 수 있다고 알린 주소(예전 기록의 출처를 다시 쓴 경우).
 */
export function reviseMaterials(o: {
  records: readonly ResearchRecord[];
  job: FindJob;
  urls: ReadonlySet<string>;
  brief: ReadonlyMap<string, readonly ResearchSource[]>;
  held: HeldCodes;
}): ReviseMaterial[] {
  const key = findKeyOf(o.job);
  const own = (r: ResearchRecord): boolean => r.findKey === key || o.job.recordIds.includes(r.id);
  const basis = o.records
    .filter((r) => !r.hidden)
    .flatMap((r) => r.sources.filter((s) => own(r) || o.urls.has(s.url)))
    .filter((s) => (s.useClass === "가" || s.useClass === "나") && !storedLinkOnly(s))
    .map((s) => ({ s, use: "basis" as const }));
  const brief = (o.brief.get(key) ?? []).map((s) => ({ s, use: "brief" as const }));
  const seen = new Set<string>();
  const out: ReviseMaterial[] = [];
  for (const { s, use } of [...basis, ...brief]) {
    if (out.length >= REVISE_SOURCES_MAX || seen.has(s.url) || o.held.has(s.url)) continue;
    if (s.quotes.length === 0 || !sourceFitsAge(s, o.job.ageMonths)) continue;
    seen.add(s.url);
    const n = out.length + 1;
    let ref = researchRef(s.org, s.title, n);
    if (out.some((m) => m.ref === ref)) ref = `${ref.slice(0, 115)} (${String(n)})`;
    out.push({
      id: `N${String(n)}`,
      ref,
      org: s.org,
      title: s.title,
      url: s.url,
      grade: use === "brief" ? "다" : s.useClass === "나" ? "나" : "가",
      use,
      ageText: s.ageText ?? "",
      quotes: s.quotes.map((q) => cleanWeb(q, 1000)),
      context: s.context ?? [],
    });
  }
  return out;
}
