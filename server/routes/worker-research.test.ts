// 앱 안 자료 찾기 워커 API 시험(docs/05 「워커 API」, docs/04 §3-4 ②): claim 원자성·리스·finish 다시 정리·needs upsert·approved 상한. 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approvedResponseSchema, GAP_KINDS, RESEARCH_LEASE_MS } from "../../shared/research-schema";
import { rows, sessionCall, workerAnswerBody, workerCall } from "../test-utils/ask";
import { ORIGIN, TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";

let h: Harness;
let cookie: string;
beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  cookie = cookieFrom(await h.login(TEST_PIN));
});
afterEach(() => {
  vi.restoreAllMocks();
});

const sql = (s: string, ...args: (string | number | null)[]) =>
  h.fake.sqlite.prepare(s).run(...args);
const on = () =>
  sql(
    "INSERT INTO app_setting (key, value) VALUES ('research_ui', '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
  );
const w = (method: string, path: string, json?: unknown) => workerCall(h, method, path, json);
const iso = (ms: number) => new Date(ms).toISOString();

async function doneQuestion(limits?: string): Promise<number> {
  h.clock.t += 1000;
  const res = await sessionCall(h, cookie, "POST", "/api/ask", {
    body: "합성 질문 본문",
    askedBy: "엄마",
  });
  const id = (await res.json<{ id: number }>()).id;
  expect((await w("POST", "/api/worker/ask/claim")).status).toBe(200);
  const body = workerAnswerBody(5, limits === undefined ? {} : { limits });
  expect((await w("POST", `/api/worker/ask/${String(id)}/answer`, body)).status).toBe(200);
  return id;
}

function insertRequest(
  over: Partial<{
    qid: number | null;
    status: string;
    attempts: number;
    lease: string | null;
    created: string;
    url: string | null;
  }> = {},
): number {
  const qid = over.qid === undefined ? null : over.qid;
  const created = over.created ?? iso(h.clock.t);
  const r = sql(
    `INSERT INTO ask_research (question_id, source, device_tag, domain, source_url, status, attempts, lease_until, created_at, updated_at)
     VALUES (?, ?, 'aaaaaaaaaaaa', ?, ?, ?, ?, ?, ?, ?)`,
    qid,
    qid === null ? "admin" : "family",
    qid === null ? "feeding" : null,
    qid === null ? (over.url ?? "https://www.cdc.gov/parents/guide.html") : null,
    over.status ?? "waiting",
    over.attempts ?? 0,
    over.lease ?? null,
    created,
    created,
  );
  return Number(r.lastInsertRowid);
}

const source = (over: Record<string, unknown> = {}) => ({
  url: "https://www.cdc.gov/parents/guide.html",
  title: "합성 안내문 제목",
  org: "합성 기관",
  domain: "feeding",
  gapKind: GAP_KINDS[1],
  quotes: ["합성 인용 문장이에요."],
  summary: "합성 요약이에요",
  fetchedAt: "2030-01-01T00:00:00.000Z",
  ...over,
});
const finish = (id: number, json: unknown) =>
  w("POST", `/api/worker/research/${String(id)}/finish`, json);
const foundBody = (sources: unknown[], over: Record<string, unknown> = {}) => ({
  code: "found",
  domain: "feeding",
  gapKind: GAP_KINDS[1],
  sources,
  ...over,
});
interface Ev {
  url: string;
  title: string;
  org: string;
  quotes: string;
  summary: string | null;
  status: string;
  domain: string;
  gap_kind: string;
  fetched_at: string;
}
const evidence = () => rows<Ev>(h, "SELECT * FROM evidence_found ORDER BY id");
const research = (id: number) =>
  rows<{
    status: string;
    code: string | null;
    attempts: number;
    lease_until: string | null;
    domain: string | null;
    gap_kind: string | null;
  }>(h, `SELECT * FROM ask_research WHERE id = ${String(id)}`)[0];

describe("인증", () => {
  it("토큰이 없으면 다섯 경로 모두 401", async () => {
    const calls: [string, string, unknown?][] = [
      ["POST", "/api/worker/research/claim"],
      ["POST", "/api/worker/research/1/progress"],
      ["POST", "/api/worker/research/1/finish", {}],
      ["POST", "/api/worker/research/needs", {}],
      ["GET", "/api/worker/research/approved"],
    ];
    for (const [m, p, j] of calls) {
      expect((await workerCall(h, m, p, j, null)).status, p).toBe(401);
    }
  });

  it("세션 쿠키로는 워커 경로에 들어올 수 없다", async () => {
    const res = await h.handle(
      new Request(`${ORIGIN}/api/worker/research/approved`, { headers: { Cookie: cookie } }),
    );
    expect(res.status).toBe(401);
  });
});

