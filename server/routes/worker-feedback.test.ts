// 앱 의견 워커 API 시험: 커서·200KB 상한·상태 쓰기·재열림 순환. 합성 문장만.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { sessionCall, workerCall } from "../test-utils/ask";
import { ORIGIN, TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";
import type { WorkerFeedbackItem, WorkerFeedbackPage } from "../../shared/feedback-schema";
import { fitFeedbackPage } from "./worker-feedback";
import { workerRoutes } from "./worker";

let h: Harness;
let cookie: string;
let errors: MockInstance<typeof console.error>;
beforeEach(async () => {
  h = await createHarness();
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  cookie = cookieFrom(await h.login(TEST_PIN));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const app = (method: string, path: string, json?: unknown) =>
  sessionCall(h, cookie, method, path, json);
const sql = (s: string, ...args: (string | number | null)[]) =>
  h.fake.sqlite.prepare(s).run(...args);
const row = (id: number) =>
  h.fake.sqlite.prepare("SELECT * FROM app_feedback WHERE id = ?").get(id) as
    Record<string, string | number | null> | undefined;
const SETTLE = 6000;

async function create(body = "버튼이 잘 안 눌려요", over: Record<string, unknown> = {}) {
  const res = await app("POST", "/api/feedback", {
    kind: "broken",
    body,
    by: "엄마",
    deviceId: "dev-1",
    route: "/logs/abc",
    appVersion: "0.0.0",
    build: "",
    viewportW: 360,
    ...over,
  });
  expect(res.status).toBe(201);
  return (await res.json<{ id: number }>()).id;
}
async function pull(query = ""): Promise<WorkerFeedbackPage> {
  const res = await workerCall(h, "GET", `/api/worker/feedback${query}`);
  expect(res.status).toBe(200);
  return res.json<WorkerFeedbackPage>();
}
const setStatus = (id: number, json: unknown) =>
  workerCall(h, "POST", `/api/worker/feedback/${String(id)}/status`, json);
const cursorQuery = (p: WorkerFeedbackPage): string =>
  p.next ? `?after_at=${p.next.afterAt}&after_id=${String(p.next.afterId)}` : "";
/** 같은 family_at 을 갖는 행을 직접 넣는다. */
function insertAt(familyAt: string, body = "합성"): number {
  const r = sql(
    `INSERT INTO app_feedback (by, device_id, kind, body, route, app_version, build, viewport_w, created_at, updated_at, family_at)
     VALUES ('엄마','d','wish',?,'/','0','',360,?,?,?)`,
    body,
    familyAt,
    familyAt,
    familyAt,
  );
  return Number(r.lastInsertRowid);
}

describe("GET /api/worker/feedback", () => {
  it("by·device_id 없이 정해진 칸만, no-store, 방금 넣은 행은 5초 뒤에 온다", async () => {
    const id = await create();
    expect((await pull()).items).toHaveLength(0);
    h.clock.t += 4999;
    expect((await pull()).items).toHaveLength(0);
    h.clock.t += 1;
    const res = await workerCall(h, "GET", "/api/worker/feedback");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const page = await res.json<WorkerFeedbackPage>();
    expect(page.items).toHaveLength(1);
    const [it0] = page.items;
    if (!it0) throw new Error("no item");
    expect(it0.id).toBe(id);
    expect(it0.route).toBe("/logs/abc");
    expect(Object.keys(it0).sort()).toEqual(
      [
        "appVersion",
        "body",
        "build",
        "card",
        "confirm",
        "context",
        "createdAt",
        "familyAt",
        "id",
        "kind",
        "reopenCount",
        "route",
        "status",
        "updatedAt",
        "viewportW",
        "wontReason",
      ].sort(),
    );
    expect(JSON.stringify(page)).not.toContain("엄마");
    expect(JSON.stringify(page)).not.toContain("dev-1");
    expect(page.more).toBe(false);
    expect(page.next).toEqual({ afterAt: it0.familyAt, afterId: id });
  });

  it("커서 뒤만 오고, 빈 결과면 요청 커서 그대로·처음이면 null", async () => {
    const a = await create("첫째");
    h.clock.t += SETTLE;
    const p1 = await pull();
    expect(p1.items.map((i) => i.id)).toEqual([a]);
    const p2 = await pull(cursorQuery(p1));
    expect(p2.items).toHaveLength(0);
    expect(p2.next).toEqual(p1.next);
    expect((await pull()).next).not.toBeNull();
    const empty = await pull("?after_at=2030-01-01T00:00:00.000Z&after_id=0");
    expect(empty.items).toHaveLength(1);
    sql("DELETE FROM app_feedback");
    expect((await pull()).next).toBeNull();
  });

  it("커서 파라미터 오류는 400: 하나만·형식 오류", async () => {
    for (const q of [
      "?after_at=2030-01-01T00:00:00.000Z",
      "?after_id=1",
      "?after_at=2030-01-01T00:00:00Z&after_id=1",
      "?after_at=2030-01-01T00:00:00.000Z&after_id=abc",
      "?after_at=2030-01-01T00:00:00.000Z&after_id=1234567890",
      "?after_at=2030-01-01T00:00:00.000Z&after_id=-1",
    ]) {
      const res = await workerCall(h, "GET", `/api/worker/feedback${q}`);
      expect(res.status, q).toBe(400);
    }
  });

  it("family_at 이 같은 두 행이 커서 경계에서 빠짐없이 받아진다", async () => {
    const at = new Date(h.clock.t - 60_000).toISOString();
    const a = insertAt(at, "같은 시각 하나");
    const b = insertAt(at, "같은 시각 둘");
    const c3 = insertAt(at, "같은 시각 셋");
    const p1 = await pull(`?after_at=${new Date(h.clock.t - 120_000).toISOString()}&after_id=0`);
    expect(p1.items.map((i) => i.id)).toEqual([a, b, c3]);
    const afterFirst = `?after_at=${at}&after_id=${String(a)}`;
    expect((await pull(afterFirst)).items.map((i) => i.id)).toEqual([b, c3]);
    const afterSecond = `?after_at=${at}&after_id=${String(b)}`;
    expect((await pull(afterSecond)).items.map((i) => i.id)).toEqual([c3]);
  });

  it("100건 쪽 + more, 이어 받으면 빠짐·겹침 없이 전부", async () => {
    const ids: number[] = [];
    const base = h.clock.t - 3_600_000;
    for (let i = 0; i < 130; i++)
      ids.push(insertAt(new Date(base + Math.floor(i / 2)).toISOString()));
    const got: number[] = [];
    let q = "";
    let pages = 0;
    for (;;) {
      const p = await pull(q);
      got.push(...p.items.map((i) => i.id));
      pages++;
      if (pages === 1) {
        expect(p.items).toHaveLength(100);
        expect(p.more).toBe(true);
      }
      if (!p.more) break;
      q = cursorQuery(p);
    }
    expect(got).toEqual(ids);
  });

  it("바이트 상한은 뒤쪽 행부터 빼고 more=true, 한 행은 늘 담는다", () => {
    const mk = (id: number): WorkerFeedbackItem => ({
      id,
      kind: "wish",
      body: "가".repeat(280),
      route: "/",
      appVersion: "0",
      build: "",
      viewportW: 360,
      status: "new",
      wontReason: null,
      card: null,
      reopenCount: 0,
      confirm: null,
      createdAt: "2030-01-01T00:00:00.000Z",
      updatedAt: "2030-01-01T00:00:00.000Z",
      familyAt: `2030-01-01T00:00:0${String(id)}.000Z`,
      context: null,
    });
    const items = [1, 2, 3, 4, 5].map(mk);
    const one = new TextEncoder().encode(JSON.stringify(mk(1))).byteLength;
    const page = fitFeedbackPage(items, null, false, one * 3);
    expect(page.items.map((i) => i.id)).toEqual([1, 2]);
    expect(page.more).toBe(true);
    expect(page.next).toEqual({ afterAt: "2030-01-01T00:00:02.000Z", afterId: 2 });
    const tiny = fitFeedbackPage(items, null, false, 10);
    expect(tiny.items.map((i) => i.id)).toEqual([1]);
    expect(fitFeedbackPage(items, null, false).more).toBe(false);
    expect(fitFeedbackPage([], { afterAt: "x", afterId: 7 }, false).next).toEqual({
      afterAt: "x",
      afterId: 7,
    });
  });
});

describe("GET /api/worker/feedback context (T-FB2)", () => {
  const ctx = (over: Record<string, unknown> = {}) => ({
    anchorId: "home",
    trail: ["shell", "notes"],
    itemIndex: 2,
    theme: "crayon",
    scheme: "dark",
    contrast: true,
    largeText: false,
    viewportH: 640,
    ...over,
  });

  it("context 가 있으면 배열 trail·boolean 으로 풀어 주고, 행이 없으면 null", async () => {
    const withCtx = await create("짚음", { context: ctx() });
    const plain = await create("안 짚음");
    const whole = await create("화면 전체", {
      context: ctx({
        anchorId: undefined,
        itemIndex: undefined,
        trail: [],
        contrast: false,
        largeText: true,
      }),
    });
    const dropped = await create("버림", {
      context: ctx({ anchorId: "ghost.thing", trail: ["shell", "ghost"] }),
    });
    h.clock.t += SETTLE;
    const page = await pull();
    expect(page.items.map((i) => i.id)).toEqual([withCtx, plain, whole, dropped]);
    expect(page.items[0]?.context).toEqual({
      anchorId: "home",
      trail: ["shell", "notes"],
      itemIndex: 2,
      theme: "crayon",
      scheme: "dark",
      contrast: true,
      largeText: false,
      viewportH: 640,
      dropped: 0,
    });
    expect(page.items[1]?.context).toBeNull();
    expect(page.items[2]?.context).toEqual({
      anchorId: null,
      trail: [],
      itemIndex: null,
      theme: "crayon",
      scheme: "dark",
      contrast: false,
      largeText: true,
      viewportH: 640,
      dropped: 0,
    });
    expect(page.items[3]?.context).toMatchObject({ anchorId: null, trail: ["shell"], dropped: 2 });
    const raw = JSON.stringify(page);
    expect(raw).not.toContain("ghost");
    expect(raw).not.toContain("feedback_id");
    expect(raw).not.toContain("엄마");
  });

  it("저장된 trail 이 깨져 있으면 그 행만 context null 이고 쪽은 그대로 나간다", async () => {
    const bad = await create("깨진 trail", { context: ctx() });
    const good = await create("멀쩡", { context: ctx() });
    // CHECK 를 잠시 끄고 깨진 값을 넣는다(실제로는 CHECK 가 막는 값).
    h.fake.sqlite.exec("PRAGMA ignore_check_constraints = ON");
    sql("UPDATE app_feedback_context SET trail = ? WHERE feedback_id = ?", "{깨짐", bad);
    h.fake.sqlite.exec("PRAGMA ignore_check_constraints = OFF");
    h.clock.t += SETTLE;
    const page = await pull();
    expect(page.items.map((i) => i.id)).toEqual([bad, good]);
    expect(page.items[0]?.context).toBeNull();
    expect(page.items[1]?.context).toMatchObject({ anchorId: "home", trail: ["shell", "notes"] });
    expect(errors).not.toHaveBeenCalled();
  });

  it("한 행의 context 는 1KB 미만(최대값 기준)이고 커서 쪽 나누기는 그대로 맞는다", async () => {
    const worst = ctx({
      anchorId: "settings",
      trail: ["shell", "home", "notes", "note"],
      itemIndex: 999,
      viewportH: 10_000,
    });
    for (let i = 0; i < 3; i++) await create(`합성 ${String(i)}`, { context: worst });
    h.clock.t += SETTLE;
    const page = await pull();
    expect(page.items).toHaveLength(3);
    for (const it of page.items) {
      expect(JSON.stringify(it.context).length).toBeLessThan(1024);
    }
    expect(page.next?.afterId).toBe(page.items[2]?.id);
    expect((await pull(cursorQuery(page))).items).toHaveLength(0);
  });
});

describe("POST /api/worker/feedback/:id/status", () => {
  it("상태만 바꾸면 family_at 이 그대로라 다시 조회되지 않는다", async () => {
    const id = await create();
    h.clock.t += SETTLE;
    const p1 = await pull();
    h.clock.t += 1000;
    const res = await setStatus(id, { status: "doing" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id, status: "doing" });
    expect(row(id)?.family_at).toBe(p1.items[0]?.familyAt);
    expect(row(id)?.updated_at).toBe(new Date(h.clock.t).toISOString());
    expect((await pull(cursorQuery(p1))).items).toHaveLength(0);
  });

  it("wont 는 사유가 있어야 하고, 사유는 wont 에서만", async () => {
    const id = await create();
    expect((await setStatus(id, { status: "wont" })).status).toBe(422);
    expect((await setStatus(id, { status: "doing", wont_reason: "dup" })).status).toBe(422);
    expect((await setStatus(id, { status: "wont", wont_reason: "nope" })).status).toBe(422);
    expect((await setStatus(id, { status: "wont", wont_reason: "later" })).status).toBe(200);
    expect(row(id)?.wont_reason).toBe("later");
    expect((await setStatus(id, { status: "queued" })).status).toBe(200);
    expect(row(id)?.wont_reason).toBeNull();
  });

  it("열거값 밖·new·여분 키(자유 글 note 등)·카드 형식 오류·비 JSON 은 422", async () => {
    const id = await create();
    for (const body of [
      { status: "new" },
      { status: "closed" },
      { status: "done", note: "자유 글" },
      { status: "done", card: "t-q5" },
      { status: "done", card: "T-" + "A".repeat(31) },
      { status: "done", card: "X-1" },
      {},
      "str",
    ]) {
      expect((await setStatus(id, body)).status, JSON.stringify(body)).toBe(422);
    }
    expect((await setStatus(id, { status: "done", card: "T-FB1" })).status).toBe(200);
    expect(row(id)?.card).toBe("T-FB1");
    expect((await setStatus(id, { status: "doing" })).status).toBe(200);
    expect(row(id)?.card).toBe("T-FB1");
    const raw = await h.handle(
      new Request(`${ORIGIN}/api/worker/feedback/${String(id)}/status`, {
        method: "POST",
        headers: {
          Authorization: "Bearer test-worker-token-0123456789abcdef",
          "Content-Type": "application/json",
        },
        body: "{",
      }),
    );
    expect(raw.status).toBe(422);
  });

  it("없는 id·정수 아닌 id 는 404", async () => {
    expect((await setStatus(9999, { status: "doing" })).status).toBe(404);
    const res = await workerCall(h, "POST", "/api/worker/feedback/abc/status", { status: "doing" });
    expect(res.status).toBe(404);
  });

  it("done 이 아니던 행을 done 으로 바꿀 때만 안내·확인을 비운다 (A4·A5 순환)", async () => {
    const id = await create();
    h.clock.t += SETTLE;
    expect((await setStatus(id, { status: "done" })).status).toBe(200);
    const notice = async () =>
      await (
        await app("GET", "/api/feedback/notice?device=dev-1")
      ).json<{ item: { id: number } | null }>();
    expect((await notice()).item?.id).toBe(id);
    expect((await app("POST", `/api/feedback/${String(id)}/seen`, {})).status).toBe(204);
    expect((await notice()).item).toBeNull();
    // 이미 done 에 done 을 또 보내면 아무것도 비우지 않는다.
    expect((await setStatus(id, { status: "done" })).status).toBe(200);
    expect(row(id)?.done_seen_at).not.toBeNull();
    expect((await notice()).item).toBeNull();

    // 아직 안 돼요 → new, 커서 조회에 다시 잡힌다.
    const before = await pull();
    h.clock.t += 10_000;
    const still = await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "still" });
    expect(await still.json()).toEqual({ status: "new", reopenCount: 1 });
    h.clock.t += SETTLE;
    const again = await pull(cursorQuery(before));
    expect(again.items.map((i) => i.id)).toEqual([id]);
    expect(again.items[0]?.status).toBe("new");
    expect(again.items[0]?.reopenCount).toBe(1);

    // 워커가 다시 done → 안내가 다시 그 행을 준다.
    expect((await setStatus(id, { status: "done" })).status).toBe(200);
    expect((await notice()).item?.id).toBe(id);
    expect(row(id)?.confirm).toBeNull();

    // ok 를 누른 뒤 done 이 아닌 상태를 거쳐 다시 done 이면 확인이 비워진다.
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "ok" })).status,
    ).toBe(200);
    expect(row(id)?.confirm).toBe("ok");
    expect((await setStatus(id, { status: "done" })).status).toBe(200);
    expect(row(id)?.confirm).toBe("ok");
    expect((await setStatus(id, { status: "doing" })).status).toBe(200);
    expect((await setStatus(id, { status: "done" })).status).toBe(200);
    expect(row(id)?.confirm).toBeNull();
    expect(row(id)?.done_seen_at).toBeNull();
  });

  it("body·by 가 응답과 로그에 없다", async () => {
    const id = await create("합성-비밀-글-QQ");
    h.clock.t += SETTLE;
    const status = await setStatus(id, { status: "done" });
    expect(await status.text()).not.toContain("합성-비밀-글-QQ");
    h.fake.failWith(new Error("boom"));
    const res = await workerCall(h, "GET", "/api/worker/feedback");
    h.fake.failWith(null);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("합성-비밀-글-QQ");
    expect(JSON.stringify(errors.mock.calls)).not.toContain("합성-비밀-글-QQ");
  });
});

