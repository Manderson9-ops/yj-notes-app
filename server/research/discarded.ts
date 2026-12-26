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

/** 이 주소들 가운데 버린 것(상한 없이 본다). */
export async function discardedAmong(
  db: D1Database,
  urls: readonly string[],
): Promise<Set<string>> {
  if (urls.length === 0) return new Set();
  // 주소 수와 상관없이 묶는 값은 하나다(D1 의 자리표 한도)
  const { results } = await db
    .prepare(
      `SELECT DISTINCT d.url FROM evidence_found d
       WHERE d.url IN (SELECT value FROM json_each(?1)) AND d.status = 'discarded'
         AND NOT EXISTS (SELECT 1 FROM evidence_found c WHERE c.url = d.url AND c.status = 'confirmed')`,
    )
    .bind(JSON.stringify(urls))
    .all<{ url: string }>();
  return new Set(results.map((r) => r.url));
}