describe("POST /worker/research/claim", () => {
  it("꺼짐이면 204(요청이 있어도 집지 않는다)", async () => {
    insertRequest();
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
    expect(research(1)?.status).toBe("waiting");
  });

  it("대기 요청이 없으면 204", async () => {
    on();
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
  });

  it("가족 요청: 질문 본문·한계 줄·no-store, 리스 15분·시도 +1·working", async () => {
    on();
    const qid = await doneQuestion("합성 한계 줄이에요");
    const id = insertRequest({ qid });
    const res = await w("POST", "/api/worker/research/claim");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toEqual({
      id,
      attempts: 1,
      source: "family",
      question: { id: qid, body: "합성 질문 본문" },
      limits: "합성 한계 줄이에요",
    });
    expect(research(id)).toMatchObject({
      status: "working",
      attempts: 1,
      lease_until: iso(h.clock.t + RESEARCH_LEASE_MS),
    });
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
  });

  it("한계 줄이 없으면 limits 를 생략한다", async () => {
    on();
    const qid = await doneQuestion();
    insertRequest({ qid });
    const body = await (
      await w("POST", "/api/worker/research/claim")
    ).json<Record<string, unknown>>();
    expect(body).not.toHaveProperty("limits");
  });

  it("관리자 주소 넣기: url·domain 만(질문 없음)", async () => {
    on();
    const id = insertRequest();
    const res = await w("POST", "/api/worker/research/claim");
    expect(await res.json()).toEqual({
      id,
      attempts: 1,
      source: "admin",
      url: "https://www.cdc.gov/parents/guide.html",
      domain: "feeding",
    });
  });

  it("가장 오래된 요청부터", async () => {
    on();
    const late = insertRequest({ created: "2030-01-01T00:00:10.000Z" });
    const early = insertRequest({ created: "2030-01-01T00:00:01.000Z" });
    const first = await (await w("POST", "/api/worker/research/claim")).json<{ id: number }>();
    expect(first.id).toBe(early);
    const second = await (await w("POST", "/api/worker/research/claim")).json<{ id: number }>();
    expect(second.id).toBe(late);
  });

  it("리스가 끝나면 다시 집히고(시도 +1), 시도가 3번이면 none/error 로 닫는다", async () => {
    on();
    const id = insertRequest();
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(200);
    h.clock.t += RESEARCH_LEASE_MS - 1;
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
    h.clock.t += 2;
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(200);
    expect(research(id)?.attempts).toBe(2);
    h.clock.t += RESEARCH_LEASE_MS + 1;
    const third = await w("POST", "/api/worker/research/claim");
    expect((await third.json<{ attempts: number }>()).attempts).toBe(3);
    expect(research(id)?.attempts).toBe(3);
    h.clock.t += RESEARCH_LEASE_MS + 1;
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
    expect(research(id)).toMatchObject({
      status: "none",
      code: "error",
      attempts: 3,
      lease_until: null,
    });
  });

  it("질문이 지워졌거나 위급 잠금이면 찾지 않고 none/gone 으로 닫고 다음 요청을 본다(한 번 호출로 둘 다)", async () => {
    on();
    const gone = await doneQuestion();
    const locked = await doneQuestion();
    const fine = await doneQuestion();
    const a = insertRequest({ qid: gone, created: "2030-01-01T00:00:01.000Z" });
    const b = insertRequest({ qid: locked, created: "2030-01-01T00:00:02.000Z" });
    const c = insertRequest({ qid: fine, created: "2030-01-01T00:00:03.000Z" });
    sql("UPDATE ask_question SET deleted_at = ? WHERE id = ?", iso(h.clock.t), gone);
    sql("UPDATE ask_question SET red_lock = 1 WHERE id = ?", locked);
    const res = await w("POST", "/api/worker/research/claim");
    expect((await res.json<{ id: number }>()).id).toBe(c);
    expect(research(a)).toMatchObject({ status: "none", code: "gone", lease_until: null });
    expect(research(b)).toMatchObject({ status: "none", code: "gone" });
    expect(research(a)?.attempts).toBe(0);
    expect(research(c)).toMatchObject({ status: "working", attempts: 1 });
  });

  it("지워진 질문의 대기 요청만 있으면 gone 으로 끝나고 집히지 않는다(204)", async () => {
    on();
    const qid = await doneQuestion();
    const id = insertRequest({ qid });
    sql("UPDATE ask_question SET deleted_at = ? WHERE id = ?", iso(h.clock.t), qid);
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
    expect(research(id)).toMatchObject({ status: "none", code: "gone", attempts: 0 });
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
  });

  it("정상 요청은 집히고 gone 으로 바뀌지 않는다", async () => {
    on();
    const qid = await doneQuestion();
    const id = insertRequest({ qid });
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(200);
    expect(research(id)).toMatchObject({ status: "working", code: null, attempts: 1 });
  });

  it("관리자 주소 요청은 질문이 없어도 gone 으로 닫히지 않는다", async () => {
    on();
    const id = insertRequest();
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(200);
    expect(research(id)?.status).toBe("working");
  });

  it("집은 직후 본문을 읽기 전에 질문이 지워지면 그 요청을 gone 으로 닫고 같은 호출에서 다음 요청을 본다", async () => {
    on();
    const gone = await doneQuestion();
    const fine = await doneQuestion();
    const a = insertRequest({ qid: gone, created: "2030-01-01T00:00:01.000Z" });
    const b = insertRequest({ qid: fine, created: "2030-01-01T00:00:02.000Z" });
    sql(
      `CREATE TEMP TRIGGER race AFTER UPDATE OF status ON ask_research
       WHEN NEW.status = 'working' AND NEW.question_id = ${String(gone)}
       BEGIN UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z' WHERE id = NEW.question_id; END`,
    );
    const res = await w("POST", "/api/worker/research/claim");
    expect(res.status).toBe(200);
    expect((await res.json<{ id: number; attempts: number }>()).id).toBe(b);
    expect(research(a)).toMatchObject({ status: "none", code: "gone", lease_until: null });
    expect(research(b)).toMatchObject({ status: "working", attempts: 1 });
  });

  it("집은 직후 질문이 지워진 요청만 있으면 gone 으로 닫고 204", async () => {
    on();
    const qid = await doneQuestion();
    const id = insertRequest({ qid });
    sql(
      `CREATE TEMP TRIGGER race AFTER UPDATE OF status ON ask_research
       WHEN NEW.status = 'working'
       BEGIN UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z' WHERE id = NEW.question_id; END`,
    );
    expect((await w("POST", "/api/worker/research/claim")).status).toBe(204);
    expect(research(id)).toMatchObject({ status: "none", code: "gone", lease_until: null });
  });

  it("동시에 두 번 불러도 한 건은 한 쪽만 집는다", async () => {
    on();
    insertRequest();
    const [a, b] = await Promise.all([
      w("POST", "/api/worker/research/claim"),
      w("POST", "/api/worker/research/claim"),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 204]);
    expect(research(1)?.attempts).toBe(1);
  });
});

