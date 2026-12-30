// 동시에 찾기 서버 시험(T-K4 수용 기준 A4·A6·A14·A16·A17·A20): 보고 전이표, 「다」 링크, 상세의 find, 의견 판. 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAP_KINDS, type FindReport } from "../../shared/research-schema";
import { rows, sessionCall, workerAnswerBody, workerCall } from "../test-utils/ask";
import { TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";

let h: Harness;
let cookie: string;
beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  cookie = cookieFrom(await h.login(TEST_PIN));
  sql("INSERT INTO app_setting (key, value) VALUES ('research_ui', '1')");
});
afterEach(() => {
  vi.restoreAllMocks();
});

const sql = (s: string, ...args: (string | number | null)[]) =>
  h.fake.sqlite.prepare(s).run(...args);

const KDCA = "https://health.kdca.go.kr/synthetic/page-1";
const AAP = "https://www.healthychildren.org/synthetic/page-2";
const CDC = "https://www.cdc.gov/synthetic/page-3";

const source = (url: string, over: Partial<FindReport["sources"][number]> = {}) => ({
  kind: "usable" as const,
  url,
  title: "합성 안내문 제목",
  org: "합성 기관",
  gapKind: GAP_KINDS[1],
  quotes: ["합성 인용 문장이에요."],
  summary: null,
  fetchedAt: "2030-01-01T00:00:00.000Z",
  ...over,
});

async function question(done = true): Promise<number> {
  h.clock.t += 1000;
  const res = await sessionCall(h, cookie, "POST", "/api/ask", {
    body: "합성 질문 본문",
    askedBy: "엄마",
  });
  const id = (await res.json<{ id: number }>()).id;
  if (!done) return id;
  expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
  expect(
    (await workerCall(h, "POST", `/api/worker/ask/${String(id)}/answer`, workerAnswerBody(5)))
      .status,
  ).toBe(200);
  return id;
}

function body(qid: number, status: FindReport["status"], over: Partial<FindReport> = {}) {
  return {
    questionId: qid,
    turnId: 0,
    status,
    code: "ok",
    domain: "feeding",
    missing: [GAP_KINDS[1]],
    places: [],
    sources: status === "found" ? [source(KDCA, { useClass: "나" })] : [],
    ...over,
  };
}

const report = (b: unknown) => workerCall(h, "POST", "/api/worker/ask/find", b);
const status = async (b: unknown) => (await (await report(b)).json<{ status: string }>()).status;

