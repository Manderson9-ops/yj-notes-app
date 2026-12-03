// 앱 의견 세션 API (docs/05 「앱 의견」). 가족 누구나(세션 필요: 가드가 강제).
// 의견 글(body)·기록자(by)는 S1: 응답의 오류·로그에 쓰지 않는다. 오류는 일반 코드뿐.
import { Hono } from "hono";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import {
  FEEDBACK_DEVICE_LIMIT_24H,
  FEEDBACK_LIST_LIMIT,
  FEEDBACK_TOTAL_LIMIT_24H,
  FeedbackConfirmSchema,
  FeedbackCreateSchema,
  FeedbackListQuerySchema,
  FeedbackNoticeQuerySchema,
  sanitizeContext,
  type FeedbackConfirm,
  type FeedbackKind,
  type FeedbackListItem,
  type FeedbackNoticeItem,
  type FeedbackStatus,
  type WontReason,
} from "../../shared/feedback-schema";
import { badRequest, invalid, iso, notFound, parseId, readBody } from "./ask";

export const feedbackRoutes = new Hono<AppEnv>();

const DAY_MS = 24 * 60 * 60_000;
const tooMany = () =>
  errorResponse(429, "too_many", "의견을 너무 많이 보냈어요. 잠시 뒤에 다시 해 주세요.");
const notDone = () => errorResponse(409, "not_done", "지금 상태에서는 할 수 없어요.");

feedbackRoutes.post("/api/feedback", async (c) => {
  const raw = await readBody(c.req.raw);
  if (raw === undefined) return badRequest();
  const parsed = FeedbackCreateSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const f = parsed.data;
  const db = c.env.DB;
  const nowIso = iso(c.get("deps").now());
  const since = iso(c.get("deps").now() - DAY_MS);

  const counts = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM app_feedback WHERE device_id = ?1 AND created_at > ?2) AS device,
              (SELECT COUNT(*) FROM app_feedback WHERE created_at > ?2) AS total`,
    )
    .bind(f.deviceId, since)
    .first<{ device: number; total: number }>();
  if ((counts?.device ?? 0) >= FEEDBACK_DEVICE_LIMIT_24H) return tooMany();
  if ((counts?.total ?? 0) >= FEEDBACK_TOTAL_LIMIT_24H) return tooMany();

  const insertFeedback = db
    .prepare(
      `INSERT INTO app_feedback
         (by, device_id, kind, body, route, app_version, build, viewport_w, created_at, updated_at, family_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9)`,
    )
    .bind(f.by, f.deviceId, f.kind, f.body, f.route, f.appVersion, f.build, f.viewportW, nowIso);
  if (!f.context) {
    const ins = await insertFeedback.run();
    return jsonResponse(201, { id: ins.meta.last_row_id, status: "new" });
  }
  // 화면 상태 행은 의견 행과 한 batch 로: 둘째가 실패하면 첫째도 없다. 등록표에 없는 아이디는 버린다(저장 안 함).
  const fbCtx = sanitizeContext(f.context);
  const [ins] = await db.batch([
    insertFeedback,
    db
      .prepare(
        `INSERT INTO app_feedback_context
           (feedback_id, anchor_id, trail, item_index, theme, scheme, contrast, large_text, viewport_h, dropped)
         VALUES (last_insert_rowid(), ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
      )
      .bind(
        fbCtx.anchorId,
        JSON.stringify(fbCtx.trail),
        fbCtx.itemIndex,
        fbCtx.theme,
        fbCtx.scheme,
        fbCtx.contrast ? 1 : 0,
        fbCtx.largeText ? 1 : 0,
        fbCtx.viewportH,
        fbCtx.dropped,
      ),
  ]);
  return jsonResponse(201, { id: ins?.meta.last_row_id, status: "new" });
});

interface ListRow {
  id: number;
  kind: FeedbackKind;
  body: string;
  status: FeedbackStatus;
  wont_reason: WontReason | null;
  reopen_count: number;
  confirm: FeedbackConfirm | null;
  created_at: string;
  updated_at: string;
  anchor_id: string | null;
}

