// T-FB1 앱 의견 라우트의 가드 시험(docs/04 §3-2 「검증」 ①③⑤). route-guard.test.ts 의 자동 수집과 같은 방식으로 새 라우트를 확인한다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ORIGIN,
  TEST_PIN,
  TEST_WORKER_TOKEN,
  cookieFrom,
  createHarness,
  type Harness,
} from "../../server/test-utils/harness";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const SESSION_ROUTES = [
  ["GET", "/api/feedback?by=x"],
  ["POST", "/api/feedback"],
  ["GET", "/api/feedback/notice?device=d"],
  ["POST", "/api/feedback/1/seen"],
  ["POST", "/api/feedback/1/confirm"],
] as const;
const WORKER_ROUTES = [
  ["GET", "/api/worker/feedback"],
  ["POST", "/api/worker/feedback/1/status"],
] as const;

const anon = (method: string, path: string, extra: Record<string, string> = {}) =>
  h.handle(
    new Request(ORIGIN + path, {
      method,
      headers: { Origin: ORIGIN, "Content-Type": "application/json", ...extra },
      ...(method === "GET" ? {} : { body: "{}" }),
    }),
  );

describe("앱 의견 라우트 가드", () => {
  it("앱에 등록돼 있고(자동 수집 대상) 무세션이면 401 auth_required", () => {
    const keys = h.app.routes.map((r) => `${r.method} ${r.path}`);
    expect(keys).toEqual(
      expect.arrayContaining([
        "POST /api/feedback",
        "GET /api/feedback",
        "GET /api/feedback/notice",
        "POST /api/feedback/:id/seen",
        "POST /api/feedback/:id/confirm",
        "GET /api/worker/feedback",
        "POST /api/worker/feedback/:id/status",
      ]),
    );
  });

  it("세션 없이 부르면 세션·워커 라우트 모두 401", async () => {
    for (const [m, p] of [...SESSION_ROUTES, ...WORKER_ROUTES]) {
      const res = await anon(m, p);
      expect(res.status, `${m} ${p}`).toBe(401);
      expect((await res.json<{ error: string }>()).error).toBe("auth_required");
    }
  });

  it("워커 Bearer 만으로는 세션 API 가 401", async () => {
    for (const [m, p] of SESSION_ROUTES) {
      const res = await anon(m, p, { Authorization: `Bearer ${TEST_WORKER_TOKEN}` });
      expect(res.status, `${m} ${p}`).toBe(401);
    }
  });

  it("세션 쿠키만으로는 워커 경로가 401", async () => {
    const cookie = cookieFrom(await h.login(TEST_PIN));
    for (const [m, p] of WORKER_ROUTES) {
      const res = await anon(m, p, { Cookie: cookie });
      expect(res.status, `${m} ${p}`).toBe(401);
    }
  });
});
