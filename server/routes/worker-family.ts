// 집 PC 워커 API — 가족 기록의 고정 칸 읽기(T-K8, docs/05). 인증(Bearer)은 worker.ts 의 미들웨어가 앞에서 한다.
// 메모·자유 글·적은 사람·기기·번호·시각은 고르지도 내주지도 않는다. 내용은 로그·오류에 쓰지 않는다.
import type { Hono } from "hono";
import type { AppEnv } from "../app";
import { errorResponse, jsonResponse } from "../http/errors";
import {
  FAMILY_LOG_DAYS_DEFAULT,
  FAMILY_LOG_DAYS_MAX,
  FAMILY_LOG_ROWS_MAX,
  familyLogItemSchema,
  familyLogValues,
  fitFamilyLogs,
  type FamilyLogItem,
  type FamilyLogType,
} from "../../shared/family-logs";

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kstDate = (ms: number): string => new Date(ms + KST_OFFSET_MS).toISOString().slice(0, 10);

/** days 는 1~180 정수(없으면 120). 그 밖은 null. */
function parseDays(raw: string | null): number | null {
  if (raw === null) return FAMILY_LOG_DAYS_DEFAULT;
  if (!/^[0-9]{1,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= FAMILY_LOG_DAYS_MAX ? n : null;
}

export function registerWorkerFamilyRoutes(routes: Hono<AppEnv>): void {
  routes.get("/api/worker/family-logs", async (c) => {
    const days = parseDays(new URL(c.req.url).searchParams.get("days"));
    if (days === null) return errorResponse(400, "validation_error", "입력을 확인해 주세요.");
    const nowMs = c.get("deps").now();
    const { results } = await c.env.DB.prepare(
      `SELECT type, occurred_on, payload FROM family_log
       WHERE deleted_at IS NULL AND type IN ('meal','cry','skin_pick','bandage_step')
         AND occurred_on >= ?1 AND occurred_on <= ?2
       ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT ${String(FAMILY_LOG_ROWS_MAX)}`,
    )
      .bind(kstDate(nowMs - (days - 1) * 86_400_000), kstDate(nowMs))
      .all<{ type: FamilyLogType; occurred_on: string; payload: string }>();
    const items: FamilyLogItem[] = [];
    for (const r of results) {
      const values = familyLogValues(r.type, r.payload);
      // 날짜 모양이 다른 기록은 워커가 못 읽으므로 내보내지 않는다
      if (values && familyLogItemSchema.shape.on.safeParse(r.occurred_on).success)
        items.push({ type: r.type, on: r.occurred_on, values });
    }
    return jsonResponse(200, { items: fitFamilyLogs(items) });
  });
}
