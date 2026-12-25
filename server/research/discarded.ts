// 관리자가 「버리기」한 주소(T-K5). 같은 주소의 다른 행을 확인했으면 버린 것으로 보지 않는다.
import { RESEARCH_DISCARDED_LIMIT } from "../../shared/research-consts";

export async function discardedUrls(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT d.url FROM evidence_found d WHERE d.status = 'discarded'
         AND NOT EXISTS (SELECT 1 FROM evidence_found c WHERE c.url = d.url AND c.status = 'confirmed')
       GROUP BY d.url ORDER BY MAX(d.decided_at) DESC LIMIT ?1`,
    )
    .bind(RESEARCH_DISCARDED_LIMIT)
    .all<{ url: string }>();
  return results.map((r) => r.url);
}

/** 이 주소들 가운데 버린 것이 있는가(상한 없이 본다). */
export async function anyDiscarded(db: D1Database, urls: readonly string[]): Promise<boolean> {
  if (urls.length === 0) return false;
  const marks = urls.map((_, i) => `?${String(i + 1)}`).join(",");
  const row = await db
    .prepare(
      `SELECT 1 AS x FROM evidence_found d WHERE d.url IN (${marks}) AND d.status = 'discarded'
         AND NOT EXISTS (SELECT 1 FROM evidence_found c WHERE c.url = d.url AND c.status = 'confirmed')
       LIMIT 1`,
    )
    .bind(...urls)
    .first<{ x: number }>();
  return row !== null;
}
