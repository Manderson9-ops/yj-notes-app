// 찾기·고쳐 쓰기·자료 보이기를 닫는 조건(docs/11 §3-9·§3-10·§3-12): 부모 위기 턴과 10단계 답. 합성 문장만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAP_KINDS, type FindReport } from "../../shared/research-schema";
import {
  rows,
  sessionCall,
  syntheticAnswer,
  syntheticFollowup,
  workerAnswerBody,
  workerCall,
  workerReplyBody,
} from "../test-utils/ask";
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
const CRISIS_TEXT = "육아가 너무 힘들어서 사라지고 싶어요";
const NOW = "2030-01-01T00:00:00.000Z";

async function ask(text = "합성 질문 본문"): Promise<number> {
  h.clock.t += 1000;
  const res = await sessionCall(h, cookie, "POST", "/api/ask", { body: text, askedBy: "엄마" });
  return (await res.json<{ id: number }>()).id;
}

async function answered(id: number, level = 5): Promise<void> {
  expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
  const path = `/api/worker/ask/${String(id)}/answer`;
  expect((await workerCall(h, "POST", path, workerAnswerBody(level))).status).toBe(200);
}

const report = (qid: number, status: FindReport["status"], over: Partial<FindReport> = {}) =>
  workerCall(h, "POST", "/api/worker/ask/find", {
    questionId: qid,
    turnId: 0,
    status,
    code: "ok",
    domain: "feeding",
    missing: [GAP_KINDS[1]],
    places: [],
    sources:
      status === "found"
        ? [
            {
              kind: "usable",
              url: "https://www.cdc.gov/synthetic/food",
              title: "합성 안내문",
              org: "합성 보건 기관",
              gapKind: GAP_KINDS[1],
              quotes: ["합성 인용 문장이에요."],
              summary: null,
              fetchedAt: NOW,
              useClass: "가",
            },
          ]
        : [],
    ...(status === "found" ? { revise: "yes" } : {}),
    ...over,
  });

async function ready(): Promise<number> {
  const id = await ask();
  await answered(id);
  await report(id, "found");
  return id;
}

/** 후속 글에 위기 짧은 답까지 올린다. */
async function crisisTurn(id: number): Promise<void> {
  const res = await sessionCall(h, cookie, "POST", `/api/ask/${String(id)}/turn`, {
    body: CRISIS_TEXT,
    askedBy: "엄마",
  });
  const { id: tid } = await res.json<{ id: number }>();
  expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
  const reply = workerReplyBody({ reply: syntheticFollowup({ crisis: ["self"] }) });
  const path = `/api/worker/ask/turn/${String(tid)}/reply`;
  expect((await workerCall(h, "POST", path, reply)).status).toBe(200);
}

/** 짧은 답 없이 글만 있는 턴(실패했거나 아직 안 집힘). */
const rawTurn = (qid: number, body: string, status = "failed") =>
  sql(
    `INSERT INTO ask_turn (question_id, seq, kind, asked_by, body, status, created_at, updated_at)
     VALUES (?, 1, 'followup', '엄마', ?, ?, '${NOW}', '${NOW}')`,
    qid,
    body,
    status,
  );

interface Claim {
  id: number;
  attempts: number;
}
const reviseClaim = () => workerCall(h, "POST", "/api/worker/ask/revise/claim");
const claim = async (): Promise<Claim> => (await reviseClaim()).json<Claim>();
const REF = "합성 기관 · 합성 안내문";
const revised = (c: Claim) => {
  const first = syntheticAnswer(5);
  return workerCall(h, "POST", `/api/worker/ask/revise/${String(c.id)}/finish`, {
    attempts: c.attempts,
    result: "revised",
    code: "ok",
    answer: {
      ...first,
      tryNow: [...first.tryNow.slice(0, 1), { action: "새 음식은 조금씩 올려 줘요", basis: REF }],
      evidence: [...first.evidence, { ref: REF, point: "확인 전 자료 합성 문장" }],
    },
    model: "opus-synthetic",
    workMs: 1000,
    sources: [
      {
        ref: REF,
        org: "합성 기관",
        url: "https://www.cdc.gov/synthetic/food",
        grade: "가",
        use: "basis",
        quote: null,
      },
    ],
    holds: [],
  });
};
const reviseRow = () =>
  rows<{ status: string; code: string }>(h, "SELECT status, code FROM ask_revise");