interface Find {
  status: string;
  line: string;
  missing: string | null;
  links: { url: string; tag: string }[];
  places: string | null;
  ask: string | null;
}
async function detail(id: number): Promise<{ find: Find | null; answer: unknown }> {
  const res = await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`);
  return res.json();
}

describe("보고 전이표(A20)", () => {
  const states = ["searching", "found", "none", "deferred", "failed"] as const;

  it.each(states)("행이 없으면 %s 를 그대로 만든다", async (s) => {
    const id = await question();
    expect(await status(body(id, s))).toBe(s);
  });

  it.each(states)("searching 뒤의 %s 는 받는다", async (s) => {
    const id = await question();
    await report(body(id, "searching"));
    expect(await status(body(id, s))).toBe(s);
  });

  it.each(["searching", "found", "none", "failed"] as const)(
    "deferred 뒤의 %s 는 받는다",
    async (s) => {
      const id = await question();
      await report(body(id, "deferred"));
      expect(await status(body(id, s))).toBe(s);
    },
  );

  it("deferred 에 온 deferred 는 시각도 바꾸지 않는다", async () => {
    const id = await question();
    await report(body(id, "deferred"));
    const before = rows(h, "SELECT * FROM ask_find");
    h.clock.t += 60_000;
    expect(await status(body(id, "deferred", { missing: [] }))).toBe("deferred");
    expect(rows(h, "SELECT * FROM ask_find")).toEqual(before);
  });

  describe.each(["found", "none", "failed"] as const)("끝난 %s 는", (end) => {
    it.each(states)("뒤에 온 %s 로 바뀌지 않는다", async (s) => {
      const id = await question();
      await report(body(id, end));
      const before = [rows(h, "SELECT * FROM ask_find"), rows(h, "SELECT * FROM ask_find_link")];
      h.clock.t += 60_000;
      expect(await status(body(id, s))).toBe(end);
      expect([rows(h, "SELECT * FROM ask_find"), rows(h, "SELECT * FROM ask_find_link")]).toEqual(
        before,
      );
    });
  });

  it.each([
    ["삭제", "UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z'"],
    ["잠금", "UPDATE ask_question SET red_lock = 1"],
    [
      "위기 답",
      `UPDATE ask_answer SET answer_json = json_set(answer_json, '$.crisis', json('["self"]'))`,
    ],
  ])("%s 뒤의 보고는 409 closed, 있던 행은 닫고 없으면 만들지 않는다", async (_name, change) => {
    const withRow = await question();
    await report(body(withRow, "searching"));
    const without = await question();
    sql(change);
    for (const id of [withRow, without]) {
      const res = await report(body(id, "found"));
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "closed" });
    }
    expect(rows(h, "SELECT question_id, status FROM ask_find")).toEqual([
      { question_id: withRow, status: "closed" },
    ]);
    expect((await detail(withRow)).find ?? null).toBeNull();
  });

  it("낱말 판정이 애매함(unclear)뿐이면 막지 않는다(A6)", async () => {
    const id = await question();
    sql(
      `UPDATE ask_answer SET answer_json = json_set(answer_json, '$.crisis', json('["unclear"]'))`,
    );
    expect(await status(body(id, "searching"))).toBe("searching");
  });

  it("없는 턴 번호는 409", async () => {
    const id = await question();
    expect((await report(body(id, "searching", { turnId: 77 }))).status).toBe(409);
  });

  it.each(["research_ui", "research_show_unconfirmed"])(
    "설정 %s 가 꺼지면 enabled:false 이고 행이 없다",
    async (key) => {
      const id = await question();
      sql("INSERT OR REPLACE INTO app_setting (key, value) VALUES (?, '0')", key);
      expect(await (await report(body(id, "found"))).json()).toEqual({ enabled: false });
      expect(rows(h, "SELECT * FROM ask_find")).toEqual([]);
      expect((await detail(id)).find).toBeNull();
    },
  );

  it("모양이 틀리면 422, 토큰이 없으면 401", async () => {
    const id = await question();
    expect((await report(body(id, "searching", { sources: [source(KDCA)] }))).status).toBe(422);
    expect(
      (await workerCall(h, "POST", "/api/worker/ask/find", body(id, "searching"), null)).status,
    ).toBe(401);
  });
});

describe("상세의 find(A4·A5·A16)", () => {
  it("찾기 보고(T-K4)는 첫 답의 homeAsk 를 지우지 않는다(T-K8)", async () => {
    const id = await question(false);
    await workerCall(h, "POST", "/api/worker/ask/claim");
    const homeAsk = "「합성 이정표」: 알림장에는 이 모습이 안 적혀 있어요. 집에서는 어떤가요?";
    const uploaded = await workerCall(
      h,
      "POST",
      `/api/worker/ask/${String(id)}/answer`,
      workerAnswerBody(5, { homeAsk }),
    );
    expect(uploaded.status).toBe(200);
    const stored = rows(h, "SELECT answer_json FROM ask_answer");
    for (const s of ["searching", "found"] as const) await report(body(id, s));
    expect(rows(h, "SELECT answer_json FROM ask_answer")).toEqual(stored);
    expect((await detail(id)).answer).toMatchObject({ answer: { homeAsk } });
  });

  it("found 는 링크와 정한 글을 보이고 답은 바뀌지 않는다", async () => {
    const id = await question();
    const before = (await detail(id)).answer;
    await report(body(id, "found"));
    const d = await detail(id);
    expect(d.find).toMatchObject({
      status: "found",
      line: "자료를 찾았어요",
      missing: `아직 확인하지 못했어요: ${GAP_KINDS[1]}`,
      links: [{ url: KDCA, tag: "관리자가 아직 읽지 않은 자료" }],
      places: null,
      ask: null,
    });
    expect(d.answer).toEqual(before);
    expect(rows(h, "SELECT research_id, quotes FROM evidence_found")).toEqual([
      { research_id: 0, quotes: JSON.stringify(["합성 인용 문장이에요."]) },
    ]);
  });

  it("「다」 출처는 서버에도 인용이 남지 않고 링크는 보인다. 뒤에 인용이 오면 채운다", async () => {
    const id = await question();
    await report(body(id, "found", { sources: [source(AAP)] }));
    expect((await detail(id)).find?.links).toMatchObject([{ url: AAP }]);
    expect(rows(h, "SELECT * FROM evidence_found WHERE quotes <> '[]'")).toEqual([]);

    // 링크만 먼저 저장된 (url, 종류)에 인용이 오면 채워진다
    sql(
      `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, status, fetched_at, created_at)
       VALUES (0, ?, '합성 제목', '합성 기관', 'feeding', ?, '[]', 'unconfirmed', 'x', 'x')`,
      KDCA,
      GAP_KINDS[1],
    );
    const other = await question();
    await report(body(other, "found"));
    expect(rows(h, `SELECT quotes FROM evidence_found WHERE url = '${KDCA}'`)).toEqual([
      { quotes: JSON.stringify(["합성 인용 문장이에요."]) },
    ]);
  });

  it("none: 열어 본 글과 물어볼 곳. 링크가 없으면 찾아본 곳", async () => {
    const id = await question();
    await report(
      body(id, "none", { sources: [source(CDC, { kind: "seen", quotes: [] })], places: [] }),
    );
    expect((await detail(id)).find).toMatchObject({
      line: "이 기관들에서 찾았지만 바로 쓸 자료가 없었어요",
      links: [{ url: CDC, tag: "열어 본 글" }],
      places: null,
      ask: "영유아 검진을 받는 소아청소년과나 가까운 육아종합지원센터에 물어봐요",
    });
    const empty = await question();
    await report(body(empty, "none", { places: ["cdc.gov", "evil.example.test"] }));
    expect((await detail(empty)).find).toMatchObject({ places: "찾아본 곳: cdc.gov" });
  });

  it("허용 목록 밖 주소만 온 found 는 none 이 된다", async () => {
    const id = await question();
    const sources = [source("https://evil.example.test/a-page")];
    expect(await status(body(id, "found", { sources }))).toBe("none");
  });

  it("버린 자료는 빠지고, found 가 다 버려지면 none 글", async () => {
    const id = await question();
    await report(body(id, "found"));
    sql("UPDATE evidence_found SET status = 'discarded'");
    expect((await detail(id)).find).toMatchObject({ status: "none", links: [] });
  });

  it("deferred·failed 글, 15분 넘은 searching 은 failed", async () => {
    const a = await question();
    await report(body(a, "deferred"));
    expect((await detail(a)).find?.line).toBe(
      "오늘은 더 찾지 못해요. 적어 두었다가 찾으면 알려 드릴게요",
    );
    const b = await question();
    await report(body(b, "searching"));
    expect((await detail(b)).find?.line).toBe("아는 것부터 답하고, 없는 자료는 찾고 있어요");
    h.clock.t += 15 * 60_000 + 1;
    expect((await detail(b)).find).toMatchObject({
      status: "failed",
      line: "자료를 찾다가 멈췄어요",
    });
  });

  it("목록: 미뤘다가 찾은 것은 7일 동안 알린다(A7)", async () => {
    const id = await question();
    await report(body(id, "found", { code: "later" }));
    const list = async () =>
      (await (await sessionCall(h, cookie, "GET", "/api/ask")).json<{ items: object[] }>())
        .items[0];
    expect(await list()).toMatchObject({ note: "자료를 찾았어요" });
    h.clock.t += 7 * 86_400_000 + 1;
    cookie = cookieFrom(await h.login(TEST_PIN));
    expect(await list()).not.toHaveProperty("note");
  });
});

describe("의견의 판(A17)", () => {
  it("1판 화면에서 보낸 의견은 2판이 게시된 뒤에 와도 1판으로 적는다", async () => {
    const id = await question();
    sql(
      `INSERT INTO ask_answer_history (question_id, version, level, answer_json, review_score, model, total_ms, created_at)
       SELECT question_id, 1, level, answer_json, review_score, model, total_ms, created_at FROM ask_answer`,
    );
    const path = `/api/ask/${String(id)}`;
    await sessionCall(h, cookie, "POST", `${path}/feedback`, {
      by: "엄마",
      note: "효과 없었어요",
      version: 1,
    });
    await sessionCall(h, cookie, "PUT", `${path}/vote`, { by: "아빠", helpful: false, version: 1 });
    expect(rows(h, "SELECT version FROM ask_opinion_version")).toEqual([
      { version: 1 },
      { version: 1 },
    ]);
  });

  const history = async () =>
    (
      await (
        await workerCall(h, "GET", "/api/worker/ask/history")
      ).json<{
        items: {
          version?: number;
          versions?: { version: number }[];
          votes: { version?: number }[];
          notes: { version?: number }[];
        }[];
      }>()
    ).items[0];

  it("1판에 남긴 의견은 다시 답한 뒤에도 1판의 할 일과 함께 간다. 표를 지우면 판 행도 없다", async () => {
    const id = await question();
    const path = `/api/ask/${String(id)}`;
    await sessionCall(h, cookie, "POST", `${path}/feedback`, {
      by: "엄마",
      note: "효과 없었어요",
    });
    await sessionCall(h, cookie, "PUT", `${path}/vote`, { by: "아빠", helpful: true });
    // 다시 답하지 않았으면 판을 싣지 않는다
    expect((await history())?.version).toBeUndefined();
    sql(
      `INSERT INTO ask_answer_history (question_id, version, level, answer_json, review_score, model, total_ms, created_at)
       SELECT question_id, 1, level, answer_json, review_score, model, total_ms, created_at FROM ask_answer`,
    );
    const item = await history();
    expect(item).toMatchObject({
      version: 2,
      versions: [{ version: 1 }],
      votes: [{ version: 1 }],
      notes: [{ version: 1 }],
    });

    // 지금 판보다 큰 값은 지금 판으로 적는다
    await sessionCall(h, cookie, "PUT", `${path}/vote`, {
      by: "아빠",
      helpful: true,
      version: 9,
    });
    expect(rows(h, "SELECT version FROM ask_opinion_version WHERE kind = 'vote'")).toEqual([
      { version: 2 },
    ]);
    await sessionCall(h, cookie, "PUT", `${path}/vote`, { by: "아빠", helpful: null });
    expect(rows(h, "SELECT * FROM ask_opinion_version WHERE kind = 'vote'")).toEqual([]);
  });
});
