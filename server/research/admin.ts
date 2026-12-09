// 관리자 기기 판단(docs/04 §3-4 ①). 판단은 서명된 세션 쿠키에서 서버가 꺼낸 값으로만 한다 — 화면이 보낸 값은 쓰지 않는다.
// 모든 예외는 안에서 잡아 「관리자 아님」으로 돌린다. 기기 표시값은 로그·오류 응답에 쓰지 않는다.
import { COOKIE_NAME, getCookie, readSessionEpoch, verifySessionToken } from "../auth/session";
import { sha256Hex } from "../auth/worker";
import type { Env } from "../env";
import { ADMIN_TAGS_RE, SETTING_ADMIN_TAGS } from "../../shared/research-schema";

/** 이 요청의 세션 쿠키에서 만든 기기 표시값(SHA-256("yj-device|"+dev) 앞 12자). 쿠키를 풀지 못하면 null. */
export async function deviceTagOf(
  request: Request,
  env: Env,
  nowMs: number,
): Promise<string | null> {
  try {
    const token = getCookie(request.headers.get("Cookie"), COOKIE_NAME);
    if (!token) return null;
    const payload = await verifySessionToken(token, env.SESSION_SECRET, nowMs);
    if (!payload) return null;
    const epoch = await readSessionEpoch(env.DB);
    if (epoch === null || payload.epoch !== epoch) return null;
    return (await sha256Hex(`yj-device|${payload.dev}`)).slice(0, 12);
  } catch {
    return null;
  }
}

/** `admin_device_tags` 값 전체가 형식에 맞을 때만 목록, 하나라도 틀리면 부분 수락 없이 빈 목록. */
export async function adminTags(db: D1Database): Promise<string[]> {
  try {
    const row = await db
      .prepare("SELECT value FROM app_setting WHERE key = ?1")
      .bind(SETTING_ADMIN_TAGS)
      .first<{ value: string }>();
    if (!row || !ADMIN_TAGS_RE.test(row.value)) return [];
    return row.value.split(",");
  } catch {
    return [];
  }
}

export interface DeviceInfo {
  /** 쿠키에서 만든 표시값(풀지 못하면 null). */
  tag: string | null;
  admin: boolean;
}

export async function deviceInfo(request: Request, env: Env, nowMs: number): Promise<DeviceInfo> {
  const tag = await deviceTagOf(request, env, nowMs);
  if (tag === null) return { tag: null, admin: false };
  return { tag, admin: (await adminTags(env.DB)).includes(tag) };
}