const history = () => rows(h, "SELECT version FROM ask_answer_history");
const detail = async (id: number) =>
  (await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`)).json<{
    find: unknown;
    research: unknown;
  }>();
const listNote = async (id: number) => {
  const res = await sessionCall(h, cookie, "GET", "/api/ask");
  const { items } = await res.json<{ items: { id: number; note?: string }[] }>();
  return items.find((i) => i.id === id)?.note;
};

describe("부모 위기 턴이 있으면 첫 답의 찾기·고쳐 쓰기를 닫는다", () => {
  it("㉠ 찾기가 found 인 뒤의 위기 후속: 집지 않고 닫으며 이력이 늘지 않는다", async () => {
    const id = await ready();
    await crisisTurn(id);
    expect((await reviseClaim()).status).toBe(204);
    expect(reviseRow()).toEqual([{ status: "kept", code: "closed" }]);
    expect(history()).toEqual([]);
    expect((await detail(id)).find).toBeNull();
    expect((await report(id, "check")).status).toBe(409);
  });

  it("㉡ deferred → 위기 턴 → 24시간 뒤의 보고는 closed", async () => {
    const id = await ask();
    await answered(id);
    await report(id, "deferred");
    await crisisTurn(id);
    h.clock.t += 24 * 60 * 60_000;
    expect((await report(id, "check")).status).toBe(409);
    expect((await report(id, "found")).status).toBe(409);
    expect(rows(h, "SELECT status FROM ask_find")).toEqual([{ status: "closed" }]);
    expect(rows(h, "SELECT * FROM ask_revise")).toEqual([]);
  });

  it.each([
    ["짧은 답이 올라온 위기 턴", async (id: number) => crisisTurn(id)],
    [
      "글만 위기인 대기 턴",
      (id: number) => Promise.resolve(void rawTurn(id, CRISIS_TEXT, "pending")),
    ],
  ])("finish 직전에 %s 이 끼면 closed 이고 답은 그대로", async (_n, add) => {
    const id = await ready();
    const c = await claim();
    await add(id);
    const res = await revised(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "closed" });
    expect(history()).toEqual([]);
    expect(reviseRow()).toEqual([{ status: "kept", code: "closed" }]);
  });

  it("검사와 표시 문장 사이에 낀 턴이 있으면 올리지 않는다", async () => {
    const id = await ready();
    const c = await claim();
    const batch = h.env.DB.batch.bind(h.env.DB);
    vi.spyOn(h.env.DB, "batch").mockImplementationOnce((statements) => {
      rawTurn(id, CRISIS_TEXT, "pending");
      return batch(statements);
    });
    expect((await revised(c)).status).toBe(409);
    expect(history()).toEqual([]);
  });

  it("끼어든 턴이 없으면 그대로 올라간다", async () => {
    await ready();
    const res = await revised(await claim());
    expect(res.status).toBe(200);
    expect(history()).toHaveLength(1);
  });

  it("진행 보고도 closed", async () => {
    const id = await ready();
    const c = await claim();
    rawTurn(id, CRISIS_TEXT, "pending");
    const res = await workerCall(h, "POST", `/api/worker/ask/revise/${String(c.id)}/progress`, {
      attempts: c.attempts,
    });
    expect(res.status).toBe(409);
  });

  it("짧은 답이 없는 실패 턴도 글의 낱말로 닫는다(화면·보고·고쳐 쓰기·목록)", async () => {
    const id = await ask();
    await answered(id);
    await report(id, "found", { code: "later" });
    expect(await listNote(id)).toBeDefined();
    expect((await detail(id)).find).not.toBeNull();
    rawTurn(id, CRISIS_TEXT);
    expect((await detail(id)).find).toBeNull();
    expect(await listNote(id)).toBeUndefined();
    expect((await report(id, "check")).status).toBe(409);
    expect((await reviseClaim()).status).toBe(204);
  });

  it("목록 알림은 질문이 늘어도 조회 수가 같다", async () => {
    const later = async () => {
      const id = await ask();
      await answered(id);
      await report(id, "found", { code: "later" });
      return id;
    };
    const count = async () => {
      const spy = vi.spyOn(h.env.DB, "prepare");
      await sessionCall(h, cookie, "GET", "/api/ask");
      const n = spy.mock.calls.length;
      spy.mockRestore();
      return n;
    };
    const first = await later();
    const one = await count();
    await later();
    const third = await later();
    expect(await count()).toBe(one);
    rawTurn(third, CRISIS_TEXT);
    expect(await listNote(third)).toBeUndefined();
    expect(await listNote(first)).toBeDefined();
  });

  it.each(["아이가 밥을 안 먹어요", "아빠한테 장난감으로 맞았어요", "아이가 죽고 싶다고 말해요"])(
    "위기가 아니거나 애매한 턴은 닫지 않는다: %s",
    async (text) => {
      const id = await ready();
      rawTurn(id, text);
      expect((await detail(id)).find).not.toBeNull();
      expect((await report(id, "check")).status).toBe(200);
      expect((await reviseClaim()).status).toBe(200);
    },
  );

  it("지워진 위기 턴은 세지 않는다", async () => {
    const id = await ready();
    rawTurn(id, CRISIS_TEXT);
    sql(`UPDATE ask_turn SET deleted_at = '${NOW}'`);
    expect((await report(id, "check")).status).toBe(200);
  });

  it("「양육 질문으로 답 받기」 뒤: 원 질문 글의 낱말은 세지 않고, 위기 턴은 계속 닫는다", async () => {
    const id = await ask(CRISIS_TEXT);
    await answered(id);
    rawTurn(id, "", "done");
    sql("UPDATE ask_turn SET kind = 'reask', reask_reason = '양육 질문으로 답 받기'");
    await report(id, "found");
    expect((await detail(id)).find).not.toBeNull();
    sql(`UPDATE ask_turn SET body = ?`, CRISIS_TEXT);
    expect((await detail(id)).find).toBeNull();
    expect((await report(id, "check")).status).toBe(409);
  });
});

describe("모델이 10단계로 올린 답은 위급 잠금처럼 자료를 다루지 않는다", () => {
  const TEXT = "아이가 아침부터 기운이 없어요";

  it("찾기 보고는 closed 이고 자료 줄·자료 찾기 구획이 없다", async () => {
    const id = await ask(TEXT);
    await answered(id, 10);
    expect(rows(h, "SELECT red_lock, red_flag FROM ask_question")).toEqual([
      { red_lock: 0, red_flag: 0 },
    ]);
    expect((await report(id, "check")).status).toBe(409);
    expect((await report(id, "found")).status).toBe(409);
    expect(rows(h, "SELECT * FROM ask_find")).toEqual([]);
    expect(await detail(id)).toMatchObject({ find: null, research: null });
    const res = await sessionCall(h, cookie, "POST", `/api/ask/${String(id)}/research`, {});
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "redflag_level" });
    expect(rows(h, "SELECT * FROM ask_research")).toEqual([]);
  });

  it("답보다 먼저 온 찾기 결과도 10단계 답 뒤에는 보이지 않고 목록 알림이 없다", async () => {
    const id = await ask(TEXT);
    await report(id, "found", { code: "later" });
    expect((await detail(id)).find).not.toBeNull();
    await answered(id, 10);
    expect((await detail(id)).find).toBeNull();
    expect(await listNote(id)).toBeUndefined();
  });

  it("9단계 답은 그대로 보이고 요청도 받는다", async () => {
    const id = await ask();
    await answered(id, 9);
    await report(id, "found");
    const d = await detail(id);
    expect(d.find).not.toBeNull();
    expect(d.research).not.toBeNull();
    const res = await sessionCall(h, cookie, "POST", `/api/ask/${String(id)}/research`, {});
    expect(res.status).toBe(201);
  });
});