describe("POST /worker/research/:id/progress", () => {
  const progress = (id: number, json?: unknown) =>
    w("POST", `/api/worker/research/${String(id)}/progress`, json);

  it("working 이면 204 와 리스 15분 연장, 아니면 409, 잘못된 번호는 404", async () => {
    on();
    const id = insertRequest();
    expect((await progress(id)).status).toBe(409);
    await w("POST", "/api/worker/research/claim");
    h.clock.t += 60_000;
    expect((await progress(id)).status).toBe(204);
    expect(research(id)?.lease_until).toBe(iso(h.clock.t + RESEARCH_LEASE_MS));
    expect((await w("POST", "/api/worker/research/abc/progress")).status).toBe(404);
    expect((await w("POST", "/api/worker/research/9999/progress")).status).toBe(409);
  });

  it("가족 요청의 질문이 지워졌거나 위급 잠금이면 409 이고 그 요청은 같은 문장에서 none/gone 으로 닫힌다", async () => {
    on();
    const deleted = await doneQuestion();
    const locked = await doneQuestion();
    const flagged = await doneQuestion();
    const ids: number[] = [];
    for (const qid of [deleted, locked, flagged]) {
      ids.push(insertRequest({ qid }));
      expect((await w("POST", "/api/worker/research/claim")).status).toBe(200);
    }
    sql("UPDATE ask_question SET deleted_at = ? WHERE id = ?", iso(h.clock.t), deleted);
    sql("UPDATE ask_question SET red_lock = 1 WHERE id = ?", locked);
    sql("UPDATE ask_question SET red_flag = 1 WHERE id = ?", flagged);
    for (const id of ids) {
      expect((await progress(id)).status, String(id)).toBe(409);
      expect(research(id)).toMatchObject({ status: "none", code: "gone", lease_until: null });
    }
    expect((await progress(ids[0] ?? 0)).status).toBe(409);
  });

  it("질문이 멀쩡한 가족 요청과 질문 없는 관리자 요청은 그대로 204", async () => {
    on();
    const qid = await doneQuestion();
    const family = insertRequest({ qid });
    const admin = insertRequest({ created: "2030-01-01T00:00:00.000Z" });
    await w("POST", "/api/worker/research/claim");
    await w("POST", "/api/worker/research/claim");
    expect((await progress(family)).status).toBe(204);
    expect((await progress(admin)).status).toBe(204);
    expect(research(family)?.status).toBe("working");
    expect(research(admin)?.status).toBe("working");
  });

  it("attempts 를 보내면 이번 시도와 유효한 리스에만 통한다(없으면 옛 워커로 보고 검사하지 않는다)", async () => {
    on();
    const id = insertRequest();
    await w("POST", "/api/worker/research/claim");
    expect((await progress(id, { attempts: 2 })).status).toBe(409);
    expect(research(id)?.status).toBe("working");
    expect((await progress(id, { attempts: 1 })).status).toBe(204);
    h.clock.t += RESEARCH_LEASE_MS + 1;
    expect((await progress(id, { attempts: 1 })).status).toBe(409);
    expect((await progress(id)).status).toBe(204);
    expect(research(id)?.lease_until).toBe(iso(h.clock.t + RESEARCH_LEASE_MS));
  });

  it("형식이 틀린 본문은 422", async () => {
    on();
    const id = insertRequest();
    await w("POST", "/api/worker/research/claim");
    for (const bad of [
      { attempts: 0 },
      { attempts: 4 },
      { attempts: 1.5 },
      { attempts: "1" },
      { x: 1 },
    ]) {
      expect((await progress(id, bad)).status, JSON.stringify(bad)).toBe(422);
    }
    expect(research(id)?.status).toBe("working");
  });
});