describe("워커 경로 가드", () => {
  it("정식 경로는 통과, 끝 슬래시·%31·대문자는 404, 토큰 없음·쿠키만은 401", async () => {
    const id = await create();
    const good = await setStatus(id, { status: "doing" });
    expect(good.status).toBe(200);
    for (const path of [
      `/api/worker/feedback/${String(id)}/status/`,
      "/api/worker/feedback/%31/status",
      "/api/worker/FEEDBACK/1/status",
      "/api/worker/feedback/",
      "/api/Worker/feedback",
    ]) {
      const r = await workerCall(h, "POST", path, { status: "doing" });
      expect(r.status, path).toBe(404);
    }
    expect((await workerCall(h, "GET", "/api/worker/feedback", undefined, null)).status).toBe(401);
    const viaCookie = await h.handle(
      new Request(`${ORIGIN}/api/worker/feedback`, { headers: { Cookie: cookie } }),
    );
    expect(viaCookie.status).toBe(401);
  });

  it("가드 없이 라우트를 직접 불러도 Bearer 가 없으면 401 (이중 대조)", async () => {
    const get = await h.app.fetch(new Request(`${ORIGIN}/api/worker/feedback`), h.env);
    expect(get.status).toBe(401);
    const post = await h.app.fetch(
      new Request(`${ORIGIN}/api/worker/feedback/1/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "doing" }),
      }),
      h.env,
    );
    expect(post.status).toBe(401);
    expect(workerRoutes.routes.some((r) => r.path === "/api/worker/feedback")).toBe(true);
  });
});
