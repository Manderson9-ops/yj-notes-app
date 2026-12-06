// 앱 의견 세션 API 시험. 합성 문장만. node:sqlite 대역 D1 에 실제 마이그레이션을 적용한다.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { sessionCall, workerCall } from "../test-utils/ask";
import { TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";
import { FEEDBACK_ANCHORS, type FeedbackAnchor } from "../../shared/feedback-anchors";
import { FEEDBACK_DEVICE_LIMIT_24H, FEEDBACK_TOTAL_LIMIT_24H } from "../../shared/feedback-schema";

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

function sample(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: "broken",
    body: "버튼이 잘 안 눌려요",
    by: "엄마",
    deviceId: "dev-1",
    route: "/logs",
    appVersion: "0.0.0",
    build: "",
    viewportW: 360,
    ...over,
  };
}
const send = (over: Record<string, unknown> = {}) => app("POST", "/api/feedback", sample(over));
async function create(over: Record<string, unknown> = {}): Promise<number> {
  const res = await send(over);
  expect(res.status).toBe(201);
  return (await res.json<{ id: number }>()).id;
}
const setDone = (id: number) =>
  sql(
    "UPDATE app_feedback SET status='done', updated_at=? WHERE id=?",
    "2030-01-01T00:01:00.000Z",
    id,
  );

