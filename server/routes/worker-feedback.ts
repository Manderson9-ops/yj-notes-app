// 집 PC 워커 API — 앱 의견(T-FB1). 인증(Bearer)은 worker.ts 의 미들웨어가 앞에서 한다(이 라우트들은 그 뒤에 등록된다).
// 의견 글(body)은 S1: 로그·오류에 쓰지 않는다. 응답에는 기록자(by)·기기(device_id)를 내보내지 않는다.
import type { Hono } from "hono";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import {
  FEEDBACK_ID_RE,
  FEEDBACK_WORKER_MAX_BYTES,
  FEEDBACK_WORKER_PAGE,
  FEEDBACK_WORKER_SETTLE_MS,
  WorkerFeedbackCursorSchema,
  WorkerFeedbackStatusSchema,
  type FeedbackConfirm,
  type FeedbackKind,
  type FeedbackStatus,
  type WontReason,
  type WorkerFeedbackItem,
  type WorkerFeedbackPage,
} from "../../shared/feedback-schema";

const iso = (ms: number): string => new Date(ms).toISOString();
const notFound = () => errorResponse(404, "not_found", "찾을 수 없어요.");
const encoder = new TextEncoder();

interface Row {
  id: number;
  kind: FeedbackKind;
  body: string;
  route: string;
  app_version: string;
  build: string;
  viewport_w: number;
  status: FeedbackStatus;
  wont_reason: WontReason | null;
  card: string | null;
  reopen_count: number;
  confirm: FeedbackConfirm | null;
  created_at: string;
  updated_at: string;
  family_at: string;
}

function toItem(r: Row): WorkerFeedbackItem {
  return {
    id: r.id,
    kind: r.kind,
    body: r.body,
    route: r.route,
    appVersion: r.app_version,
    build: r.build,
    viewportW: r.viewport_w,
    status: r.status,
    wontReason: r.wont_reason,
    card: r.card,
    reopenCount: r.reopen_count,
    confirm: r.confirm,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    familyAt: r.family_at,
  };
}

/**
 * 한 쪽(page)을 만든다. 바이트 상한을 넘으면 **뒤쪽 행부터** 빼고 `more` 를 켠다 — 커서가 빠진 행을 건너뛰지 않게.
 * 행이 있으면 적어도 한 행은 담는다. `next` = 마지막으로 담은 행의 두 값(없으면 요청 커서 그대로, 처음이면 null).
 */
export function fitFeedbackPage(
  items: WorkerFeedbackItem[],
  requested: { afterAt: string; afterId: number } | null,
  pageFull: boolean,
  maxBytes: number = FEEDBACK_WORKER_MAX_BYTES,
): WorkerFeedbackPage {
  const kept = [...items];
  let trimmed = false;
  const build = (): WorkerFeedbackPage => {
    const last = kept[kept.length - 1];
    return {
      items: kept,
      next: last ? { afterAt: last.familyAt, afterId: last.id } : requested,
      more: pageFull || trimmed,
    };
  };
  while (kept.length > 1 && encoder.encode(JSON.stringify(build())).byteLength > maxBytes) {
    kept.pop();
    trimmed = true;
  }
  return build();
}

export function registerWorkerFeedbackRoutes(routes: Hono<AppEnv>): void {
  routes.get("/api/worker/feedback", async (c) => {
    const cursor = WorkerFeedbackCursorSchema.safeParse({
      after_at: c.req.query("after_at"),
      after_id: c.req.query("after_id"),
    });
    if (!cursor.success) return errorResponse(400, "bad_request", "잘못된 요청이에요.");
    const { after_at: afterAt, after_id: afterIdRaw } = cursor.data;
    const requested =
      afterAt !== undefined && afterIdRaw !== undefined
        ? { afterAt, afterId: Number(afterIdRaw) }
        : null;
    const settled = iso(c.get("deps").now() - FEEDBACK_WORKER_SETTLE_MS);
    const cols = `id, kind, body, route, app_version, build, viewport_w, status, wont_reason, card,
                  reopen_count, confirm, created_at, updated_at, family_at`;
    const db = c.env.DB;
    const stmt = requested
      ? db
          .prepare(
            `SELECT ${cols} FROM app_feedback
             WHERE (family_at > ?1 OR (family_at = ?1 AND id > ?2)) AND family_at <= ?3
             ORDER BY family_at, id LIMIT ?4`,
          )
          .bind(requested.afterAt, requested.afterId, settled, FEEDBACK_WORKER_PAGE)
      : db
          .prepare(
            `SELECT ${cols} FROM app_feedback WHERE family_at <= ?1 ORDER BY family_at, id LIMIT ?2`,
          )
          .bind(settled, FEEDBACK_WORKER_PAGE);
    const rows = await stmt.all<Row>();
    const page = fitFeedbackPage(
      rows.results.map(toItem),
      requested,
      rows.results.length >= FEEDBACK_WORKER_PAGE,
    );
    return jsonResponse(200, page, { "Cache-Control": "no-store" });
  });

  routes.post("/api/worker/feedback/:id/status", async (c) => {
    const rawId = c.req.param("id");
    if (!FEEDBACK_ID_RE.test(rawId)) return notFound();
    let raw: unknown;
    try {
      raw = await c.req.raw.json();
    } catch {
      raw = undefined;
    }
    const parsed = WorkerFeedbackStatusSchema.safeParse(raw);
    if (!parsed.success) return errorResponse(422, "validation_error", "입력을 확인해 주세요.");
    const { status, wont_reason: reason, card } = parsed.data;
    const id = Number(rawId);
    const res = await c.env.DB.prepare(
      `UPDATE app_feedback SET
         status = ?1, wont_reason = ?2, card = COALESCE(?3, card), updated_at = ?4,
         done_seen_at = CASE WHEN ?1 = 'done' AND status <> 'done' THEN NULL ELSE done_seen_at END,
         confirm = CASE WHEN ?1 = 'done' AND status <> 'done' THEN NULL ELSE confirm END
       WHERE id = ?5`,
    )
      .bind(status, reason ?? null, card ?? null, iso(c.get("deps").now()), id)
      .run();
    if (res.meta.changes === 0) return notFound();
    return jsonResponse(200, { id, status });
  });
}