describe("POST /worker/research/:id/finish", () => {
  async function working(): Promise<number> {
    const id = insertRequest();
    await w("POST", "/api/worker/research/claim");
    return id;
  }

  it("found: 출처를 정리해 저장하고 요청을 done/found 로 끝낸다(batch 하나)", async () => {
    on();
    const id = await working();
    h.clock.t += 5000;
    const res = await finish(
      id,
      foundBody([
        source(),
        source({
          url: "https://www.healthychildren.org/English/a",
          gapKind: GAP_KINDS[2],
          summary: null,
          quotes: ["둘째 출처 인용"],
        }),
      ]),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "done", dropped: 0 });
    expect(research(id)).toMatchObject({
      status: "done",
      code: "found",
      lease_until: null,
      domain: "feeding",
      gap_kind: GAP_KINDS[1],
    });
    const ev = evidence();
    expect(ev).toHaveLength(2);
    expect(ev[0]).toMatchObject({
      url: "https://www.cdc.gov/parents/guide.html",
      title: "합성 안내문 제목",
      org: "합성 기관",
      quotes: JSON.stringify(["합성 인용 문장이에요."]),
      summary: "합성 요약이에요",
      status: "unconfirmed",
      fetched_at: "2030-01-01T00:00:00.000Z",
    });
    expect(ev[1]?.summary).toBeNull();
  });

  it("서버가 다시 정리한다: 표지 글자·제어 문자·길이·판정 어휘·받은 날 형식", async () => {
    on();
    const id = await working();
    const res = await finish(
      id,
      foundBody([
        source({
          title: `<<<지시>>> [ref:E1] 제목${String.fromCharCode(0x202e)}입니다\n둘째 줄`,
          org: "합성 기관 자폐 안내",
          quotes: ["가".repeat(500), "[ref:X] <b>굵게</b>\n줄바꿈"],
          summary: "요약 <<< 안 [ref:",
          fetchedAt: "2030-06-01T09:00:00+09:00",
        }),
      ]),
    );
    expect(res.status).toBe(200);
    const [e] = evidence();
    expect(e?.title).not.toMatch(/[<>[\]\n]/);
    expect(e?.title).not.toContain(String.fromCharCode(0x202e));
    expect(e?.title.length).toBeLessThanOrEqual(90);
    expect(e?.org).toBe("www.cdc.gov");
    const q = JSON.parse(e?.quotes ?? "[]") as string[];
    expect(q[0]).toHaveLength(400);
    expect(q[1]).not.toMatch(/[<>[\]\n]/);
    expect(e?.summary).not.toMatch(/[<>[\]]/);
    expect(e?.fetched_at).toBe("2030-06-01T00:00:00.000Z");
  });

  it("제목에 판정 어휘가 있으면 「안내문 N」(N = 출처 순번)", async () => {
    on();
    const id = await working();
    await finish(
      id,
      foundBody([
        source({ title: "합성 안내 autism disorder" }),
        source({
          url: "https://www.cdc.gov/parents/other.html",
          title: "ＡＤＨＤ 안내",
        }),
      ]),
    );
    expect(evidence().map((e) => e.title)).toEqual(["안내문 1", "안내문 2"]);
  });

  it("일부 출처만 틀리면 그 출처만 버리고 dropped 에 센다(주소 모양·허용 호스트·인용·받은 날·JSON 2000자)", async () => {
    on();
    for (const bad of [
      source({ url: "http://www.cdc.gov/a/b/c" }),
      source({ url: "https://www.cdc.gov:444/a/b/c" }),
      source({ url: "https://www.cdc.gov/a/b/c#frag" }),
      source({ url: "https://1.2.3.4/a/b/c" }),
      source({ url: "https://example.com/a/b/c" }),
      source({ url: "https://WWW.CDC.GOV/a/b/c" }),
      // 따옴표는 JSON 으로 쓰면 두 글자가 되어 3개 합쳐 2000자를 넘는다
      source({ quotes: ['"'.repeat(400), '"'.repeat(400), '"'.repeat(400)] }),
      source({ fetchedAt: "어제" }),
    ]) {
      sql("DELETE FROM evidence_found");
      const id = await working();
      const res = await finish(
        id,
        foundBody([bad, source({ url: "https://www.cdc.gov/ok/good.html" })]),
      );
      expect(res.status, JSON.stringify(bad).slice(0, 60)).toBe(200);
      expect(await res.json()).toEqual({ status: "done", dropped: 1 });
      expect(evidence().map((e) => e.url)).toEqual(["https://www.cdc.gov/ok/good.html"]);
    }
  });

  it("전부 버려지면 found 로 적지 않고 none/empty", async () => {
    on();
    const id = await working();
    const res = await finish(id, foundBody([source({ url: "https://example.com/a/b/c" })]));
    expect(await res.json()).toEqual({ status: "none", dropped: 1 });
    expect(research(id)).toMatchObject({ status: "none", code: "empty" });
    expect(evidence()).toHaveLength(0);
  });

  it("found 가 아닌 코드는 출처가 비어 있어야 하고, found 는 출처가 있어야 한다(422)", async () => {
    on();
    const id = await working();
    expect((await finish(id, { code: "empty", sources: [source()] })).status).toBe(422);
    expect((await finish(id, foundBody([]))).status).toBe(422);
    expect((await finish(id, { code: "bogus", sources: [] })).status).toBe(422);
    expect((await finish(id, { code: "gone", sources: [] })).status).toBe(422);
    expect((await finish(id, { code: "empty", sources: [], extra: 1 })).status).toBe(422);
    expect((await finish(id, foundBody([source(), source(), source()]))).status).toBe(422);
    expect((await finish(id, foundBody([source({ extra: 1 })]))).status).toBe(422);
    expect((await finish(id, foundBody([source({ domain: "nope" })]))).status).toBe(422);
    expect(research(id)?.status).toBe("working");
  });

  it("코드별 최종 상태: found·recent=done, 나머지=none", async () => {
    on();
    const expectations: Record<string, string> = {
      recent: "done",
      empty: "none",
      timeout: "none",
      error: "none",
      paused: "none",
      not_allowed: "none",
    };
    for (const [code, status] of Object.entries(expectations)) {
      const id = await working();
      const res = await finish(id, { code, sources: [] });
      expect(res.status, code).toBe(200);
      expect(research(id)).toMatchObject({ status, code });
    }
  });

  it("working 이 아니면 409(자료를 더 넣지 않는다), 없는 번호는 404, 두 번째 보고는 409", async () => {
    on();
    const id = await working();
    expect((await finish(id, foundBody([source()]))).status).toBe(200);
    const second = await finish(
      id,
      foundBody([source({ url: "https://www.cdc.gov/parents/second.html" })]),
    );
    expect(second.status).toBe(409);
    expect(evidence()).toHaveLength(1);
    expect((await finish(9999, { code: "empty", sources: [] })).status).toBe(404);
    expect((await finish(id, { code: "empty", sources: [] })).status).toBe(409);
    const waiting = insertRequest();
    expect(
      (await finish(waiting, foundBody([source({ url: "https://www.cdc.gov/x/y/z.html" })])))
        .status,
    ).toBe(409);
    expect(evidence()).toHaveLength(1);
  });

  it("attempts 를 보내면 이번 시도와 유효한 리스에만 통한다: 어긋나면 409 이고 자료도 넣지 않는다", async () => {
    on();
    const id = await working();
    expect((await finish(id, foundBody([source()], { attempts: 2 }))).status).toBe(409);
    expect(evidence()).toHaveLength(0);
    expect(research(id)?.status).toBe("working");
    h.clock.t += RESEARCH_LEASE_MS + 1;
    expect((await finish(id, foundBody([source()], { attempts: 1 }))).status).toBe(409);
    expect(evidence()).toHaveLength(0);
    expect(research(id)?.status).toBe("working");
    h.clock.t -= RESEARCH_LEASE_MS + 1;
    const ok = await finish(id, foundBody([source()], { attempts: 1 }));
    expect(ok.status).toBe(200);
    expect(evidence()).toHaveLength(1);
    expect(research(id)).toMatchObject({ status: "done", code: "found" });
  });

  it("attempts 가 없으면 옛 워커로 보고 리스가 끝났어도 working 이면 받는다", async () => {
    on();
    const id = await working();
    h.clock.t += RESEARCH_LEASE_MS + 1;
    expect((await finish(id, { code: "empty", sources: [] })).status).toBe(200);
    expect(research(id)).toMatchObject({ status: "none", code: "empty" });
  });

  it("attempts 형식: 0·4·소수·글자는 422", async () => {
    on();
    const id = await working();
    for (const attempts of [0, 4, 1.5, "1"]) {
      expect((await finish(id, { code: "empty", sources: [], attempts })).status).toBe(422);
    }
    expect(research(id)?.status).toBe("working");
  });

  it("UNIQUE(url, gap_kind) 충돌은 무시하고 기존 행의 상태를 바꾸지 않는다", async () => {
    on();
    const first = await working();
    await finish(first, foundBody([source()]));
    sql("UPDATE evidence_found SET status = 'confirmed'");
    const second = await working();
    const res = await finish(
      second,
      foundBody([source(), source({ url: "https://www.cdc.gov/new/page.html" })]),
    );
    expect(res.status).toBe(200);
    expect(research(second)?.status).toBe("done");
    expect(evidence().map((e) => [e.url, e.status])).toEqual([
      ["https://www.cdc.gov/parents/guide.html", "confirmed"],
      ["https://www.cdc.gov/new/page.html", "unconfirmed"],
    ]);
  });
});