describe("POST /api/feedback", () => {
  it("201 {id,status:new} 로 저장하고 시각은 24자 ISO, family_at=created_at=updated_at", async () => {
    const res = await send();
    expect(res.status).toBe(201);
    const { id, status } = await res.json<{ id: number; status: string }>();
    expect(status).toBe("new");
    const r = row(id);
    expect(r?.body).toBe("버튼이 잘 안 눌려요");
    expect(r?.created_at).toBe(new Date(h.clock.t).toISOString());
    expect(String(r?.created_at)).toHaveLength(24);
    expect(r?.family_at).toBe(r?.created_at);
    expect(r?.updated_at).toBe(r?.created_at);
    expect(r?.reopen_count).toBe(0);
  });

  it("route 는 첫 ? · # 부터 잘라 저장하고, 자른 뒤 형식이 틀리면 422", async () => {
    expect(row(await create({ route: "/logs/abc?x=1#top" }))?.route).toBe("/logs/abc");
    expect(row(await create({ route: "/a#frag?x" }))?.route).toBe("/a");
    for (const route of ["logs", "", "/a b", "/<x>", "/" + "a".repeat(200), "?x=1", "/한글"]) {
      expect((await send({ route })).status, route).toBe(422);
    }
    expect((await send({ route: "/" + "a".repeat(199) })).status).toBe(201);
  });

  it("body 앞뒤 공백을 빼고, 1~280자, 제어 문자·보이지 않는 방향·폭 문자는 422, ZWJ 는 허용", async () => {
    expect(row(await create({ body: "  안녕  " }))?.body).toBe("안녕");
    expect((await send({ body: "   " })).status).toBe(422);
    expect((await send({ body: "가".repeat(281) })).status).toBe(422);
    expect((await send({ body: "가".repeat(280) })).status).toBe(201);
    for (const ch of [
      "\n",
      "\t",
      "\u0000",
      "\u061C",
      "\u200B",
      "\u200E",
      "\u200F",
      "\u202A",
      "\u202E",
      "\u2066",
      "\u2069",
    ]) {
      expect((await send({ body: `가${ch}나` })).status, JSON.stringify(ch)).toBe(422);
    }
    expect((await send({ body: "가\u200D나\u200C다" })).status).toBe(201);
  });

  it("by 가 목록 밖·여분 키·형식 오류는 422", async () => {
    expect((await send({ by: "삼촌" })).status).toBe(422);
    expect((await send({ extra: 1 })).status).toBe(422);
    expect((await send({ kind: "other" })).status).toBe(422);
    expect((await send({ appVersion: "1 0" })).status).toBe(422);
    expect((await send({ build: "ABCDEF1" })).status).toBe(422);
    expect((await send({ build: "dev" })).status).toBe(422);
    expect((await send({ build: "" })).status).toBe(201);
    expect((await send({ build: "abcdef1" })).status).toBe(201);
    expect((await send({ viewportW: 0 })).status).toBe(422);
    expect((await send({ viewportW: 10001 })).status).toBe(422);
    expect((await send({ viewportW: 3.5 })).status).toBe(422);
    expect((await send({ deviceId: "" })).status).toBe(422);
    expect((await send({ deviceId: "x".repeat(65) })).status).toBe(422);
  });

  it("422 응답에 보낸 글·기록자가 없다", async () => {
    const res = await send({ by: "삼촌", body: "비밀 합성 문장" });
    const text = await res.text();
    expect(text).not.toContain("비밀 합성 문장");
    expect(text).not.toContain("삼촌");
  });

  it("JSON 이 아니면 400", async () => {
    const res = await h.handle(
      new Request("https://app.example.test/api/feedback", {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: "https://app.example.test",
          "Content-Type": "application/json",
        },
        body: "{",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("같은 기기 24시간 20건이 넘으면 429, 24시간이 지나면 다시 된다", async () => {
    for (let i = 0; i < FEEDBACK_DEVICE_LIMIT_24H; i++) await create();
    expect((await send()).status).toBe(429);
    expect((await (await send()).json<{ error: string }>()).error).toBe("too_many");
    expect((await send({ deviceId: "dev-2" })).status).toBe(201);
    h.clock.t += 24 * 60 * 60_000 + 1000;
    expect((await send()).status).toBe(201);
  });

  it("전체 24시간 60건이 넘으면 다른 기기도 429", async () => {
    for (let i = 0; i < FEEDBACK_TOTAL_LIMIT_24H; i++) {
      await create({ deviceId: `dev-${String(i % 5)}-${String(Math.floor(i / 5))}` });
    }
    expect((await send({ deviceId: "fresh" })).status).toBe(429);
  });

  it("422 가 429 보다 먼저다", async () => {
    for (let i = 0; i < FEEDBACK_DEVICE_LIMIT_24H; i++) await create();
    expect((await send({ by: "삼촌" })).status).toBe(422);
  });
});

describe("GET /api/feedback", () => {
  it("그 기록자가 보낸 의견만 최신순, 기기·route 같은 칸은 없다", async () => {
    const a = await create({ body: "첫째" });
    const b = await create({ body: "둘째" });
    await create({ body: "아빠 것", by: "아빠" });
    const res = await app("GET", `/api/feedback?by=${encodeURIComponent("엄마")}`);
    expect(res.status).toBe(200);
    const { items } = await res.json<{ items: Record<string, unknown>[] }>();
    expect(items.map((i) => i.id)).toEqual([b, a]);
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(
      [
        "anchorId",
        "body",
        "confirm",
        "createdAt",
        "id",
        "kind",
        "reopenCount",
        "status",
        "updatedAt",
        "wontReason",
      ].sort(),
    );
  });

  it("by 가 없거나 목록 밖이면 422", async () => {
    expect((await app("GET", "/api/feedback")).status).toBe(422);
    expect((await app("GET", `/api/feedback?by=${encodeURIComponent("삼촌")}`)).status).toBe(422);
  });

  it("50건까지만", async () => {
    for (let i = 0; i < 55; i++) {
      sql(
        `INSERT INTO app_feedback (by, device_id, kind, body, route, app_version, build, viewport_w, created_at, updated_at, family_at)
         VALUES ('엄마','d','wish','합성','/','0','',360,'2030-01-01T00:00:00.000Z','2030-01-01T00:00:00.000Z','2030-01-01T00:00:00.000Z')`,
      );
    }
    const { items } = await (
      await app("GET", `/api/feedback?by=${encodeURIComponent("엄마")}`)
    ).json<{
      items: unknown[];
    }>();
    expect(items).toHaveLength(50);
  });
});

describe("GET /api/feedback/notice", () => {
  const notice = async (q: string) =>
    await (
      await app("GET", `/api/feedback/notice?${q}`)
    ).json<{ item: { id: number; body: string } | null }>();

  it("done·안내 전·내 기기 또는 내 이름인 것 중 updated_at 이 가장 이른 1건", async () => {
    const a = await create({ deviceId: "dev-1" });
    const b = await create({ deviceId: "dev-9", by: "아빠" });
    expect((await notice("device=dev-1")).item).toBeNull();
    setDone(a);
    sql(
      "UPDATE app_feedback SET status='done', updated_at=? WHERE id=?",
      "2030-01-01T00:00:30.000Z",
      b,
    );
    expect((await notice("device=dev-1")).item?.id).toBe(a);
    expect((await notice(`device=dev-1&by=${encodeURIComponent("아빠")}`)).item?.id).toBe(b);
    expect((await notice("device=other")).item).toBeNull();
    expect((await notice(`device=other&by=${encodeURIComponent("아빠")}`)).item?.id).toBe(b);
  });

  it("device 형식 오류·by 목록 밖은 422", async () => {
    expect((await app("GET", "/api/feedback/notice")).status).toBe(422);
    expect((await app("GET", `/api/feedback/notice?device=${"x".repeat(65)}`)).status).toBe(422);
    expect(
      (await app("GET", `/api/feedback/notice?device=a&by=${encodeURIComponent("삼촌")}`)).status,
    ).toBe(422);
  });
});

describe("POST /api/feedback/:id/seen · confirm", () => {
  it("seen: done 이면 채우고 204, 이미 있으면 그대로 204, done 아니면 409, 없으면 404", async () => {
    const id = await create();
    const miss = await app("POST", `/api/feedback/${String(id)}/seen`, {});
    expect(miss.status).toBe(409);
    expect((await miss.json<{ error: string }>()).error).toBe("not_done");
    setDone(id);
    expect((await app("POST", `/api/feedback/${String(id)}/seen`, {})).status).toBe(204);
    const first = row(id)?.done_seen_at;
    expect(first).toBe(new Date(h.clock.t).toISOString());
    h.clock.t += 5000;
    expect((await app("POST", `/api/feedback/${String(id)}/seen`, {})).status).toBe(204);
    expect(row(id)?.done_seen_at).toBe(first);
    expect((await app("POST", "/api/feedback/9999/seen", {})).status).toBe(404);
    expect((await app("POST", "/api/feedback/abc/seen", {})).status).toBe(404);
  });

  it("confirm ok: confirm=ok, done_seen_at 채움, updated_at=지금, family_at 그대로", async () => {
    const id = await create();
    setDone(id);
    const fam = row(id)?.family_at;
    h.clock.t += 7000;
    const res = await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "ok" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "done", reopenCount: 0 });
    const r = row(id);
    expect(r?.confirm).toBe("ok");
    expect(r?.done_seen_at).toBe(new Date(h.clock.t).toISOString());
    expect(r?.updated_at).toBe(new Date(h.clock.t).toISOString());
    expect(r?.family_at).toBe(fam);
  });

  it("confirm still: new 로 되돌리고 reopen+1, 안내·확인 비움, updated_at·family_at=지금", async () => {
    const id = await create();
    setDone(id);
    sql(
      "UPDATE app_feedback SET done_seen_at='2030-01-01T00:02:00.000Z', card='T-X1' WHERE id=?",
      id,
    );
    h.clock.t += 9000;
    const res = await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "still" });
    expect(await res.json()).toEqual({ status: "new", reopenCount: 1 });
    const r = row(id);
    const now = new Date(h.clock.t).toISOString();
    expect([r?.status, r?.done_seen_at, r?.confirm, r?.updated_at, r?.family_at]).toEqual([
      "new",
      null,
      null,
      now,
      now,
    ]);
  });

  it("confirm: done 이 아니면 409, 두 번째 still 도 409, 없으면 404, 잘못된 값 422", async () => {
    const id = await create();
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "ok" })).status,
    ).toBe(409);
    setDone(id);
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "still" })).status,
    ).toBe(200);
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "still" })).status,
    ).toBe(409);
    expect((await app("POST", "/api/feedback/9999/confirm", { confirm: "ok" })).status).toBe(404);
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "maybe" })).status,
    ).toBe(422);
    expect(
      (await app("POST", `/api/feedback/${String(id)}/confirm`, { confirm: "ok", x: 1 })).status,
    ).toBe(422);
  });
});

