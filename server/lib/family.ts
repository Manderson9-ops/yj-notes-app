// 이정표 목록·「오늘 하나」·「작년 오늘」(docs/05 「발달 이정표」). 고르는 규칙은 순수 함수로 둔다.
import { z } from "zod";
import { milestoneSource } from "../../shared/milestone-source";
import { seoulDateOf } from "../../src/lib/dateFormat";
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

/** 저장 요청에 싣는 누름(둘 다 있어야 순서를 본다). */
export const pressShape = {
  device: z
    .string()
    .regex(/^[A-Za-z0-9-]{8,40}$/)
    .optional(),
  pressedAt: z.number().int().positive().optional(),
};

/** 같은 기기의 같거나 더 새 누름이 없을 때만 참. 1분 넘게 앞선 기록은 시계를 되돌린 것이라 보지 않는다. */
const UNSEEN = `NOT EXISTS (SELECT 1 FROM family_press
  WHERE target = ? AND device = ? AND pressed_at BETWEEN ? AND ? + 60000)`;

/** 순서 기록과 답 쓰기를 batch 하나로 하고, 지금 저장된 행을 돌려준다. */
export async function writeInOrder<T>(
  db: D1Database,
  now: number,
  target: string,
  { device, pressedAt }: { device?: string | undefined; pressedAt?: number | undefined },
  write: (unseen: string, args: (string | number | null)[]) => D1PreparedStatement,
  read: D1PreparedStatement,
): Promise<T | null> {
  const press = device !== undefined && pressedAt !== undefined;
  // 누름이 없으면 device = NULL 이라 조건이 늘 참이다.
  const args = press ? [target, device, pressedAt, pressedAt] : [target, null, 0, 0];
  const batch = [
    db.prepare("DELETE FROM family_press WHERE saved_at < ?").bind(now - 86_400_000),
    write(UNSEEN, args),
  ];
  if (press)
    batch.push(
      db
        .prepare(
          `INSERT INTO family_press (target, device, pressed_at, saved_at) SELECT ?, ?, ?, ? WHERE ${UNSEEN}
           ON CONFLICT (target, device) DO UPDATE SET pressed_at = excluded.pressed_at, saved_at = excluded.saved_at`,
        )
        .bind(target, device, pressedAt, now, ...args),
    );
  batch.push(read);
  const results = await db.batch<T>(batch);
  return results.at(-1)?.results[0] ?? null;
}

export const todayInSeoul = (nowMs: number): string => seoulDateOf(nowMs);

export { onThisDayCandidates, pickToday, seoulDayStart } from "./today";