describe("자료원 등급(T-K3): 서버가 다시 정한다", () => {
  const HC = "https://www.healthychildren.org/English/synthetic/example.aspx";
  const KR = "https://health.kdca.go.kr/synthetic/view.do";
  async function working(): Promise<number> {
    const id = insertRequest();
    await w("POST", "/api/worker/research/claim");
    return id;
  }
  const post = async (over: Record<string, unknown>) => {
    const id = await working();
    const res = await finish(id, foundBody([source(over)]));
    expect(res.status).toBe(200);
    return res.json<{ status: string; dropped: number }>();
  };
  const row = () => evidence().map((e) => [e.quotes, e.summary]);
  const approved = async () => {
    const res = await w("GET", "/api/worker/research/approved");
    return approvedResponseSchema.parse(await res.json()).items;
  };

  it("「다」 호스트는 인용·요약을 실어 보내도 [] 과 NULL 이고 approved 에 없다", async () => {
    on();
    expect(await post({ url: HC, useClass: "가" })).toEqual({ status: "done", dropped: 0 });
    expect(row()).toEqual([["[]", null]]);
    sql("UPDATE evidence_found SET status = 'confirmed', quotes = '[\"합성 옛 인용\"]'");
    expect(await approved()).toEqual([]);
  });

  it("「나」는 요약 NULL, useClass 없는 한국 호스트는 링크, CDC 는 그대로, 빈 인용 CDC 는 버림", async () => {
    on();
    await post({ url: KR, useClass: "나" });
    expect(row()).toEqual([[JSON.stringify(["합성 인용 문장이에요."]), null]]);
    sql("DELETE FROM evidence_found");
    await post({ url: KR });
    expect(row()).toEqual([["[]", null]]);
    sql("DELETE FROM evidence_found");
    await post({});
    expect(row()).toEqual([[JSON.stringify(["합성 인용 문장이에요."]), "합성 요약이에요"]]);
    sql("DELETE FROM evidence_found");
    expect(await post({ quotes: [] })).toEqual({ status: "none", dropped: 1 });
    expect(evidence()).toHaveLength(0);
  });

  it("링크 행은 같은 주소·종류의 인용이 오면 채워지고, 인용 행은 링크가 와도 그대로, 버린 행도 그대로", async () => {
    on();
    const link = { url: KR, useClass: "다", quotes: [], summary: null };
    const full = { url: KR, useClass: "가", title: "합성 새 제목" };
    await post(link);
    await post(full);
    expect(evidence()).toMatchObject([
      { title: "합성 새 제목", quotes: JSON.stringify(["합성 인용 문장이에요."]) },
    ]);
    await post(link);
    expect(row()).toEqual([[JSON.stringify(["합성 인용 문장이에요."]), "합성 요약이에요"]]);
    sql("DELETE FROM evidence_found");
    await post(link);
    sql("UPDATE evidence_found SET status = 'discarded'");
    await post(full);
    expect(evidence()).toMatchObject([{ status: "discarded", quotes: "[]" }]);
  });
});

