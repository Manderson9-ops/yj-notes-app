// 앱 안 자료 찾기 세션 API 시험(docs/05 「앱 안 자료 찾기」, docs/04 §3-4): 관리자 판단·요청 상한·결정 전이·이력·가족 응답·주소 모양. 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskReaskSchema, splitReaskReason } from "../../shared/ask-schema";
import {
  DOMAIN_LABELS,
  GAP_KINDS,
  NEED_LABELS,
  REASK_NEW_MATERIAL,
  RESEARCH_ADMIN_LIMIT_24H,
  RESEARCH_COPY,
  RESEARCH_DEVICE_LIMIT_24H,
  RESEARCH_TOTAL_LIMIT_24H,
  TOPIC_DOMAINS,
} from "../../shared/research-schema";
import { base64UrlToBytes } from "../auth/encoding";
import { sha256Hex } from "../auth/worker";
import { REQUEST_COPY } from "../research/labels";
import { rows, sessionCall, workerAnswerBody, workerCall } from "../test-utils/ask";
import { ORIGIN, TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";

let h: Harness;
let cookie: string;
let cookie2: string;
beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  cookie = cookieFrom(await h.login(TEST_PIN));
  cookie2 = cookieFrom(await h.login(TEST_PIN, "203.0.113.8"));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const GOOD_URL = "https://www.cdc.gov/parents/sample-guide.html";
const DAY = 24 * 60 * 60_000;

const call = (method: string, path: string, json?: unknown, c = cookie) =>
  sessionCall(h, c, method, path, json);
const sql = (s: string, ...args: (string | number | null)[]) =>
  h.fake.sqlite.prepare(s).run(...args);
const setSetting = (key: string, value: string) =>
  sql(
    "INSERT INTO app_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );

interface Me {
  deviceTag: string | null;
  admin: boolean;
  enabled: boolean;
  domains: [string, string][];
}
const me = async (c = cookie): Promise<Me> =>
  (await call("GET", "/api/research/me", undefined, c)).json<Me>();

async function turnOn(admin = false, c = cookie): Promise<string> {
  setSetting("research_ui", "1");
  const tag = (await me(c)).deviceTag;
  if (tag === null) throw new Error("no tag");
  if (admin) setSetting("admin_device_tags", tag);
  return tag;
}

/** 질문 하나를 끝까지(접수 → 워커가 집음 → 카드 게시) 만든다. */
async function doneQuestion(limits?: string): Promise<number> {
  h.clock.t += 1000;
  const res = await call("POST", "/api/ask", { body: "합성 질문", askedBy: "엄마" });
  const id = (await res.json<{ id: number }>()).id;
  expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
  const body = workerAnswerBody(5, limits === undefined ? {} : { limits });
  expect((await workerCall(h, "POST", `/api/worker/ask/${String(id)}/answer`, body)).status).toBe(
    200,
  );
  return id;
}

const request = (qid: number, c = cookie, json: unknown = {}) =>
  call("POST", `/api/ask/${String(qid)}/research`, json, c);
const finishRequests = () => sql("UPDATE ask_research SET status = 'done', code = 'found'");

let seq = 0;
/** 요청 한 건과 자료 한 건을 직접 넣는다(워커가 올린 뒤의 상태). */
function insertFound(
  researchId: number,
  over: Partial<{
    status: string;
    domain: string;
    gap: string;
    quotes: string[];
    summary: string | null;
    moved: string | null;
    title: string;
    fetched: string;
  }> = {},
): number {
  seq += 1;
  const r = sql(
    `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, created_at, moved_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    researchId,
    `https://www.cdc.gov/doc-${String(seq)}`,
    over.title ?? `합성 안내문 제목 ${String(seq)}`,
    "합성 기관",
    over.domain ?? "feeding",
    over.gap ?? GAP_KINDS[1],
    JSON.stringify(over.quotes ?? ["합성 인용 문장이에요."]),
    over.summary === undefined ? "합성 요약이에요" : over.summary,
    over.status ?? "unconfirmed",
    over.fetched ?? "2030-01-01T00:00:00.000Z",
    "2030-01-01T00:00:00.000Z",
    over.moved ?? null,
  );
  return Number(r.lastInsertRowid);
}
function insertResearchRow(qid: number | null, status = "done"): number {
  const r = sql(
    `INSERT INTO ask_research (question_id, source, device_tag, status, created_at, updated_at)
     VALUES (?, ?, 'aaaaaaaaaaaa', ?, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
    qid,
    qid === null ? "admin" : "family",
    status,
  );
  return Number(r.lastInsertRowid);
}

describe("GET /api/research/me — 관리자 판단은 서명된 쿠키에서 서버가 만든 값으로만", () => {
  it("세션이 없으면 401", async () => {
    const res = await h.handle(new Request(`${ORIGIN}/api/research/me`));
    expect(res.status).toBe(401);
  });

  it("표시값 = SHA-256('yj-device|'+dev) 앞 12자, 기본은 꺼짐·관리자 아님(켜져 있지 않아도 응답)", async () => {
    const bytes = base64UrlToBytes(cookie.slice("yjs=".length).split(".")[0] ?? "");
    const payload = JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as {
      dev: string;
    };
    const expected = (await sha256Hex(`yj-device|${payload.dev}`)).slice(0, 12);
    const got = await me();
    expect(got).toEqual({ deviceTag: expected, admin: false, enabled: false, domains: [] });
    expect(got.deviceTag).toMatch(/^[0-9a-f]{12}$/);
    expect((await me(cookie2)).deviceTag).not.toBe(got.deviceTag);
  });

  it("admin_device_tags 에 든 기기만 관리자, enabled 는 research_ui=1 일 때만", async () => {
    const tag = await turnOn(true);
    const allDomains = TOPIC_DOMAINS.map((d) => [d, DOMAIN_LABELS[d]]);
    expect(await me()).toEqual({ deviceTag: tag, admin: true, enabled: true, domains: allDomains });
    expect((await me(cookie2)).admin).toBe(false);
    expect((await me(cookie2)).domains).toEqual([]);
    setSetting("research_ui", "0");
    const off = await me();
    expect(off.enabled).toBe(false);
    expect(off.domains).toEqual([]);
  });

  it("값 전체가 형식에 맞아야 한다: 하나라도 틀리거나 6개이거나 대문자면 관리자 기기 없음(부분 수락 없음)", async () => {
    const tag = await turnOn();
    for (const bad of [
      `${tag},zzzzzzzzzzzz`,
      `${tag},${tag},${tag},${tag},${tag},${tag}`,
      tag.toUpperCase(),
      ` ${tag}`,
      `${tag},`,
      "",
    ]) {
      setSetting("admin_device_tags", bad);
      expect((await me()).admin, bad).toBe(false);
    }
    setSetting("admin_device_tags", `bbbbbbbbbbbb,${tag}`);
    expect((await me()).admin).toBe(true);
  });

  it("화면이 보낸 기기 값(쿼리·헤더)은 판단에 쓰지 않는다", async () => {
    const adminTag = await turnOn(true);
    const res = await h.handle(
      new Request(`${ORIGIN}/api/research/me?deviceTag=${adminTag}&deviceId=${adminTag}`, {
        headers: { Cookie: cookie2, "X-Device-Tag": adminTag, "X-Device-Id": adminTag },
      }),
    );
    const got = await res.json<Me>();
    expect(got.admin).toBe(false);
    expect(got.deviceTag).not.toBe(adminTag);
  });
});

describe("POST /api/ask/:id/research — 순서·상한·원자성", () => {
  it("세션이 없으면 401", async () => {
    const res = await h.handle(
      new Request(`${ORIGIN}/api/ask/1/research`, {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json" },
        body: "{}",
      }),
    );
    expect(res.status).toBe(401);
  });

  it("기기 표시값을 만들 수 없으면 401 이 아니라 403 device_unknown(로그아웃으로 오해되지 않게). 본문 422 가 먼저", async () => {
    const send = (json: unknown) =>
      h.app.fetch(
        new Request(`${ORIGIN}/api/ask/1/research`, {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify(json),
        }),
        h.env,
      );
    expect((await send({ note: "자유 글" })).status).toBe(422);
    const res = await send({});
    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe("device_unknown");
  });

  it("404(없는·형식 오류 번호) → 422(여분 키) → 409 research_off(꺼짐)", async () => {
    const qid = await doneQuestion();
    expect((await request(9999)).status).toBe(404);
    expect((await call("POST", "/api/ask/abc/research", {})).status).toBe(404);
    // 꺼짐이어도 없는 질문은 404 가 먼저다
    expect((await request(qid, cookie, { note: "자유 글" })).status).toBe(422);
    const off = await request(qid);
    expect(off.status).toBe(409);
    expect((await off.json<{ error: string }>()).error).toBe("research_off");
    expect(rows(h, "SELECT * FROM ask_research")).toHaveLength(0);
  });

  it("201 {id,status:'waiting'}: 본문 없이도 되고, 기기 표시값은 쿠키에서 서버가 만든 값이며 이력 한 줄이 남는다", async () => {
    const tag = await turnOn();
    const qid = await doneQuestion();
    const res = await h.handle(
      new Request(`${ORIGIN}/api/ask/${String(qid)}/research?deviceTag=aaaaaaaaaaaa`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: ORIGIN, "X-Device-Tag": "aaaaaaaaaaaa" },
      }),
    );
    expect(res.status).toBe(201);
    const { id, status } = await res.json<{ id: number; status: string }>();
    expect(status).toBe("waiting");
    const [row] = rows<{ source: string; device_tag: string; question_id: number; status: string }>(
      h,
      `SELECT * FROM ask_research WHERE id = ${String(id)}`,
    );
    expect(row).toMatchObject({
      source: "family",
      device_tag: tag,
      question_id: qid,
      status: "waiting",
    });
    expect(rows(h, "SELECT action, target_id, device_tag, detail FROM research_audit")).toEqual([
      { action: "request", target_id: id, device_tag: tag, detail: null },
    ]);
  });

  it("422 redflag_level(위급 잠금) → 409 question_busy(done 아님) → 409 research_busy", async () => {
    await turnOn();
    const locked = await doneQuestion();
    const ok = await doneQuestion();
    sql("UPDATE ask_question SET red_lock = 1 WHERE id = ?", locked);
    const lockedRes = await request(locked);
    expect(lockedRes.status).toBe(422);
    expect((await lockedRes.json<{ code: string }>()).code).toBe("redflag_level");

    const pending = (
      await (
        await call("POST", "/api/ask", { body: "합성 질문 둘", askedBy: "아빠" })
      ).json<{
        id: number;
      }>()
    ).id;
    const busy = await request(pending);
    expect(busy.status).toBe(409);
    expect((await busy.json<{ error: string }>()).error).toBe("question_busy");

    expect((await request(ok)).status).toBe(201);
    const again = await request(ok);
    expect(again.status).toBe(409);
    expect((await again.json<{ error: string }>()).error).toBe("research_busy");
    finishRequests();
    expect((await request(ok)).status).toBe(201);
  });

  it("삭제된 질문은 404", async () => {
    await turnOn();
    const qid = await doneQuestion();
    expect((await call("DELETE", `/api/ask/${String(qid)}`)).status).toBe(204);
    expect((await request(qid)).status).toBe(404);
  });

  it("상한: 같은 기기 24시간 3건, 전체 5건(source='family'), 24시간이 지나면 풀린다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    for (let i = 0; i < RESEARCH_DEVICE_LIMIT_24H; i++) {
      expect((await request(qid)).status, `기기A ${String(i)}`).toBe(201);
      finishRequests();
    }
    const limited = await request(qid);
    expect(limited.status).toBe(429);
    expect((await limited.json<{ error: string }>()).error).toBe("research_limit");

    // 다른 기기는 전체 5건까지(위에서 3건 썼으니 2건 더)
    const rest = RESEARCH_TOTAL_LIMIT_24H - RESEARCH_DEVICE_LIMIT_24H;
    for (let i = 0; i < rest; i++) {
      expect((await request(qid, cookie2)).status, `기기B ${String(i)}`).toBe(201);
      finishRequests();
    }
    expect((await request(qid, cookie2)).status).toBe(429);
    expect(rows(h, "SELECT id FROM ask_research")).toHaveLength(RESEARCH_TOTAL_LIMIT_24H);

    // 관리자가 주소로 넣은 건(source='admin')은 가족 상한에 세지 않는다
    sql(
      `INSERT INTO ask_research (question_id, source, device_tag, status, created_at, updated_at)
       VALUES (NULL, 'admin', 'cccccccccccc', 'done', ?, ?)`,
      new Date(h.clock.t).toISOString(),
      new Date(h.clock.t).toISOString(),
    );
    h.clock.t += DAY + 1;
    expect((await request(qid)).status).toBe(201);
  });

  it("동시에 두 번 눌러도 한 건만 생기고 나머지는 409 research_busy", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const [a, b] = await Promise.all([request(qid), request(qid, cookie2)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(rows(h, "SELECT id FROM ask_research")).toHaveLength(1);
    expect(rows(h, "SELECT id FROM research_audit")).toHaveLength(1);
  });
});

describe("GET /api/ask/:id 의 research 필드", () => {
  const detail = async (qid: number) =>
    (await call("GET", `/api/ask/${String(qid)}`)).json<{ research: unknown }>();

  it("꺼짐이면 null", async () => {
    const qid = await doneQuestion();
    expect((await detail(qid)).research).toBeNull();
  });

  it("켜짐: request·needs·found·canReask, 인용·요약은 없다(B5)", async () => {
    await turnOn();
    const qid = await doneQuestion();
    expect((await detail(qid)).research).toEqual({
      request: null,
      needs: [],
      found: [],
      canReask: false,
    });
    const rid = (await (await request(qid)).json<{ id: number }>()).id;
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "feeding",
      GAP_KINDS[0],
      "secured",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );
    const fid = insertFound(rid, { quotes: ["비밀 인용 문장 ZQX"], summary: "비밀 요약 문장 ZQX" });
    const res = await call("GET", `/api/ask/${String(qid)}`);
    const text = await res.text();
    expect(text).not.toContain("ZQX");
    expect(text).not.toContain('"quotes"');
    expect(text).not.toContain('"summary":"비밀');
    const body = JSON.parse(text) as {
      research: {
        request: { id: number; status: string; code: null; createdAt: string; line: string };
        needs: unknown[];
        found: Record<string, unknown>[];
        canReask: boolean;
      };
    };
    expect(body.research.request).toMatchObject({
      id: rid,
      status: "waiting",
      code: null,
      line: REQUEST_COPY.waiting,
    });
    expect(body.research.needs).toEqual([
      {
        domain: "feeding",
        gapKind: GAP_KINDS[0],
        status: "secured",
        label: `확보할 자료: ${DOMAIN_LABELS.feeding} · ${GAP_KINDS[0]} — ${NEED_LABELS.secured}`,
      },
    ]);
    expect(body.research.found).toEqual([
      {
        id: fid,
        title: expect.stringContaining("합성 안내문") as string,
        org: "합성 기관",
        url: expect.stringContaining("https://www.cdc.gov/") as string,
        host: "www.cdc.gov",
        state: "unconfirmed",
        tag: RESEARCH_COPY.unconfirmed,
      },
    ]);
    expect(Object.keys(body.research.found[0] ?? {}).sort()).toEqual([
      "host",
      "id",
      "org",
      "state",
      "tag",
      "title",
      "url",
    ]);
    expect(body.research.canReask).toBe(true);
  });

  it("버린 자료는 빠지고, research_show_unconfirmed=0 이면 확인 전 자료도 가린다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const rid = insertResearchRow(qid);
    const un = insertFound(rid, { status: "unconfirmed" });
    const ok = insertFound(rid, { status: "confirmed" });
    insertFound(rid, { status: "discarded" });
    const ids = async () =>
      ((await detail(qid)).research as { found: { id: number }[] }).found
        .map((f) => f.id)
        .sort((a, b) => a - b);
    expect(await ids()).toEqual([un, ok]);
    setSetting("research_show_unconfirmed", "0");
    expect(await ids()).toEqual([ok]);
    setSetting("research_show_unconfirmed", "1");
    expect(await ids()).toEqual([un, ok]);
  });

  it("이 질문의 확보할 자료와 같은 (주제 영역, 빈칸 종류) 자료도 합쳐 fetched_at 최신순 10건", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const other = insertResearchRow(null);
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "sleep",
      GAP_KINDS[2],
      "searching",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );
    const match = insertFound(other, {
      domain: "sleep",
      gap: GAP_KINDS[2],
      fetched: "2030-01-03T00:00:00.000Z",
    });
    insertFound(other, { domain: "sleep", gap: GAP_KINDS[3] });
    insertFound(other, { domain: "feeding", gap: GAP_KINDS[2] });
    const ids = async () =>
      ((await detail(qid)).research as { found: { id: number }[] }).found.map((f) => f.id);
    expect(await ids()).toEqual([match]);
    for (let i = 0; i < 12; i++) {
      insertFound(other, {
        domain: "sleep",
        gap: GAP_KINDS[2],
        fetched: `2030-01-02T00:00:${String(10 + i)}.000Z`,
      });
    }
    const list = await ids();
    expect(list).toHaveLength(10);
    expect(list[0]).toBe(match);
  });

  it("주제 영역 other 인 확보할 자료는 넓혀 찾기에서 빠진다(자기 요청이 가져온 other 자료는 남는다)", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const elsewhere = insertResearchRow(null);
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "other",
      GAP_KINDS[2],
      "searching",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );
    insertFound(elsewhere, { domain: "other", gap: GAP_KINDS[2] });
    const ids = async () =>
      ((await detail(qid)).research as { found: { id: number }[] }).found.map((f) => f.id);
    expect(await ids()).toEqual([]);
    const mine = insertFound(insertResearchRow(qid), { domain: "other", gap: GAP_KINDS[2] });
    expect(await ids()).toEqual([mine]);
  });

  it("이 질문의 요청이 other 영역으로 끝나도 다른 질문의 other 자료를 끌어오지 않는다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const mine = insertResearchRow(qid);
    sql(
      "UPDATE ask_research SET code='found', domain='other', gap_kind=? WHERE id=?",
      GAP_KINDS[2],
      mine,
    );
    insertFound(insertResearchRow(null), { domain: "other", gap: GAP_KINDS[2] });
    expect(((await detail(qid)).research as { found: unknown[] }).found).toEqual([]);
  });

  it("이 질문의 요청이 empty·timeout 으로 끝나면 다른 질문의 자료를 끌어오지 않는다", async () => {
    await turnOn();
    for (const code of ["empty", "timeout"]) {
      const qid = await doneQuestion();
      const mine = insertResearchRow(qid);
      sql(
        "UPDATE ask_research SET code=?, domain='sleep', gap_kind=? WHERE id=?",
        code,
        GAP_KINDS[2],
        mine,
      );
      insertFound(insertResearchRow(null), { domain: "sleep", gap: GAP_KINDS[2] });
      expect(((await detail(qid)).research as { found: unknown[] }).found).toEqual([]);
    }
  });

  it("이 질문의 요청이 가져온 자료가 먼저, 남은 자리(10건까지)만 같은 (주제 영역, 빈칸 종류) 자료로 채운다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const elsewhere = insertResearchRow(null);
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "sleep",
      GAP_KINDS[2],
      "searching",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );
    const matched: number[] = [];
    for (let i = 0; i < 9; i++) {
      matched.push(
        insertFound(elsewhere, {
          domain: "sleep",
          gap: GAP_KINDS[2],
          fetched: `2030-01-05T00:00:${String(10 + i)}.000Z`,
        }),
      );
    }
    const mine = insertFound(insertResearchRow(qid), {
      domain: "feeding",
      gap: GAP_KINDS[0],
      fetched: "2030-01-01T00:00:00.000Z",
    });
    const mineMatch = insertFound(insertResearchRow(qid), {
      domain: "sleep",
      gap: GAP_KINDS[2],
      fetched: "2030-01-01T00:00:01.000Z",
    });
    const list = ((await detail(qid)).research as { found: { id: number }[] }).found.map(
      (f) => f.id,
    );
    expect(list).toHaveLength(10);
    expect(list.slice(0, 2)).toEqual([mineMatch, mine]);
    expect(list.slice(2)).toEqual([...matched].reverse().slice(0, 8));
  });

  it("canReask: 위급 잠금·활성 턴·카드 갱신 3번이면 false", async () => {
    await turnOn();
    const qid = await doneQuestion();
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "feeding",
      GAP_KINDS[0],
      "secured",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );
    const can = async () => ((await detail(qid)).research as { canReask: boolean }).canReask;
    expect(await can()).toBe(true);
    sql("UPDATE ask_question SET card_updates = 3 WHERE id = ?", qid);
    expect(await can()).toBe(false);
    sql("UPDATE ask_question SET card_updates = 0, red_lock = 1 WHERE id = ?", qid);
    expect(await can()).toBe(false);
    sql("UPDATE ask_question SET red_lock = 0 WHERE id = ?", qid);
    expect(await can()).toBe(true);
    await call("POST", `/api/ask/${String(qid)}/turn`, { body: "합성 후속", askedBy: "엄마" });
    expect(await can()).toBe(false);
  });

  it("canReask: 위급 표시(red_flag)와 done 이 아닌 질문이면 secured 가 있어도 false", async () => {
    await turnOn();
    const secured = (id: number) =>
      sql(
        "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
        id,
        "feeding",
        GAP_KINDS[0],
        "secured",
        "2030-01-01T00:00:00.000Z",
        "2030-01-01T00:00:00.000Z",
      );
    const can = async (id: number) =>
      ((await detail(id)).research as { canReask: boolean }).canReask;
    const flagged = await doneQuestion();
    secured(flagged);
    expect(await can(flagged)).toBe(true);
    sql("UPDATE ask_question SET red_flag = 1 WHERE id = ?", flagged);
    expect(await can(flagged)).toBe(false);

    const busy = await doneQuestion();
    secured(busy);
    expect(await can(busy)).toBe(true);
    sql("UPDATE ask_question SET status = 'answering' WHERE id = ?", busy);
    expect(await can(busy)).toBe(false);
  });
});

describe("research 필드의 정해진 문구", () => {
  const block = async (qid: number) =>
    (
      await (
        await call("GET", `/api/ask/${String(qid)}`)
      ).json<{
        research: {
          request: { line: string } | null;
          needs: { label: string }[];
          found: { tag: string }[];
        };
      }>()
    ).research;
  const setRequest = (id: number, status: string, code: string | null) =>
    sql("UPDATE ask_research SET status = ?, code = ? WHERE id = ?", status, code, id);

  it("상태 줄: waiting·working=찾아보는 중, done+found=찾았어요, done+recent=최근, none+paused=오늘은 더, 그 밖 none=이번엔", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const rid = (await (await request(qid)).json<{ id: number }>()).id;
    const cases: [string, string | null, string][] = [
      ["waiting", null, REQUEST_COPY.waiting],
      ["working", null, REQUEST_COPY.waiting],
      ["done", "found", REQUEST_COPY.found],
      ["done", "recent", REQUEST_COPY.recent],
      ["none", "paused", REQUEST_COPY.paused],
      ["none", "empty", REQUEST_COPY.none],
      ["none", "timeout", REQUEST_COPY.none],
      ["none", "error", REQUEST_COPY.none],
      ["none", "not_allowed", REQUEST_COPY.none],
      ["none", "gone", REQUEST_COPY.none],
    ];
    for (const [status, code, line] of cases) {
      setRequest(rid, status, code);
      expect((await block(qid)).request?.line, `${status}/${String(code)}`).toBe(line);
    }
  });

  it("확보할 자료 줄은 영역 한글 이름·빈칸 종류·상태 한글로 만든다(모든 상태)", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const statuses = ["searching", "secured", "notfound"] as const;
    statuses.forEach((st, i) =>
      sql(
        "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
        qid,
        "sleep",
        GAP_KINDS[i] ?? GAP_KINDS[0],
        st,
        `2030-01-01T00:00:0${String(i)}.000Z`,
        "2030-01-01T00:00:00.000Z",
      ),
    );
    expect((await block(qid)).needs.map((n) => n.label)).toEqual(
      statuses.map(
        (st, i) =>
          `확보할 자료: ${DOMAIN_LABELS.sleep} · ${GAP_KINDS[i] ?? ""} — ${NEED_LABELS[st]}`,
      ),
    );
  });

  it("자료 꼬리표: 확인하지 않음·확인함", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const rid = insertResearchRow(qid);
    insertFound(rid, { status: "unconfirmed", fetched: "2030-01-01T00:00:01.000Z" });
    insertFound(rid, { status: "confirmed", fetched: "2030-01-01T00:00:02.000Z" });
    expect((await block(qid)).found.map((f) => f.tag)).toEqual([
      RESEARCH_COPY.confirmed,
      RESEARCH_COPY.unconfirmed,
    ]);
  });

  it("이 질문의 요청이 finish 때 저장한 (영역, 빈칸 종류)로도 맞춘다: 단 other 영역은 넓혀 찾지 않는다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    const first = insertResearchRow(null);
    const earlier = insertFound(first, { domain: "other", gap: GAP_KINDS[2] });
    const ids = async () =>
      ((await block(qid)) as unknown as { found: { id: number }[] }).found.map((f) => f.id);
    expect(await ids()).toEqual([]);
    const mine = insertResearchRow(qid);
    sql(
      "UPDATE ask_research SET code = 'found', domain = 'other', gap_kind = ? WHERE id = ?",
      GAP_KINDS[2],
      mine,
    );
    expect(await ids()).toEqual([]);
    expect(earlier).toBeGreaterThan(0);
    sql("UPDATE ask_research SET domain = 'sleep', gap_kind = ? WHERE id = ?", GAP_KINDS[2], mine);
    const sleepFound = insertFound(first, { domain: "sleep", gap: GAP_KINDS[2] });
    expect(await ids()).toEqual([sleepFound]);
    insertFound(first, { domain: "sleep", gap: GAP_KINDS[3] });
    expect(await ids()).toEqual([sleepFound]);
  });
});

describe("POST /api/ask/:id/reask — 「새 자료로 다시 답 받기」", () => {
  const reask = (qid: number, json: unknown) => call("POST", `/api/ask/${String(qid)}/reask`, json);
  const secure = (qid: number) =>
    sql(
      "INSERT INTO ask_need (question_id, domain, gap_kind, status, first_at, changed_at) VALUES (?,?,?,?,?,?)",
      qid,
      "feeding",
      GAP_KINDS[0],
      "secured",
      "2030-01-01T00:00:00.000Z",
      "2030-01-01T00:00:00.000Z",
    );

  it("스키마: 새 값은 허용, 자유 글(text)과 함께면 422, 기존 선택지는 그대로", () => {
    expect(AskReaskSchema.safeParse({ by: "엄마", choice: REASK_NEW_MATERIAL }).success).toBe(true);
    expect(
      AskReaskSchema.safeParse({ by: "엄마", choice: REASK_NEW_MATERIAL, text: "가" }).success,
    ).toBe(false);
    expect(
      AskReaskSchema.safeParse({ by: "엄마", choice: "이미 해 봤어요", text: "가" }).success,
    ).toBe(true);
    expect(AskReaskSchema.safeParse({ by: "엄마", choice: "아무거나" }).success).toBe(false);
  });

  it("splitReaskReason 이 새 값을 알아본다", () => {
    expect(splitReaskReason(REASK_NEW_MATERIAL)).toEqual({ choice: REASK_NEW_MATERIAL, text: "" });
    expect(splitReaskReason(`${REASK_NEW_MATERIAL} · 가`).choice).toBeNull();
  });

  it("꺼짐이거나 secured 가 없으면 409 no_new_material, 있으면 200 이고 이유가 그 문구로 남는다", async () => {
    const qid = await doneQuestion();
    secure(qid);
    const off = await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL });
    expect(off.status).toBe(409);
    expect((await off.json<{ error: string }>()).error).toBe("no_new_material");

    await turnOn();
    sql("DELETE FROM ask_need");
    expect((await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL })).status).toBe(409);
    sql("INSERT INTO ask_need VALUES (?, 'feeding', ?, 'searching', 'x', 'x')", qid, GAP_KINDS[0]);
    expect((await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL })).status).toBe(409);
    sql("UPDATE ask_need SET status = 'secured'");

    expect((await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL, text: "가" })).status).toBe(
      422,
    );
    const ok = await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ status: "done", reaskCount: 1 });
    expect(
      rows(h, `SELECT reask_reason, reask_count FROM ask_question WHERE id = ${String(qid)}`),
    ).toEqual([{ reask_reason: REASK_NEW_MATERIAL, reask_count: 1 }]);
    expect(rows(h, "SELECT kind, reask_reason FROM ask_turn")).toEqual([
      { kind: "reask", reask_reason: REASK_NEW_MATERIAL },
    ]);
  });

  it("카드 갱신 3번 한도(429 card_limit)와 기존 선택지는 켜짐 여부와 무관하게 그대로", async () => {
    const qid = await doneQuestion();
    expect((await reask(qid, { by: "엄마", choice: "이미 해 봤어요" })).status).toBe(200);
    await turnOn();
    secure(qid);
    sql("UPDATE ask_turn SET card_status = 'done'");
    sql("UPDATE ask_question SET card_updates = 3 WHERE id = ?", qid);
    const full = await reask(qid, { by: "엄마", choice: REASK_NEW_MATERIAL });
    expect(full.status).toBe(429);
    expect((await full.json<{ error: string }>()).error).toBe("card_limit");
  });
});

describe("GET /api/research/found — 관리자 기기만", () => {
  it("꺼짐 404 → 관리자 아님 403 not_admin → 질의 422 순서", async () => {
    expect((await call("GET", "/api/research/found?status=unconfirmed")).status).toBe(404);
    await turnOn();
    const forbidden = await call("GET", "/api/research/found?status=bogus");
    expect(forbidden.status).toBe(403);
    expect((await forbidden.json<{ error: string }>()).error).toBe("not_admin");
    await turnOn(true);
    expect((await call("GET", "/api/research/found?status=bogus")).status).toBe(422);
    expect((await call("GET", "/api/research/found")).status).toBe(422);
  });

  it("관리자 기기는 인용·요약·호스트를 본다(최신 id 순, 상태별)", async () => {
    await turnOn(true);
    const rid = insertResearchRow(null);
    const a = insertFound(rid, { quotes: ["첫 인용", "둘째 인용"], summary: "합성 요약" });
    const b = insertFound(rid, { summary: null });
    insertFound(rid, { status: "confirmed" });
    const res = await call("GET", "/api/research/found?status=unconfirmed");
    expect(res.status).toBe(200);
    const { items } = await res.json<{ items: Record<string, unknown>[] }>();
    expect(items.map((i) => i.id)).toEqual([b, a]);
    expect(items[1]).toMatchObject({
      researchId: rid,
      host: "www.cdc.gov",
      quotes: ["첫 인용", "둘째 인용"],
      summary: "합성 요약",
      status: "unconfirmed",
      decidedAt: null,
      movedAt: null,
    });
    expect(items[0]?.summary).toBeNull();
    expect(items.map((i) => i.domainLabel)).toEqual([DOMAIN_LABELS.feeding, DOMAIN_LABELS.feeding]);
  });

  it("최근 50건까지", async () => {
    await turnOn(true);
    const rid = insertResearchRow(null);
    for (let i = 0; i < 55; i++) insertFound(rid);
    const { items } = await (
      await call("GET", "/api/research/found?status=unconfirmed")
    ).json<{
      items: unknown[];
    }>();
    expect(items).toHaveLength(50);
  });
});

describe("POST /api/evidence-found/:id/decision", () => {
  const decide = (id: number, json: unknown, c = cookie) =>
    call("POST", `/api/evidence-found/${String(id)}/decision`, json, c);
  const status = (id: number) =>
    rows<{ status: string }>(h, `SELECT status FROM evidence_found WHERE id = ${String(id)}`)[0]
      ?.status;

  it("관리자 아닌 기기의 결정은 403 이고 자료·이력은 그대로(B1)", async () => {
    await turnOn(true);
    const id = insertFound(insertResearchRow(null));
    const res = await decide(id, { decision: "confirm" }, cookie2);
    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe("not_admin");
    // 본문이 틀려도 403 이 먼저
    expect((await decide(id, { decision: "x" }, cookie2)).status).toBe(403);
    expect(status(id)).toBe("unconfirmed");
    expect(rows(h, "SELECT id FROM research_audit")).toHaveLength(0);
  });

  it("꺼짐 404(관리자 기기도) → 403 → 본문 422 → 없는 자료 404", async () => {
    const id = insertFound(insertResearchRow(null));
    expect((await decide(id, { decision: "confirm" })).status).toBe(404);
    await turnOn(true);
    for (const bad of [{}, { decision: "x" }, { decision: "confirm", extra: 1 }, "confirm"]) {
      expect((await decide(id, bad)).status).toBe(422);
    }
    expect((await decide(99999, { decision: "confirm" })).status).toBe(404);
    expect(
      (await call("POST", "/api/evidence-found/abc/decision", { decision: "confirm" })).status,
    ).toBe(404);
  });

  it("전이: 확인 전→확인·버림, 확인→버림, 버림→확인. 상태와 이력(이전>새)이 함께 남는다", async () => {
    const tag = await turnOn(true);
    const id = insertFound(insertResearchRow(null));
    const steps: [string, string, string][] = [
      ["confirm", "confirmed", "unconfirmed>confirmed"],
      ["discard", "discarded", "confirmed>discarded"],
      ["confirm", "confirmed", "discarded>confirmed"],
    ];
    for (const [decision, expected] of steps) {
      h.clock.t += 1000;
      const res = await decide(id, { decision });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id, status: expected });
      expect(status(id)).toBe(expected);
    }
    expect(
      rows(h, "SELECT action, target_id, device_tag, detail FROM research_audit ORDER BY id"),
    ).toEqual(
      steps.map(([action, , detail]) => ({ action, target_id: id, device_tag: tag, detail })),
    );
    const [row] = rows<{ decided_tag: string; decided_at: string }>(
      h,
      `SELECT decided_tag, decided_at FROM evidence_found WHERE id = ${String(id)}`,
    );
    expect(row?.decided_tag).toBe(tag);
    expect(row?.decided_at).toBe(new Date(h.clock.t).toISOString());

    const rid2 = insertFound(insertResearchRow(null));
    expect((await decide(rid2, { decision: "discard" })).status).toBe(200);
    expect(status(rid2)).toBe("discarded");
  });

  it("같은 상태로 다시 보내면 200 이고 바뀐 것도 이력도 없다", async () => {
    await turnOn(true);
    const id = insertFound(insertResearchRow(null), { status: "confirmed" });
    const res = await decide(id, { decision: "confirm" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id, status: "confirmed" });
    expect(rows(h, "SELECT id FROM research_audit")).toHaveLength(0);
    expect(rows(h, "SELECT decided_at FROM evidence_found")).toEqual([{ decided_at: null }]);
  });

  it("정식 근거로 옮긴 자료(moved_at)는 409 moved", async () => {
    await turnOn(true);
    const id = insertFound(insertResearchRow(null), {
      status: "confirmed",
      moved: "2030-01-02T00:00:00.000Z",
    });
    for (const decision of ["discard", "confirm"]) {
      const res = await decide(id, { decision });
      expect(res.status).toBe(409);
      expect((await res.json<{ error: string }>()).error).toBe("moved");
    }
    expect(status(id)).toBe("confirmed");
    expect(rows(h, "SELECT id FROM research_audit")).toHaveLength(0);
  });
});

describe("글을 저장하지 않는 자료(T-K3)", () => {
  const HC = "https://www.healthychildren.org/English/synthetic/example.aspx";
  const decide = (id: number, decision: string) =>
    call("POST", `/api/evidence-found/${String(id)}/decision`, { decision });

  it("「다」 호스트의 옛 행은 확인 목록에 인용·요약 없이 나간다", async () => {
    await turnOn(true);
    const id = insertFound(insertResearchRow(null));
    sql("UPDATE evidence_found SET url = ? WHERE id = ?", HC, id);
    const res = await call("GET", "/api/research/found?status=unconfirmed");
    const body = await res.json<{ items: { quotes: string[]; summary: string | null }[] }>();
    expect(body.items).toMatchObject([{ quotes: [], summary: null }]);
  });

  it("인용이 없거나 「다」 호스트면 「근거로 넣기」는 409 no_quote(확인한 행도), 버리기는 된다", async () => {
    await turnOn(true);
    const researchId = insertResearchRow(null);
    const empty = insertFound(researchId, { quotes: [] });
    const host = insertFound(researchId, { status: "confirmed" });
    sql("UPDATE evidence_found SET url = ? WHERE id = ?", HC, host);
    for (const id of [empty, host]) {
      const res = await decide(id, "confirm");
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        error: "no_quote",
        message: "글을 저장하지 않는 자료라 근거로 넣을 수 없어요.",
      });
      expect((await decide(id, "discard")).status).toBe(200);
    }
    const moved = insertFound(researchId, { quotes: [], moved: "2030-01-02" });
    expect(await (await decide(moved, "confirm")).json()).toMatchObject({ error: "moved" });
  });

  it("링크만 찾은 요청은 done/found 로 링크가 보인다", async () => {
    await turnOn();
    const qid = await doneQuestion();
    expect((await request(qid)).status).toBe(201);
    await workerCall(h, "POST", "/api/worker/research/claim");
    const [req] = rows<{ id: number }>(h, "SELECT id FROM ask_research");
    const res = await workerCall(h, "POST", `/api/worker/research/${String(req?.id)}/finish`, {
      code: "found",
      domain: "feeding",
      gapKind: GAP_KINDS[1],
      sources: [
        {
          url: HC,
          title: "합성 안내문",
          org: "합성 기관",
          domain: "feeding",
          gapKind: GAP_KINDS[1],
          quotes: [],
          summary: null,
          useClass: "다",
          fetchedAt: "2030-01-01T00:00:00.000Z",
        },
      ],
    });
    expect(res.status).toBe(200);
    const detail = await (
      await call("GET", `/api/ask/${String(qid)}`)
    ).json<{
      research: { request: { status: string; code: string }; found: { url: string }[] };
    }>();
    expect(detail.research.request).toMatchObject({ status: "done", code: "found" });
    expect(detail.research.found).toMatchObject([{ url: HC }]);
  });
});

describe("POST /api/research/by-url", () => {
  const byUrl = (json: unknown, c = cookie) => call("POST", "/api/research/by-url", json, c);

  it("관리자 아닌 기기의 주소 넣기는 403(B1), 꺼짐이면 404, 아무 행도 생기지 않는다", async () => {
    expect((await byUrl({ url: GOOD_URL, domain: "feeding" })).status).toBe(404);
    await turnOn(true);
    const res = await byUrl({ url: GOOD_URL, domain: "feeding" }, cookie2);
    expect(res.status).toBe(403);
    expect((await res.json<{ error: string }>()).error).toBe("not_admin");
    expect((await byUrl({ bogus: 1 }, cookie2)).status).toBe(403);
    expect(rows(h, "SELECT id FROM ask_research")).toHaveLength(0);
  });

  it("201: 질문 없는 admin 요청 + add_url 이력, 기기 표시값은 쿠키에서", async () => {
    const tag = await turnOn(true);
    const res = await byUrl({ url: GOOD_URL, domain: "other" });
    expect(res.status).toBe(201);
    const { id, status } = await res.json<{ id: number; status: string }>();
    expect(status).toBe("waiting");
    expect(
      rows(
        h,
        `SELECT question_id, source, device_tag, domain, source_url, status FROM ask_research`,
      ),
    ).toEqual([
      {
        question_id: null,
        source: "admin",
        device_tag: tag,
        domain: "other",
        source_url: GOOD_URL,
        status: "waiting",
      },
    ]);
    expect(rows(h, "SELECT action, target_id, device_tag FROM research_audit")).toEqual([
      { action: "add_url", target_id: id, device_tag: tag },
    ]);
  });

  it("잘못된 주소 모양과 본문은 422(자료 행 없음)", async () => {
    await turnOn(true);
    const long = `https://www.cdc.gov/${"a".repeat(290)}`;
    const bad: unknown[] = [
      { url: "http://www.cdc.gov/parents/guide.html", domain: "feeding" },
      { url: "https://www.cdc.gov:8443/parents/guide.html", domain: "feeding" },
      { url: ["https://user", "@www.cdc.gov/parents/guide.html"].join(""), domain: "feeding" },
      { url: ["https://user:pw", "@www.cdc.gov/parents/guide.html"].join(""), domain: "feeding" },
      { url: "https://www.cdc.gov/parents/guide.html#top", domain: "feeding" },
      { url: "https://93.184.216.34/parents/guide.html", domain: "feeding" },
      { url: "https://2130706433/parents/guide.html", domain: "feeding" },
      { url: "https://[2001:db8::1]/parents/guide.html", domain: "feeding" },
      { url: "https://WWW.CDC.GOV/parents/guide.html", domain: "feeding" },
      { url: "https://www.cdc.gov\\parents\\guide.html", domain: "feeding" },
      { url: "https://www.cdc.gov", domain: "feeding" },
      { url: "https://www.cdc.gov/한글", domain: "feeding" },
      { url: "https://例え.cdc.gov/a", domain: "feeding" },
      { url: "javascript:alert(1)//https://www.cdc.gov/", domain: "feeding" },
      { url: "not a url", domain: "feeding" },
      { url: long, domain: "feeding" },
      { url: "https://www.cdc.gov/parents/guide.html", domain: "unknown" },
      { url: "https://www.cdc.gov/parents/guide.html" },
      { url: "https://www.cdc.gov/parents/guide.html", domain: "feeding", note: "자유 글" },
      "https://www.cdc.gov/parents/guide.html",
    ];
    for (const json of bad) {
      expect((await byUrl(json)).status, JSON.stringify(json)).toBe(422);
    }
    expect(rows(h, "SELECT id FROM ask_research")).toHaveLength(0);
  });

  it("허용 호스트 목록 밖(또는 제외 호스트)은 422 code=url", async () => {
    await turnOn(true);
    for (const url of [
      "https://example.com/parents/guide.html",
      "https://publications.aap.org/guide/1",
      "https://evilcdc.gov/guide/1",
    ]) {
      const res = await byUrl({ url, domain: "feeding" });
      expect(res.status, url).toBe(422);
      expect((await res.json<{ code: string }>()).code).toBe("url");
    }
    expect(
      (await byUrl({ url: "https://www.healthychildren.org/English/x", domain: "sleep" })).status,
    ).toBe(201);
  });

  it("24시간 10건까지(가족 요청 상한과 따로 센다), 넘으면 429 research_limit", async () => {
    await turnOn(true);
    const qid = await doneQuestion();
    for (let i = 0; i < RESEARCH_TOTAL_LIMIT_24H; i++) {
      sql(
        `INSERT INTO ask_research (question_id, source, device_tag, status, created_at, updated_at)
         VALUES (?, 'family', 'dddddddddddd', 'done', ?, ?)`,
        qid,
        new Date(h.clock.t).toISOString(),
        new Date(h.clock.t).toISOString(),
      );
    }
    for (let i = 0; i < RESEARCH_ADMIN_LIMIT_24H; i++) {
      expect((await byUrl({ url: `${GOOD_URL}?n=${String(i)}`, domain: "feeding" })).status).toBe(
        201,
      );
    }
    const over = await byUrl({ url: GOOD_URL, domain: "feeding" });
    expect(over.status).toBe(429);
    expect((await over.json<{ error: string }>()).error).toBe("research_limit");
    h.clock.t += DAY + 1;
    expect((await byUrl({ url: GOOD_URL, domain: "feeding" })).status).toBe(201);
  });
});

describe("로그", () => {
  it("오류 응답·콘솔 오류에 질문·기기 표시값·주소를 싣지 않는다", async () => {
    const tag = await turnOn(true);
    const qid = await doneQuestion();
    const bodies: string[] = [];
    for (const res of [
      await request(qid, cookie, { x: 1 }),
      await call("POST", "/api/research/by-url", {
        url: "http://x.example/aaaaaaaa",
        domain: "feeding",
      }),
      await call("POST", "/api/evidence-found/999/decision", { decision: "confirm" }),
      await call("GET", "/api/research/found?status=zzz", undefined, cookie2),
    ]) {
      bodies.push(await res.text());
    }
    for (const b of bodies) {
      expect(b).not.toContain(tag);
      expect(b).not.toContain("x.example");
      expect(b).not.toContain("합성 질문");
    }
  });
});