describe("GET /api/overview feedback", () => {
  it("status='new' 수와 그중 broken 수만(글 없음)", async () => {
    await create({ kind: "broken", body: "합성-글-OV" });
    await create({ kind: "wish" });
    const done = await create({ kind: "broken" });
    setDone(done);
    const res = await app("GET", "/api/overview");
    const o = await res.json<{ feedback: { new: number; broken: number } }>();
    expect(o.feedback).toEqual({ new: 2, broken: 1 });
    expect(JSON.stringify(o)).not.toContain("합성-글-OV");
  });

  it("의견이 없으면 0·0", async () => {
    const o = await (await app("GET", "/api/overview")).json<{ feedback: unknown }>();
    expect(o.feedback).toEqual({ new: 0, broken: 0 });
  });
});

describe("로그에 의견 글이 없다", () => {
  it("처리 안 된 예외가 나도 console 에 body·by 가 남지 않는다", async () => {
    const infos = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warns = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    h.fake.failWith(new Error("boom 합성-글-ZZZ"));
    const res = await send({ body: "합성-글-ZZZ" });
    h.fake.failWith(null);
    expect(res.status).toBe(500);
    const logged = JSON.stringify([...errors.mock.calls, ...infos.mock.calls, ...warns.mock.calls]);
    expect(logged).not.toContain("합성-글-ZZZ");
    expect(logged).not.toContain("엄마");
    expect(logged).toContain("/api/feedback");
  });
});