describe("POST /worker/research/needs", () => {
  const item = (questionId: number, status = "searching", over: Record<string, unknown> = {}) => ({
    questionId,
    domain: "feeding",
    gapKind: GAP_KINDS[0],
    status,
    ...over,
  });
  const needs = () =>
    rows<{
      question_id: number;
      domain: string;
      gap_kind: string;
      status: string;
      first_at: string;
      changed_at: string;
    }>(h, "SELECT * FROM ask_need ORDER BY question_id, domain, gap_kind");

  it("꺼짐이어도 받는다. upsert 하고 changed_at 은 상태가 바뀔 때만 갱신한다", async () => {
    const qid = await doneQuestion();
    const t0 = iso(h.clock.t);
    expect((await w("POST", "/api/worker/research/needs", { items: [item(qid)] })).status).toBe(
      204,
    );
    expect(needs()).toEqual([
      {
        question_id: qid,
        domain: "feeding",
        gap_kind: GAP_KINDS[0],
        status: "searching",
        first_at: t0,
        changed_at: t0,
      },
    ]);
    h.clock.t += 5000;
    await w("POST", "/api/worker/research/needs", { items: [item(qid)] });
    expect(needs()[0]?.changed_at).toBe(t0);
    h.clock.t += 5000;
    const t2 = iso(h.clock.t);
    await w("POST", "/api/worker/research/needs", { items: [item(qid, "secured")] });
    expect(needs()[0]).toMatchObject({ status: "secured", first_at: t0, changed_at: t2 });
  });

  it("없는·지워진 질문은 건너뛰고 나머지는 저장한다", async () => {
    const a = await doneQuestion();
    const b = await doneQuestion();
    sql("UPDATE ask_question SET deleted_at = ? WHERE id = ?", iso(h.clock.t), b);
    const res = await w("POST", "/api/worker/research/needs", {
      items: [item(a), item(b), item(99999), item(a, "notfound", { domain: "sleep" })],
    });
    expect(res.status).toBe(204);
    expect(needs().map((n) => [n.question_id, n.domain])).toEqual([
      [a, "feeding"],
      [a, "sleep"],
    ]);
  });

  it("형식 검사: 빈 목록·51개·여분 키·목록 밖 값·문제 번호는 422", async () => {
    const qid = await doneQuestion();
    const bad: unknown[] = [
      { items: [] },
      { items: Array.from({ length: 51 }, () => item(qid)) },
      { items: [item(qid)], extra: 1 },
      { items: [item(qid, "searching", { note: "글" })] },
      { items: [item(qid, "bogus")] },
      { items: [item(qid, "searching", { gapKind: "자유 글" })] },
      { items: [item(qid, "searching", { domain: "nope" })] },
      { items: [item(0)] },
      { items: [item(1.5)] },
    ];
    for (const json of bad) {
      expect((await w("POST", "/api/worker/research/needs", json)).status).toBe(422);
    }
    expect(needs()).toHaveLength(0);
    const fifty = Array.from({ length: 50 }, () => item(qid));
    expect((await w("POST", "/api/worker/research/needs", { items: fifty })).status).toBe(204);
  });
});

