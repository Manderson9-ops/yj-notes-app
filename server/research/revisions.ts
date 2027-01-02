// GET /api/ask/:id 의 `revisions`(찾은 자료로 고친 답, T-K5 · docs/05).
import { parseCard } from "../ask/turns";
import { discardedAmong } from "./discarded";
import { urlState } from "./hide-sources";
import { REVISE_COPY } from "./labels";
import { hostOf } from "./sanitize";
import { showUnconfirmed } from "./settings";
import { NHS_LICENSE } from "../../shared/research-hosts";
import type { Revision } from "../../shared/research-view";

interface Row {
  version: number;
  turn_id: number;
  after_turn_id: number | null;
  change: string;
  changed: string;
  sources: string;
}

interface Stored {
  ref: string;
  org: string;
  url: string;
  quote: string | null;
}

function list(json: string): unknown[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as unknown[]) : [];
  } catch {
    return [];
  }
}

const stored = (v: unknown): v is Stored => {
  const s = v as Partial<Stored> | null;
  return (
    typeof s?.ref === "string" &&
    typeof s.org === "string" &&
    typeof s.url === "string" &&
    (typeof s.quote === "string" || s.quote === null)
  );
};

/**
 * 지금 답까지 고쳐 쓰기로만 이어진 판(`done`)에서 넣은 출처의 ref·주소.
 * 가족이 다시 답변을 받으면 같은 글자의 ref 가 다른 주소를 가리킬 수 있어 거기서 끊는다.
 */
export async function earlierSources(
  db: D1Database,
  questionId: number,
): Promise<{ ref: string; url: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT version, sources,
         (SELECT COALESCE(MAX(h.version), 0) + 1 FROM ask_answer_history h WHERE h.question_id = ?1) AS current
       FROM ask_revise WHERE question_id = ?1 AND status = 'done' AND version IS NOT NULL ORDER BY version DESC`,
    )
    .bind(questionId)
    .all<{ version: number; sources: string; current: number }>();
  const linked = results.filter((r, i) => r.version === r.current - i).reverse();
  return linked.flatMap((r) =>
    list(r.sources)
      .filter(stored)
      .map((s) => ({ ref: s.ref, url: s.url })),
  );
}

export async function revisionsOf(db: D1Database, questionId: number): Promise<Revision[]> {
  const { results } = await db
    .prepare(
      `SELECT version, turn_id, after_turn_id, change, changed, sources FROM ask_revise
       WHERE question_id = ?1 AND status = 'done' AND version IS NOT NULL ORDER BY version`,
    )
    .bind(questionId)
    .all<Row>();
  if (results.length === 0) return [];
  const urls = results.flatMap((r) =>
    list(r.sources)
      .filter(stored)
      .map((s) => s.url),
  );
  const { results: found } = await db
    .prepare(
      `SELECT url, status, quotes, fetched_at FROM evidence_found
       WHERE status != 'discarded' AND url IN (SELECT value FROM json_each(?1)) ORDER BY id`,
    )
    .bind(JSON.stringify(urls))
    .all<{ url: string; status: string; quotes: string; fetched_at: string }>();
  const state = (url: string) =>
    urlState(
      url,
      found.filter((r) => r.url === url),
    );
  // 올라간 뒤 관리자가 버린 자료: 꼬리표를 바꾸고 링크·발췌를 숨긴다(이어받은 판도 같다)
  const removed = await discardedAmong(db, urls);
  // 「확인 전 자료 숨기기」를 켜면 확인 전 출처는 꼬리표만 남긴다(hide-sources.ts 와 같은 규칙)
  const hide = !(await showUnconfirmed(db));
  const shown = (s: Stored) => {
    if (removed.has(s.url)) return { ref: s.ref, tag: REVISE_COPY.removed, url: null, quote: null };
    const { allConfirmed, noExcerpt } = state(s.url);
    if (hide && !allConfirmed) return { ref: s.ref, tag: tag(s), url: null, quote: null };
    return { ref: s.ref, tag: tag(s), url: s.url, quote: noExcerpt ? null : s.quote };
  };
  const tag = (s: Stored) => {
    const host = hostOf(s.url);
    const org = host === "nhs.uk" || host.endsWith(".nhs.uk") ? NHS_LICENSE : s.org;
    return `${state(s.url).allConfirmed ? REVISE_COPY.confirmed : REVISE_COPY.unconfirmed} · ${org}`;
  };
  // 앞 판에서 넣은 웹 할 일은 뒤 판에 그대로 남는다: 그 판의 답이 아직 쓰는 출처를 이어받는다
  const answers = await db
    .prepare(
      `SELECT version, answer_json FROM ask_answer_history WHERE question_id = ?1
       UNION ALL
       SELECT COALESCE((SELECT MAX(h.version) FROM ask_answer_history h WHERE h.question_id = ?1), 0) + 1,
              answer_json
       FROM ask_answer WHERE question_id = ?1`,
    )
    .bind(questionId)
    .all<{ version: number; answer_json: string }>();
  const usedRefs = new Map(
    answers.results.map((a) => {
      const card = parseCard(a.answer_json);
      return [
        a.version,
        new Set([
          ...(card?.tryNow ?? []).map((t) => t.basis),
          ...(card?.evidence ?? []).map((e) => e.ref),
        ]),
      ];
    }),
  );
  const earlier = new Map<string, Stored>();
  let last = 0;
  const sourcesOf = (r: Row): Stored[] => {
    // 사이에 가족의 다시 답변이 끼면 이어받지 않는다(earlierSources 와 같은 규칙)
    if (r.version !== last + 1) earlier.clear();
    last = r.version;
    const own = list(r.sources).filter(stored);
    const used = usedRefs.get(r.version);
    const carried = [...earlier.values()].filter(
      (s) => used?.has(s.ref) === true && !own.some((o) => o.ref === s.ref),
    );
    for (const s of own) earlier.set(s.ref, s);
    return [...carried, ...own];
  };
  return results.map((r) => ({
    version: r.version,
    afterTurnId: r.after_turn_id,
    lines: [
      ...(r.turn_id > 0 ? [REVISE_COPY.card] : []),
      r.change === "action" ? REVISE_COPY.action : REVISE_COPY.fill,
    ],
    changed:
      r.change === "action"
        ? list(r.changed).filter((x): x is string => typeof x === "string")
        : [],
    sources: sourcesOf(r).map(shown),
  }));
}
