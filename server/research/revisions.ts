// GET /api/ask/:id 의 `revisions`(찾은 자료로 고친 답, T-K5 · docs/05).
import { REVISE_COPY } from "./labels";
import { hostOf } from "./sanitize";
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

export async function revisionsOf(db: D1Database, questionId: number): Promise<Revision[]> {
  const { results } = await db
    .prepare(
      `SELECT version, turn_id, after_turn_id, change, changed, sources FROM ask_revise
       WHERE question_id = ?1 AND status = 'done' AND version IS NOT NULL ORDER BY version`,
    )
    .bind(questionId)
    .all<Row>();
  if (results.length === 0) return [];
  const confirmed = new Set(
    (
      await db
        .prepare("SELECT DISTINCT url FROM evidence_found WHERE status = 'confirmed'")
        .all<{ url: string }>()
    ).results.map((r) => r.url),
  );
  const tag = (s: Stored) => {
    const host = hostOf(s.url);
    const org = host === "nhs.uk" || host.endsWith(".nhs.uk") ? NHS_LICENSE : s.org;
    return `${confirmed.has(s.url) ? REVISE_COPY.confirmed : REVISE_COPY.unconfirmed} · ${org}`;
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
    sources: list(r.sources)
      .filter(stored)
      .map((s) => ({ ref: s.ref, tag: tag(s), url: s.url, quote: s.quote })),
  }));
}
