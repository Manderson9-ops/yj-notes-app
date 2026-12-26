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
  /** 지금 답이 쓰는 ref(`basis`·`evidence.ref`). */
  used?: readonly string[];
  /** 앞 판에서 넣은 출처. 주소가 같을 때만 그 ref 를 다시 쓴다. */
  known?: readonly { ref: string; url: string }[];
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
    const first = o.known?.find((k) => k.url === s.url)?.ref ?? researchRef(s.org, s.title, n);
    // 다른 주소(주소를 모르는 지금 답의 ref 포함)와 같은 글자면 번호를 붙인다: 앞 판 할 일에 다른 링크가 붙지 않게
    const taken = (r: string): boolean => {
      if (out.some((m) => m.ref === r)) return true;
      const same = (o.known ?? []).filter((k) => k.ref === r);
      if (same.length > 0) return same.some((k) => k.url !== s.url);
      return o.used?.includes(r) === true;
    };
    let ref = first;
    for (let i = 2; taken(ref); i++) ref = `${first.slice(0, 113)} (${String(i)})`;
    out.push({
      id: `N${String(n)}`,
      ref,
      org: s.org,
      title: s.title,
      url: s.url,
      grade: use === "brief" ? "다" : s.useClass === "나" ? "나" : "가",
      use,
      ageText: s.ageText ?? "",
      ageSentence: s.ageSentence ?? "",
      quotes: s.quotes.map((q) => cleanWeb(q, 1000)),
      context: s.context ?? [],
      checkedAt: s.fetchedAt,
    });
  }
  return out;
}