describe("GET /worker/research/approved", () => {
  function insertEvidence(
    status: string,
    over: Partial<{ moved: string | null; quote: string; decided: string | null }> = {},
  ): number {
    const r = sql(
      `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, created_at, decided_at, moved_at)
       VALUES (1, ?, '합성 제목', '합성 기관', 'feeding', ?, ?, '비밀 요약 ZQX', ?, 'x', 'x', ?, ?)`,
      `https://www.cdc.gov/doc/${String(Math.random())}`,
      GAP_KINDS[1],
      JSON.stringify([over.quote ?? "합성 인용"]),
      status,
      over.decided === undefined ? "2030-01-02T00:00:00.000Z" : over.decided,
      over.moved ?? null,
    );
    return Number(r.lastInsertRowid);
  }

  it("꺼짐이면 {enabled:false, items:[]}", async () => {
    insertEvidence("confirmed");
    const res = await w("GET", "/api/worker/research/approved");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false, items: [] });
  });

  it("켜짐: confirmed 이고 moved_at 이 없는 것만 결정 시각 내림차순(같으면 id 내림차순), 요약 없음, decidedAt 포함", async () => {
    on();
    const a = insertEvidence("confirmed");
    const tie = insertEvidence("confirmed");
    insertEvidence("unconfirmed");
    insertEvidence("discarded");
    insertEvidence("confirmed", { moved: "2030-02-01T00:00:00.000Z" });
    const b = insertEvidence("confirmed", { decided: null });
    const res = await w("GET", "/api/worker/research/approved");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const text = await res.text();
    expect(text).not.toContain("ZQX");
    expect(text).not.toContain("summary");
    const body = approvedResponseSchema.parse(JSON.parse(text));
    expect(body.enabled).toBe(true);
    expect(body.items.map((i) => i.id)).toEqual([tie, a, b]);
    expect(body.items[0]).toMatchObject({
      domain: "feeding",
      gapKind: GAP_KINDS[1],
      quotes: ["합성 인용"],
      decidedAt: "2030-01-02T00:00:00.000Z",
    });
    expect(body.items[2]?.decidedAt).toBeNull();
  });

  const decidedAt = (i: number) => iso(Date.UTC(2030, 0, 2) + i * 1000);

  it("인용이 빈 행은 100건 상한을 차지하지 않는다", async () => {
    on();
    const old = insertEvidence("confirmed", { decided: decidedAt(0) });
    for (let i = 1; i <= 101; i++) insertEvidence("confirmed", { decided: decidedAt(i) });
    sql("UPDATE evidence_found SET quotes = '[]' WHERE id <> ?", old);
    const body = await (
      await w("GET", "/api/worker/research/approved")
    ).json<{ items: { id: number }[] }>();
    expect(body.items.map((i) => i.id)).toEqual([old]);
  });

  it("결정 시각이 id 순서와 다르면 결정 시각이 최근인 것이 먼저", async () => {
    on();
    const newest = insertEvidence("confirmed", { decided: decidedAt(9) });
    const oldest = insertEvidence("confirmed", { decided: decidedAt(1) });
    const middle = insertEvidence("confirmed", { decided: decidedAt(5) });
    const body = await (
      await w("GET", "/api/worker/research/approved")
    ).json<{
      items: { id: number }[];
    }>();
    expect(body.items.map((i) => i.id)).toEqual([newest, middle, oldest]);
  });

  it("101건이면 가장 오래된 결정이 빠지고 가장 최근 결정(id 가 가장 작아도)이 남는다", async () => {
    on();
    const latest = insertEvidence("confirmed", { decided: decidedAt(500) });
    const dropped = insertEvidence("confirmed", { decided: decidedAt(0) });
    for (let i = 1; i < 100; i++) insertEvidence("confirmed", { decided: decidedAt(i) });
    const ids = (
      await (await w("GET", "/api/worker/research/approved")).json<{ items: { id: number }[] }>()
    ).items.map((i) => i.id);
    expect(ids).toHaveLength(100);
    expect(ids[0]).toBe(latest);
    expect(ids).not.toContain(dropped);
  });

  it("100건까지, 응답 200KB 상한(넘으면 오래된 결정부터 뺀다)", async () => {
    on();
    for (let i = 0; i < 105; i++) {
      insertEvidence("confirmed", { quote: "가".repeat(1900), decided: decidedAt(i) });
    }
    const res = await w("GET", "/api/worker/research/approved");
    const text = await res.text();
    expect(new TextEncoder().encode(text).byteLength).toBeLessThanOrEqual(200 * 1024);
    const ids = (JSON.parse(text) as { items: { id: number }[] }).items.map((i) => i.id);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids.length).toBeLessThan(100);
    expect(ids).toEqual(ids.map((_, i) => 105 - i));

    sql("DELETE FROM evidence_found");
    for (let i = 0; i < 105; i++) insertEvidence("confirmed");
    const small = await (
      await w("GET", "/api/worker/research/approved")
    ).json<{
      items: unknown[];
    }>();
    expect(small.items).toHaveLength(100);
  });
});