describe("Bearer 로는 세션 API 에 못 들어간다", () => {
  it("워커 토큰만 주면 401", async () => {
    const res = await workerCall(h, "GET", "/api/feedback?by=" + encodeURIComponent("엄마"));
    expect(res.status).toBe(401);
  });
});

// ───────────── T-FB2: 짚은 곳·화면 상태(context) ─────────────
describe("POST /api/feedback context (T-FB2)", () => {
  const ctxRow = (id: number) =>
    h.fake.sqlite.prepare("SELECT * FROM app_feedback_context WHERE feedback_id = ?").get(id) as
      Record<string, string | number | null> | undefined;
  const count = (table: string) =>
    (h.fake.sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
  const ctx = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    anchorId: "home",
    trail: ["shell"],
    itemIndex: 2,
    theme: "crayon",
    scheme: "dark",
    contrast: true,
    largeText: false,
    viewportH: 640,
    ...over,
  });
  const sendCtx = (over: Record<string, unknown> = {}) => send({ context: ctx(over) });

  it("(가) 형식 밖 아이디·5개 이상 trail·열거값 밖 theme·범위 밖 숫자·여분 키는 422 이고 아무것도 저장하지 않는다", async () => {
    const tooLong = `a${".b".repeat(2)}`.padEnd(125, "x");
    const bad: Record<string, unknown>[] = [
      { anchorId: "Home" },
      { anchorId: "1home" },
      { anchorId: "home " },
      { anchorId: "" },
      { anchorId: "a".repeat(25) },
      { anchorId: "home.a.b.c.d.e" },
      { anchorId: "home..x" },
      { anchorId: "home.x".padEnd(125, "x") },
      { anchorId: tooLong },
      { anchorId: 5 },
      { anchorId: null },
      { trail: ["shell", "shell", "shell", "shell", "shell"] },
      { trail: ["Shell"] },
      { trail: "shell" },
      { trail: null },
      { itemIndex: 1000 },
      { itemIndex: -1 },
      { itemIndex: 1.5 },
      { itemIndex: "1" },
      { theme: "neon" },
      { theme: "" },
      { scheme: "sepia" },
      { contrast: "yes" },
      { contrast: 1 },
      { largeText: null },
      { viewportH: 0 },
      { viewportH: 10001 },
      { viewportH: 700.5 },
      { extra: 1 },
    ];
    for (const o of bad) {
      expect((await sendCtx(o)).status, JSON.stringify(o)).toBe(422);
    }
    for (const key of ["trail", "theme", "scheme", "contrast", "largeText", "viewportH"]) {
      const c = Object.fromEntries(Object.entries(ctx()).filter(([k]) => k !== key));
      expect((await send({ context: c })).status, key).toBe(422);
    }
    expect((await send({ context: null })).status).toBe(422);
    expect((await send({ context: "home" })).status).toBe(422);
    expect(count("app_feedback")).toBe(0);
    expect(count("app_feedback_context")).toBe(0);
  });

  it("422 응답에 context 값이 없다", async () => {
    const text = await (await sendCtx({ anchorId: "Home-합성-아이디", theme: "neon" })).text();
    expect(text).not.toContain("합성-아이디");
    expect(text).not.toContain("neon");
  });

  it("범위 안 값은 그대로 저장하고 응답 id 는 의견 행 id 와 같다 (사)", async () => {
    const res = await sendCtx({
      anchorId: "settings",
      trail: ["shell", "home", "notes", "note"],
      itemIndex: 999,
      theme: "forest",
      scheme: "light",
      contrast: false,
      largeText: true,
      viewportH: 10_000,
    });
    expect(res.status).toBe(201);
    const { id } = await res.json<{ id: number }>();
    expect(row(id)?.body).toBe("버튼이 잘 안 눌려요");
    expect(ctxRow(id)).toEqual({
      feedback_id: id,
      anchor_id: "settings",
      trail: '["shell","home","notes","note"]',
      item_index: 999,
      theme: "forest",
      scheme: "light",
      contrast: 0,
      large_text: 1,
      viewport_h: 10_000,
      dropped: 0,
    });
    const low = await create({
      context: ctx({ anchorId: "home", trail: [], itemIndex: 0, viewportH: 1 }),
    });
    expect(ctxRow(low)).toMatchObject({ item_index: 0, viewport_h: 1, trail: "[]", contrast: 1 });
  });

  it("각 의견이 자기 화면 상태 행을 갖는다(id 가 섞이지 않는다)", async () => {
    const a = await create({ context: ctx({ anchorId: "home" }) });
    const plain = await create();
    const b = await create({ context: ctx({ anchorId: "logs" }) });
    expect(ctxRow(a)?.anchor_id).toBe("home");
    expect(ctxRow(plain)).toBeUndefined();
    expect(ctxRow(b)?.anchor_id).toBe("logs");
    expect(count("app_feedback_context")).toBe(2);
  });

  it("(나) 형식은 맞지만 등록표에 없는 아이디는 버리고 의견은 저장한다", async () => {
    const id = await create({
      context: ctx({
        anchorId: "nope.button.x",
        trail: ["shell", "ghost", "home", "nobody.here"],
        itemIndex: 1,
      }),
    });
    expect(row(id)?.body).toBe("버튼이 잘 안 눌려요");
    const c = ctxRow(id);
    expect(c?.anchor_id).toBeNull();
    expect(c?.trail).toBe('["shell","home"]');
    expect(c?.dropped).toBe(3);
    expect(JSON.stringify(c)).not.toContain("nope");
    expect(JSON.stringify(c)).not.toContain("ghost");
    // 모르는 짚은 아이디 하나만
    const one = await create({ context: ctx({ anchorId: "unknown-screen", trail: [] }) });
    expect(ctxRow(one)).toMatchObject({ anchor_id: null, dropped: 1 });
  });

  it("(나) retired 아이디는 아는 것으로 저장한다", async () => {
    const registry = FEEDBACK_ANCHORS as unknown as Record<string, FeedbackAnchor>;
    registry["retired-screen"] = { label: "옛 화면", src: "src/old.tsx", retired: true };
    try {
      const id = await create({
        context: ctx({ anchorId: "retired-screen", trail: ["retired-screen", "shell"] }),
      });
      expect(ctxRow(id)).toMatchObject({
        anchor_id: "retired-screen",
        trail: '["retired-screen","shell"]',
        dropped: 0,
      });
    } finally {
      Reflect.deleteProperty(registry, "retired-screen");
    }
  });

  it("상속 키 이름(constructor)은 등록표에 없는 것이다", async () => {
    const id = await create({ context: ctx({ anchorId: "constructor", trail: ["constructor"] }) });
    expect(ctxRow(id)).toMatchObject({ anchor_id: null, trail: "[]", dropped: 2 });
  });

  it("화면 전체(anchorId 없음)·itemIndex 없음은 NULL 로 저장하고 행은 남는다", async () => {
    const id = await create({
      context: ctx({ anchorId: undefined, itemIndex: undefined, trail: [] }),
    });
    expect(ctxRow(id)).toMatchObject({
      anchor_id: null,
      item_index: null,
      dropped: 0,
      trail: "[]",
    });
  });

  it("(바) context 없는 옛 요청은 그대로 저장되고 화면 상태 행이 없다", async () => {
    const id = await create();
    expect(row(id)).toBeDefined();
    expect(ctxRow(id)).toBeUndefined();
    expect(count("app_feedback_context")).toBe(0);
  });

  it("(마) 화면 상태 행 저장이 실패하면 의견 행도 없다(batch 되돌림)", async () => {
    sql(
      "CREATE TRIGGER fail_ctx BEFORE INSERT ON app_feedback_context BEGIN SELECT RAISE(ABORT, 'boom 합성-컨텍스트'); END",
    );
    const res = await send({ body: "합성-글-CTX", context: ctx() });
    expect(res.status).toBe(500);
    expect(count("app_feedback")).toBe(0);
    expect(count("app_feedback_context")).toBe(0);
    expect(JSON.stringify(errors.mock.calls)).not.toContain("합성-글-CTX");
    // 트리거를 치우면 같은 요청이 다시 된다(앞 실패가 상태를 남기지 않았다)
    sql("DROP TRIGGER fail_ctx");
    const ok = await send({ context: ctx() });
    expect(ok.status).toBe(201);
    expect(count("app_feedback")).toBe(1);
    expect(count("app_feedback_context")).toBe(1);
  });

  it("(라) 처리 안 된 예외가 나도 console 에 body·context 값이 남지 않는다", async () => {
    sql(
      "CREATE TRIGGER fail_ctx BEFORE INSERT ON app_feedback_context BEGIN SELECT RAISE(ABORT, 'x'); END",
    );
    const infos = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warns = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await send({
      body: "합성-글-LOG",
      context: ctx({ anchorId: "ask-detail", trail: ["shell"], viewportH: 777 }),
    });
    expect(res.status).toBe(500);
    const logged = JSON.stringify([...errors.mock.calls, ...infos.mock.calls, ...warns.mock.calls]);
    for (const word of ["합성-글-LOG", "ask-detail", "viewportH", "777", "crayon", "context"]) {
      expect(logged, word).not.toContain(word);
    }
    expect(logged).toContain("/api/feedback");
  });

  it("422 가 429 보다 먼저, context 있는 의견도 한도에 센다", async () => {
    for (let i = 0; i < FEEDBACK_DEVICE_LIMIT_24H; i++) await create({ context: ctx() });
    expect((await sendCtx({ theme: "neon" })).status).toBe(422);
    expect((await sendCtx()).status).toBe(429);
    expect(count("app_feedback_context")).toBe(FEEDBACK_DEVICE_LIMIT_24H);
  });

  it("GET ?by= 항목에 anchorId: 짚은 곳이면 그 아이디, 화면 전체·버린 아이디·행 없음이면 null", async () => {
    await create({ body: "일", context: ctx({ anchorId: "home" }) });
    await create({ body: "이", context: ctx({ anchorId: undefined }) });
    await create({ body: "삼", context: ctx({ anchorId: "nothing.here" }) });
    await create({ body: "사" });
    const { items } = await (
      await app("GET", `/api/feedback?by=${encodeURIComponent("엄마")}`)
    ).json<{ items: { body: string; anchorId: string | null }[] }>();
    expect(items.map((i) => [i.body, i.anchorId])).toEqual([
      ["사", null],
      ["삼", null],
      ["이", null],
      ["일", "home"],
    ]);
  });
});