feedbackRoutes.get("/api/feedback", async (c) => {
  const q = FeedbackListQuerySchema.safeParse({ by: c.req.query("by") });
  if (!q.success) return invalid();
  const rows = await c.env.DB.prepare(
    `SELECT f.id, f.kind, f.body, f.status, f.wont_reason, f.reopen_count, f.confirm, f.created_at, f.updated_at,
            c.anchor_id
     FROM app_feedback f LEFT JOIN app_feedback_context c ON c.feedback_id = f.id
     WHERE f.by = ?1 ORDER BY f.id DESC LIMIT ?2`,
  )
    .bind(q.data.by, FEEDBACK_LIST_LIMIT)
    .all<ListRow>();
  const items: FeedbackListItem[] = rows.results.map((r) => ({
    id: r.id,
    kind: r.kind,
    body: r.body,
    status: r.status,
    wontReason: r.wont_reason,
    reopenCount: r.reopen_count,
    confirm: r.confirm,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    anchorId: r.anchor_id,
  }));
  return jsonResponse(200, { items });
});

feedbackRoutes.get("/api/feedback/notice", async (c) => {
  const q = FeedbackNoticeQuerySchema.safeParse({
    device: c.req.query("device"),
    by: c.req.query("by"),
  });
  if (!q.success) return invalid();
  const { device, by } = q.data;
  const row = await c.env.DB.prepare(
    `SELECT id, kind, body, updated_at FROM app_feedback
     WHERE status = 'done' AND done_seen_at IS NULL AND (device_id = ?1 OR by = ?2)
     ORDER BY updated_at, id LIMIT 1`,
  )
    .bind(device, by ?? null)
    .first<{ id: number; kind: FeedbackKind; body: string; updated_at: string }>();
  const item: FeedbackNoticeItem | null = row
    ? { id: row.id, kind: row.kind, body: row.body, updatedAt: row.updated_at }
    : null;
  return jsonResponse(200, { item });
});

/** 조건 UPDATE 가 0행일 때: 없는 의견이면 404, 있는데 `done` 이 아니면 409. */
async function missOrNotDone(db: D1Database, id: number): Promise<Response> {
  const row = await db
    .prepare("SELECT id FROM app_feedback WHERE id = ?1")
    .bind(id)
    .first<{ id: number }>();
  return row ? notDone() : notFound();
}

feedbackRoutes.post("/api/feedback/:id/seen", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return notFound();
  const db = c.env.DB;
  const res = await db
    .prepare(
      `UPDATE app_feedback SET done_seen_at = COALESCE(done_seen_at, ?2) WHERE id = ?1 AND status = 'done'`,
    )
    .bind(id, iso(c.get("deps").now()))
    .run();
  if (res.meta.changes === 0) return missOrNotDone(db, id);
  return new Response(null, { status: 204 });
});

feedbackRoutes.post("/api/feedback/:id/confirm", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return notFound();
  const raw = await readBody(c.req.raw);
  if (raw === undefined) return badRequest();
  const parsed = FeedbackConfirmSchema.safeParse(raw);
  if (!parsed.success) return invalid();
  const db = c.env.DB;
  const nowIso = iso(c.get("deps").now());
  const sql =
    parsed.data.confirm === "ok"
      ? `UPDATE app_feedback SET confirm = 'ok', done_seen_at = COALESCE(done_seen_at, ?2), updated_at = ?2
         WHERE id = ?1 AND status = 'done' RETURNING status, reopen_count`
      : `UPDATE app_feedback SET status = 'new', reopen_count = reopen_count + 1, done_seen_at = NULL, confirm = NULL,
           updated_at = ?2, family_at = ?2
         WHERE id = ?1 AND status = 'done' RETURNING status, reopen_count`;
  const row = await db
    .prepare(sql)
    .bind(id, nowIso)
    .first<{ status: FeedbackStatus; reopen_count: number }>();
  if (!row) return missOrNotDone(db, id);
  return jsonResponse(200, { status: row.status, reopenCount: row.reopen_count });
});
