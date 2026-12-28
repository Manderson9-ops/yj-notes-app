// /api/milestones, /api/home/today (docs/05 「발달 이정표」). 인증은 functions/_middleware.ts 가 앞단에서 강제한다.
import { Hono } from "hono";
import { z } from "zod";
import { RECORDERS } from "../../shared/recorders";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import {
  latestNote,
  loadMilestones,
  onThisDayCandidates,
  pickToday,
  pressShape,
  seoulDayStart,
  todayInSeoul,
  writeInOrder,
} from "../lib/family";
import { previewOfDay } from "../../src/lib/notePreview";
import {
  answerSchema,
  type Check,
  type HomeToday,
  type Milestones,
} from "../../src/lib/milestoneSchemas";

export const milestoneRoutes = new Hono<AppEnv>();

milestoneRoutes.get("/api/milestones", async (c) => {
  const db = c.env.DB;
  const last = await latestNote(db);
  const body: Milestones = {
    ageMonths: last?.age_months ?? null,
    noteDate: last?.date ?? null,
    items: await loadMilestones(db),
  };
  return jsonResponse(200, body);
});

const PutBody = z.object({
  answer: answerSchema.nullable(),
  recorder: z.enum(RECORDERS),
  ...pressShape,
});

milestoneRoutes.put("/api/milestones/:id", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return errorResponse(400, "bad_request", "잘못된 요청이에요.");
  }
  const parsed = PutBody.safeParse(raw);
  if (!parsed.success) return errorResponse(422, "validation_error", "입력을 확인해 주세요.");
  const db = c.env.DB;
  const id = c.req.param("id");
  const found = await db
    .prepare("SELECT evidence_id FROM milestone WHERE evidence_id = ?")
    .bind(id)
    .first();
  if (!found) return errorResponse(404, "not_found", "찾을 수 없어요.");

  const { answer, recorder, ...press } = parsed.data;
  const now = c.get("deps").now();
  const check = await writeInOrder<Check>(
    db,
    now,
    `m:${id}`,
    press,
    (unseen, args) =>
      answer === null
        ? db
            .prepare(`DELETE FROM milestone_check WHERE evidence_id = ? AND ${unseen}`)
            .bind(id, ...args)
        : db
            .prepare(
              `INSERT INTO milestone_check (evidence_id, answer, recorder, updated_at)
               SELECT ?, ?, ?, ? WHERE ${unseen}
               ON CONFLICT (evidence_id) DO UPDATE SET
                 answer = excluded.answer, recorder = excluded.recorder, updated_at = excluded.updated_at`,
            )
            .bind(id, answer, recorder, new Date(now).toISOString(), ...args),
    db
      .prepare(
        "SELECT answer, recorder, updated_at AS updatedAt FROM milestone_check WHERE evidence_id = ?",
      )
      .bind(id),
  );
  return jsonResponse(200, { check });
});

milestoneRoutes.get("/api/home/today", async (c) => {
  const db = c.env.DB;
  const today = todayInSeoul(c.get("deps").now());
  const last = await latestNote(db);
  const answered = await db
    .prepare("SELECT 1 AS n FROM milestone_check WHERE updated_at >= ? LIMIT 1")
    .bind(seoulDayStart(today))
    .first();
  const answeredToday = answered !== null;
  const milestone = answeredToday
    ? null
    : pickToday(await loadMilestones(db), last?.age_months ?? null, today);

  let onThisDay: HomeToday["onThisDay"] = null;
  for (const cand of onThisDayCandidates(today)) {
    const day = await db
      .prepare("SELECT first_line FROM note_day WHERE date = ?")
      .bind(cand.date)
      .first<{ first_line: string }>();
    if (!day) continue;
    const items = await db
      .prepare("SELECT direction, body FROM note_item WHERE date = ? ORDER BY posted_at")
      .bind(cand.date)
      .all<{ direction: string; body: string }>();
    onThisDay = { ...cand, firstLine: previewOfDay(items.results, day.first_line) };
    break;
  }
  const body: HomeToday = { milestone, answeredToday, onThisDay };
  return jsonResponse(200, body);
});
