// GET /api/overview (docs/05 대시보드). 모든 숫자는 쿼리 값(P3). 자료가 없으면 0/빈 배열이다(오류 아님).
import { Hono } from "hono";
import type { AppEnv } from "../app";
import { jsonResponse } from "../http/errors";
import { workerOnline } from "../ask/seen";
import { TURN_ACTIVE } from "../ask/turns";
import { readIngestState } from "../lib/ingest-state";
import { readSyncSummary } from "../lib/sync-state";
import { previewOfDay } from "../../src/lib/notePreview";
import type { Overview } from "../../src/lib/notesSchemas";

export const overviewRoutes = new Hono<AppEnv>();

overviewRoutes.get("/api/overview", async (c) => {
  const db = c.env.DB;
  const days = await db
    .prepare(
      `SELECT COUNT(*) AS n, MIN(date) AS first, MAX(date) AS last,
              COALESCE(SUM(n_reports), 0) AS reports, COALESCE(SUM(n_comments), 0) AS comments
       FROM note_day`,
    )
    .first<{
      n: number;
      first: string | null;
      last: string | null;
      reports: number;
      comments: number;
    }>();
  const ingest = await db
    .prepare(
      `SELECT COALESCE(finished_at, started_at) AS at, status, source_commit
       FROM ingest_run WHERE status = 'ok' ORDER BY id DESC LIMIT 1`,
    )
    .first<{ at: string; status: "ok"; source_commit: string }>();
  const observed = await db
    .prepare("SELECT COUNT(DISTINCT evidence_id) AS n FROM observation")
    .first<{ n: number }>();
  const total = await db.prepare("SELECT COUNT(*) AS n FROM milestone").first<{ n: number }>();
  const recentNotes = await db
    .prepare(
      `SELECT date, age_months, first_line, n_comments FROM note_day ORDER BY date DESC LIMIT 3`,
    )
    .all<{ date: string; age_months: number; first_line: string; n_comments: number }>();
  const recentDates = recentNotes.results.map((r) => r.date);
  const recentItems = recentDates.length
    ? await db
        .prepare(
          `SELECT date, direction, body FROM note_item
           WHERE date IN (${recentDates.map(() => "?").join(",")}) ORDER BY posted_at`,
        )
        .bind(...recentDates)
        .all<{ date: string; direction: string; body: string }>()
    : { results: [] };
  const recentLogs = await db
    .prepare(
      `SELECT l.id, l.type, COALESCE(t.label_ko, l.type) AS type_label, l.occurred_on, l.recorder, l.note
       FROM family_log l LEFT JOIN log_type t ON t.code = l.type
       WHERE l.deleted_at IS NULL
       ORDER BY l.occurred_on DESC, l.created_at DESC LIMIT 5`,
    )
    .all<{
      id: string;
      type: string;
      type_label: string;
      occurred_on: string;
      recorder: string;
      note: string | null;
    }>();

  // R1-3: 마지막 전체 잠금 시각(없으면 null). 로그인한 사용자에게만 보인다(이 라우트는 세션 필요).
  const lock = await db
    .prepare("SELECT value FROM app_setting WHERE key = 'last_global_lock_at'")
    .first<{ value: string }>();

  // R2-1: 최근 7일 PIN 실패 횟수(auth_attempt 는 30일 보관). ok=0 행만 센다.
  const fail7 = await db
    .prepare("SELECT COUNT(*) AS n FROM auth_attempt WHERE ok = 0 AND at > ?1")
    .bind(new Date(c.get("deps").now() - 7 * 24 * 60 * 60_000).toISOString())
    .first<{ n: number }>();

  const ingestState = await readIngestState(db, c.get("deps").now());

  const nowMs = c.get("deps").now();
  const s = await readSyncSummary(db, nowMs);
  const sync = {
    state: s.state,
    lastOkAt: s.lastOkAt,
    lastAttemptAt: s.lastAttemptAt,
    lastAttemptReceivedAt: s.lastAttemptReceivedAt,
    newReports: s.newReports,
    lastNoteDate: s.lastNoteDate,
    code: s.code,
  };
  const askPending = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM ask_question WHERE deleted_at IS NULL AND status IN ('pending','claimed','answering','reviewing')",
    )
    .first<{ n: number }>();
  // 대화 중에는 질문이 done 이라 대기 중인 후속·카드가 빠지지 않게 활성 턴(삭제 안 된 질문의 것)을 더한다.
  const askTurns = await db
    .prepare(
      `SELECT COUNT(CASE WHEN t.status IN ${TURN_ACTIVE} OR t.card_status = 'pending' THEN 1 END) AS active,
              COUNT(CASE WHEN t.red_flag = 1 AND t.card_status = 'failed' THEN 1 END) AS red_unhandled
       FROM ask_turn t JOIN ask_question q ON q.id = t.question_id
       WHERE t.deleted_at IS NULL AND q.deleted_at IS NULL`,
    )
    .first<{ active: number; red_unhandled: number }>();
  // 7일 창은 질문 시각으로 건다: 카드 갱신이 ask_answer.created_at 을 새로 쓰므로 오래된 질문의 첫 답 소요가 다시 들어오지 않게.
  const askTimes = await db
    .prepare(
      `SELECT a.total_ms FROM ask_answer a JOIN ask_question q ON q.id = a.question_id
       WHERE a.total_ms IS NOT NULL AND q.created_at > ?1 ORDER BY a.total_ms LIMIT 1000`,
    )
    .bind(new Date(nowMs - 7 * 24 * 60 * 60_000).toISOString())
    .all<{ total_ms: number }>();
  const times = askTimes.results.map((r) => r.total_ms);
  const mid = Math.floor(times.length / 2);
  const medianTotalMs7d =
    times.length === 0
      ? null
      : times.length % 2 === 1
        ? (times[mid] ?? null)
        : Math.round(((times[mid - 1] ?? 0) + (times[mid] ?? 0)) / 2);

  // 최근 7일 가족 의견 수(숫자만, 본문 없음).
  const since7 = new Date(nowMs - 7 * 24 * 60 * 60_000).toISOString();
  const fbVotes = await db
    .prepare(
      `SELECT COALESCE(SUM(helpful), 0) AS up, COALESCE(SUM(1 - helpful), 0) AS down
       FROM ask_vote WHERE updated_at > ?1`,
    )
    .bind(since7)
    .first<{ up: number; down: number }>();
  const fbNotes = await db
    .prepare("SELECT COUNT(*) AS n FROM ask_feedback WHERE note IS NOT NULL AND created_at > ?1")
    .bind(since7)
    .first<{ n: number }>();

  const fb = await db
    .prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(kind = 'broken'), 0) AS broken FROM app_feedback WHERE status = 'new'",
    )
    .first<{ n: number; broken: number }>();

  const observedN = observed?.n ?? 0;
  // redUnhandled: 카드를 만들지 못한 위급 턴 수(홈 워커 상태 줄). 화면 스키마(Overview)에 필드가 생기기 전에도 보낸다.
  const ask = {
    pending: (askPending?.n ?? 0) + (askTurns?.active ?? 0),
    worker: await workerOnline(db, nowMs),
    medianTotalMs7d,
    feedback7d: { up: fbVotes?.up ?? 0, down: fbVotes?.down ?? 0, notes: fbNotes?.n ?? 0 },
    redUnhandled: askTurns?.red_unhandled ?? 0,
  };
  const body: Overview & { feedback: { new: number; broken: number } } = {
    noteDays: days?.n ?? 0,
    reports: days?.reports ?? 0,
    comments: days?.comments ?? 0,
    range: days?.first && days.last ? { from: days.first, to: days.last } : null,
    ingestState,
    sync,
    security: { lastGlobalLockAt: lock?.value ?? null, failures7d: fail7?.n ?? 0 },
    lastIngest: ingest
      ? { at: ingest.at, status: ingest.status, commit: ingest.source_commit }
      : null,
    ask,
    feedback: { new: fb?.n ?? 0, broken: fb?.broken ?? 0 },
    milestones: { observed: observedN, unobserved: Math.max(0, (total?.n ?? 0) - observedN) },
    recentNotes: recentNotes.results.map((r) => ({
      date: r.date,
      ageMonths: r.age_months,
      firstLine: previewOfDay(
        recentItems.results.filter((i) => i.date === r.date),
        r.first_line,
      ),
      nComments: r.n_comments,
    })),
    recentLogs: recentLogs.results.map((r) => ({
      id: r.id,
      type: r.type,
      typeLabel: r.type_label,
      occurredOn: r.occurred_on,
      recorder: r.recorder,
      note: r.note,
    })),
  };
  return jsonResponse(200, body);
});
