// 찾은 자료로 답 고치기 서버 시험(T-K5 수용 기준 A2·A8·A10·A11·A12, 상세·목록). 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NHS_LICENSE } from "../../shared/research-hosts";
import { GAP_KINDS, type FindReport } from "../../shared/research-schema";
import { CDC_LICENSE } from "../../shared/source-quote";
import {
  rows,
  sessionCall,
  syntheticAnswer,
  workerAnswerBody,
  workerCall,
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
const one = (s: string): unknown => rows(h, s)[0];

const URL_A = "https://www.cdc.gov/synthetic/food";
const URL_NHS = "https://www.nhs.uk/synthetic/food";
const REF = "합성 보건 기관 · 합성 안내문";
const NEW_ACTION = "새 음식은 한 번에 하나만 조금 올려 줘요";
const FIRST = syntheticAnswer(5);

const report = (qid: number, over: Partial<FindReport> = {}) =>
  workerCall(h, "POST", "/api/worker/ask/find", {
    questionId: qid,
    turnId: 0,
    status: "found",
    code: "ok",
    domain: "feeding",
    missing: [GAP_KINDS[1]],
    places: [],
    sources: [
      {
        kind: "usable",
        url: URL_A,
        title: "합성 안내문",
        org: "합성 보건 기관",
        gapKind: GAP_KINDS[1],
        quotes: ["합성 인용 문장이에요."],
        summary: null,
        fetchedAt: "2030-01-01T00:00:00.000Z",
        useClass: "가",
      },
    ],
    revise: "yes",
    ...over,
  });

async function ask(): Promise<number> {
  h.clock.t += 1000;
  const res = await sessionCall(h, cookie, "POST", "/api/ask", {
    body: "합성 질문 본문",
    askedBy: "엄마",
  });
  return (await res.json<{ id: number }>()).id;
}

async function answered(id: number, level = 5): Promise<void> {
  expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
  const res = await workerCall(
    h,
    "POST",
    `/api/worker/ask/${String(id)}/answer`,
    workerAnswerBody(level),
  );
  expect(res.status).toBe(200);
}

/** 답이 있고 고쳐 쓰기가 기다리는 질문. */
async function ready(level = 5): Promise<number> {
  const id = await ask();
  await answered(id, level);
  await report(id);
  return id;
}

interface Claim {
  id: number;
  attempts: number;
  questionId: number;
  turnId: number;
  baseVersion: number;
}
const claimRaw = () => workerCall(h, "POST", "/api/worker/ask/revise/claim");
async function claim(): Promise<Claim> {
  const res = await claimRaw();
  expect(res.status).toBe(200);
  return res.json<Claim>();
}

const revisedAnswer = {
  ...FIRST,
  tryNow: [...FIRST.tryNow.slice(0, 1), { action: NEW_ACTION, basis: REF }],
  evidence: [...FIRST.evidence, { ref: REF, point: "확인 전 자료: 하나씩 권하라고 해요" }],
};
const SOURCE = {
  ref: REF,
  org: "합성 보건 기관",
  url: URL_A,
  grade: "가",
  use: "basis",
  quote: null,
};
const sources = [SOURCE];
const finishBody = (c: Claim, over: Record<string, unknown> = {}) => ({
  attempts: c.attempts,
  result: "revised",
  code: "ok",
  answer: revisedAnswer,
  model: "opus-synthetic",
  workMs: 1000,
  sources,
  holds: [],
  ...over,
});
const finish = (c: Claim, over: Record<string, unknown> = {}) =>
  workerCall(h, "POST", `/api/worker/ask/revise/${String(c.id)}/finish`, finishBody(c, over));
const progress = (c: Claim) =>
  workerCall(h, "POST", `/api/worker/ask/revise/${String(c.id)}/progress`, {
    attempts: c.attempts,
  });

const row = () =>
  one("SELECT status, code, attempts, version FROM ask_revise") as {
    status: string;
    code: string | null;
    attempts: number;
    version: number | null;
  };
const history = () => rows<{ version: number }>(h, "SELECT version FROM ask_answer_history");
const current = () =>
  one("SELECT answer_json, review_score, level FROM ask_answer") as {
    answer_json: string;
    review_score: number;
    level: number;
  };

interface Detail {
  find: { status: string; line: string; missing: string | null; ask: string | null } | null;
  revisions: {
    version: number;
    afterTurnId: number | null;
    lines: string[];
    changed: string[];
    sources: { ref: string; tag: string; url: string; quote: string | null }[];
  }[];
  cardUpdates: { used: number };
}
const detail = async (id: number): Promise<Detail> =>
  (await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`)).json();

describe("만들기와 집기", () => {
  it("found + revise:yes 는 waiting 한 행, 다시 보고해도 하나", async () => {
    const id = await ready();
    await report(id);
    expect(rows(h, "SELECT status, code FROM ask_revise")).toEqual([
      { status: "waiting", code: null },
    ]);
  });

  it("revise:no 는 kept not_usable 이라 집히지 않는다", async () => {
    const id = await ask();
    await answered(id);
    await report(id, { revise: "no" });
    expect(row()).toMatchObject({ status: "kept", code: "not_usable" });
    expect((await claimRaw()).status).toBe(204);
    const d = await detail(id);
    expect(d.find).toMatchObject({ status: "none" });
    expect(d.find?.ask).not.toBeNull();
  });

  it("revise 칸이 없으면(꺼짐) 행을 만들지 않는다", async () => {
    const id = await ask();
    await answered(id);
    await report(id, { revise: undefined });
    expect(rows(h, "SELECT * FROM ask_revise")).toEqual([]);
    expect((await claimRaw()).status).toBe(204);
  });

  it("첫 답이 없으면 기다리고, 게시된 뒤 집힌다. 첫 답 전 화면은 찾았어요 그대로", async () => {
    const id = await ask();
    await report(id);
    expect((await claimRaw()).status).toBe(204);
    expect((await detail(id)).find?.status).toBe("found");
    await answered(id);
    const c = await claim();
    expect(c).toMatchObject({ questionId: id, turnId: 0, attempts: 1, baseVersion: 1 });
  });

  it("활성 턴이 있으면 집지 않고 끝난 뒤 집는다(A13)", async () => {
    const id = await ready();
    sql(
      `INSERT INTO ask_turn (question_id, seq, kind, asked_by, body, status, created_at, updated_at)
       VALUES (?, 1, 'followup', '엄마', '합성 덧붙임', 'pending', '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
      id,
    );
    expect((await claimRaw()).status).toBe(204);
    sql("UPDATE ask_turn SET status = 'done'");
    expect((await claim()).questionId).toBe(id);
  });

  it("Bearer 없이는 401", async () => {
    const res = await workerCall(h, "POST", "/api/worker/ask/revise/claim", undefined, null);
    expect(res.status).toBe(401);
  });

  it("10단계 답은 kept closed 가 되고 집히지 않는다(A12)", async () => {
    await ready();
    sql("UPDATE ask_answer SET level = 10");
    expect((await claimRaw()).status).toBe(204);
    expect(row()).toMatchObject({ status: "kept", code: "closed", attempts: 0 });
  });

  it.each([
    ["위급 잠금", "UPDATE ask_question SET red_lock = 1"],
    ["위급 표시", "UPDATE ask_question SET red_flag = 1"],
    ["삭제", "UPDATE ask_question SET deleted_at = '2030-01-01T00:00:00.000Z'"],
    [
      "부모 위기",
      "UPDATE ask_answer SET answer_json = json_set(answer_json, '$.crisis', json('[\"self_harm\"]'))",
    ],
  ])("%s 질문은 집지도 올리지도 않는다(A12)", async (_n, statement) => {
    await ready();
    const c = await claim();
    sql(statement);
    const res = await finish(c);
    expect(res.status).toBe(409);
    expect((await res.json<{ code: string }>()).code).toBe("closed");
    expect(row()).toMatchObject({ status: "kept", code: "closed" });
    expect(history()).toEqual([]);
    expect((await claimRaw()).status).toBe(204);
  });
});

describe("올리기 전이(A11)", () => {
  it("성공: 이력 +1, 새 답, done, 보류가 함께. 검토 점수와 카드 갱신 횟수는 그대로", async () => {
    const id = await ready();
    const c = await claim();
    expect((await detail(id)).find).toMatchObject({
      status: "revising",
      line: "자료를 찾아 답을 고치고 있어요",
    });
    expect((await progress(c)).status).toBe(204);
    const res = await finish(c, { holds: [{ url: URL_A, code: "conflict" }] });
    expect(res.status).toBe(200);
    expect(history()).toEqual([{ version: 1 }]);
    expect(JSON.parse(current().answer_json)).toEqual(revisedAnswer);
    expect(current().review_score).toBe(9.6);
    expect(row()).toMatchObject({ status: "done", version: 2, attempts: 1 });
    expect(rows(h, "SELECT code FROM evidence_hold")).toEqual([{ code: "conflict" }]);
    const d = await detail(id);
    expect(d.cardUpdates.used).toBe(0);
    expect(d.find).toMatchObject({ status: "found", missing: null });
    expect(d.revisions).toEqual([
      {
        version: 2,
        afterTurnId: null,
        lines: ["할 일이 바뀌었어요"],
        changed: [NEW_ACTION],
        sources: [
          {
            ref: REF,
            tag: "관리자가 확인하지 않은 자료 · 합성 보건 기관",
            url: URL_A,
            quote: null,
          },
        ],
      },
    ]);
  });

  it("두 번 올려도 이력은 하나", async () => {
    await ready();
    const c = await claim();
    expect((await finish(c)).status).toBe(200);
    expect((await finish(c)).status).toBe(409);
    expect(history()).toHaveLength(1);
  });

  it("claim 뒤 카드가 한 번 바뀌면 409 stale, 답 그대로, 시도를 돌려준다", async () => {
    await ready();
    const c = await claim();
    sql(
      `INSERT INTO ask_answer_history (question_id, version, level, answer_json, review_score, model, total_ms, created_at)
       SELECT question_id, 1, level, answer_json, review_score, model, total_ms, created_at FROM ask_answer`,
    );
    const before = current().answer_json;
    const res = await finish(c, { holds: [{ url: URL_A, code: "conflict" }] });
    expect(res.status).toBe(409);
    expect((await res.json<{ code: string }>()).code).toBe("stale");
    expect(current().answer_json).toBe(before);
    expect(history()).toHaveLength(1);
    expect(rows(h, "SELECT * FROM evidence_hold")).toEqual([]);
    expect(row()).toMatchObject({ status: "waiting", code: "stale", attempts: 0, version: null });
  });

  it("처리 중인 턴이 있으면 stale 세 번 뒤에도 집을 수 있고, 잡히지 않은 pending 은 막지 않는다", async () => {
    const id = await ready();
    const turn = (status: string) =>
      sql(
        `INSERT INTO ask_turn (question_id, seq, kind, asked_by, body, status, created_at, updated_at)
         VALUES (?, 1, 'followup', '엄마', '합성 덧붙임', ?, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
        id,
        status,
      );
    let c = await claim();
    turn("claimed");
    for (let i = 0; i < 3; i++) {
      expect((await finish(c)).status).toBe(409);
      sql("UPDATE ask_turn SET status = 'done'");
      c = await claim();
      expect(c.attempts).toBe(1);
      sql("UPDATE ask_turn SET status = 'claimed'");
    }
    sql("UPDATE ask_turn SET status = 'pending'");
    expect((await finish(c)).status).toBe(200);
  });

  it("리스가 지난 3번째 시도와 attempts=3 인 waiting 은 다음 claim 때 failed", async () => {
    await ready();
    sql("UPDATE ask_revise SET attempts = 3");
    expect((await claimRaw()).status).toBe(204);
    expect(row()).toMatchObject({ status: "failed", code: "attempts" });
  });

  it("failed 는 두 번까지 다시 기다리고 세 번째에 끝, release 는 시도를 돌려준다", async () => {
    const id = await ready();
    let c = await claim();
    await finish(c, { result: "release", code: "usage_limit", answer: undefined });
    expect(row()).toMatchObject({ status: "waiting", attempts: 0 });
    for (const status of ["waiting", "waiting", "failed"]) {
      c = await claim();
      await finish(c, { result: "failed", code: "timeout", answer: undefined });
      expect(row().status).toBe(status);
    }
    expect((await detail(id)).find?.status).toBe("found");
  });

  it("kept 는 판과 상관없이 보류를 넣고 닫는다", async () => {
    await ready();
    const c = await claim();
    const res = await finish(c, {
      result: "kept",
      code: "no_passed",
      answer: undefined,
      holds: [{ url: URL_A, code: "earlier_consult" }],
    });
    expect(res.status).toBe(200);
    expect(row()).toMatchObject({ status: "kept", code: "no_passed" });
    expect(rows(h, "SELECT code FROM evidence_hold")).toEqual([{ code: "earlier_consult" }]);
    expect(history()).toEqual([]);
  });

  it("30분 넘게 고치는 중이면 「자료를 찾았어요」", async () => {
    const id = await ready();
    h.clock.t += 31 * 60_000;
    expect((await detail(id)).find?.status).toBe("found");
  });

  it("정식 DB 를 못 읽어 쉬는 동안은 「고치는 중」으로 묶이지 않는다", async () => {
    const id = await ready();
    expect((await detail(id)).find?.status).toBe("revising");
    for (let i = 0; i < 4; i++) {
      const c = await claim();
      expect((await detail(id)).find?.status).toBe("revising");
      await finish(c, { result: "release", code: "knowledge", answer: undefined });
      expect((await detail(id)).find?.status).toBe("found");
      h.clock.t += 10 * 60_000;
    }
    expect((await finish(await claim())).status).toBe(200);
  });
});

describe("서버 검사(A2·A10)", () => {
  const bad: [string, Record<string, unknown>][] = [
    ["기록이 달라짐", { answer: { ...revisedAnswer, fromRecords: [] } }],
    ["단계가 낮아짐", { answer: { ...revisedAnswer, level: 4 } }],
    ["10단계", { answer: { ...revisedAnswer, level: 10 } }],
    [
      "모르는 ref",
      { answer: { ...revisedAnswer, tryNow: [{ action: NEW_ACTION, basis: "모르는 자료" }] } },
    ],
    ["brief 를 할 일에", { sources: [{ ...SOURCE, use: "brief" }] }],
    ["허용 밖 주소", { sources: [{ ...SOURCE, url: "https://example.test/a" }] }],
    ["답 없음", { answer: undefined }],
  ];
  it.each(bad)("%s 은 422 이고 답은 그대로", async (_n, over) => {
    await ready();
    const c = await claim();
    const before = current().answer_json;
    expect((await finish(c, over)).status).toBe(422);
    expect(current().answer_json).toBe(before);
    expect(history()).toEqual([]);
    expect(row()).toMatchObject({ status: "waiting", code: "invalid" });
  });

  it("단계를 올린 답은 받고 level 열도 바뀐다", async () => {
    await ready();
    const c = await claim();
    expect((await finish(c, { answer: { ...revisedAnswer, level: 6 } })).status).toBe(200);
    expect(current().level).toBe(6);
  });

  it("빈 곳만 채우면 「빈 부분을 채웠어요」, NHS 는 이용 조건 글을 꼬리표에 쓴다", async () => {
    const id = await ready();
    const c = await claim();
    await finish(c, {
      answer: { ...FIRST, limits: "합성 한계 글이에요." },
      sources: [{ ...SOURCE, url: URL_NHS, grade: "나", quote: "A synthetic quote." }],
    });
    const [r] = (await detail(id)).revisions;
    expect(r).toMatchObject({ lines: ["빈 부분을 채웠어요"], changed: [] });
    expect(r?.sources[0]).toMatchObject({
      tag: `관리자가 확인하지 않은 자료 · ${NHS_LICENSE}`,
      quote: "A synthetic quote.",
    });
  });
});

describe("보류와 관리자(A8)·목록 알림", () => {
  it("관리자 목록에 보류 문구가 보이고, 결정하면 사라진다", async () => {
    await ready();
    const c = await claim();
    await finish(c, { holds: [{ url: URL_A, code: "earlier_consult" }] });
    sql("UPDATE ask_revise SET updated_at = updated_at");
    const me = await (
      await sessionCall(h, cookie, "GET", "/api/research/me")
    ).json<{
      deviceTag: string;
    }>();
    sql("INSERT INTO app_setting (key, value) VALUES ('admin_device_tags', ?)", me.deviceTag);
    const list = async () =>
      (await sessionCall(h, cookie, "GET", "/api/research/found?status=unconfirmed")).json<{
        items: { id: number; hold?: string }[];
      }>();
    const [item] = (await list()).items;
    expect(item?.hold).toBe("보류: 더 이른 상담 신호예요");
    const res = await sessionCall(
      h,
      cookie,
      "POST",
      `/api/evidence-found/${String(item?.id)}/decision`,
      { decision: "confirm" },
    );
    expect(res.status).toBe(200);
    expect(rows(h, "SELECT * FROM evidence_hold")).toEqual([]);
    expect((await list()).items).toEqual([]);
  });

  it("미뤘다가 찾은 건의 목록 알림: 고치면 「답을 고쳤어요」, 그대로면 없음", async () => {
    await ready();
    sql("UPDATE ask_find SET code = 'later'");
    const note = async () =>
      (
        await (
          await sessionCall(h, cookie, "GET", "/api/ask")
        ).json<{
          items: { note?: string }[];
        }>()
      ).items[0]?.note;
    expect(await note()).toBe("자료를 찾았어요");
    const c = await claim();
    await finish(c);
    expect(await note()).toBe("답을 고쳤어요");
    sql("UPDATE ask_revise SET status = 'kept', code = 'no_passed'");
    expect(await note()).toBeUndefined();
  });
});

describe("검토 지적", () => {
  const URL_B = "https://www.cdc.gov/synthetic/second";
  const REF_B = "둘째 기관 · 둘째 안내문";

  it("두 번 고쳐도 앞 판 할 일의 출처가 남고, 쓰지 않는 출처는 이어받지 않는다", async () => {
    const id = await ready();
    expect((await finish(await claim())).status).toBe(200);
    sql(
      "INSERT INTO ask_revise (find_id, question_id, turn_id, created_at, updated_at) VALUES (999, ?, 0, '2030-01-01', '2030-01-01')",
      id,
    );
    const second = {
      ...revisedAnswer,
      tryNow: [
        { action: "둘째 자료의 할 일이에요", basis: REF_B },
        ...revisedAnswer.tryNow.slice(1, 2),
      ],
    };
    const c = await claim();
    const res = await finish(c, {
      answer: second,
      sources: [{ ...SOURCE, ref: REF_B, url: URL_B }],
    });
    expect(res.status).toBe(200);
    const d = await detail(id);
    expect(d.revisions.map((r) => r.sources.map((s) => s.url))).toEqual([[URL_A], [URL_A, URL_B]]);
  });

  it("지금 답의 위기 표시가 unclear 뿐이어도 집지 않고 닫는다", async () => {
    await ready();
    sql(
      "UPDATE ask_answer SET answer_json = json_set(answer_json, '$.crisis', json('[\"unclear\"]'))",
    );
    expect((await claimRaw()).status).toBe(204);
    expect(row()).toMatchObject({ status: "kept", code: "closed", attempts: 0 });
  });

  it("버린 자료로 올리면 409 이고 kept 로 닫으며 보류를 만들지 않는다", async () => {
    await ready();
    const c = await claim();
    sql("UPDATE evidence_found SET status = 'discarded'");
    const res = await finish(c, { holds: [{ url: URL_A, code: "conflict" }] });
    expect(res.status).toBe(409);
    expect(row()).toMatchObject({ status: "kept", code: "discarded" });
    expect(history()).toEqual([]);
    expect(rows(h, "SELECT * FROM evidence_hold")).toEqual([]);
  });

  it("claim 과 확인분 받기에 버린 주소를 싣는다(물을 때만)", async () => {
    await ready();
    sql("UPDATE evidence_found SET status = 'discarded'");
    const c = await (await claimRaw()).json<{ discarded: string[] }>();
    expect(c.discarded).toEqual([URL_A]);
    const asked = await workerCall(h, "GET", "/api/worker/research/approved?discarded=1");
    expect(await asked.json()).toMatchObject({ discarded: [URL_A] });
    const old = await workerCall(h, "GET", "/api/worker/research/approved");
    expect(await old.json()).not.toHaveProperty("discarded");
  });

  it("보류는 아직 정하지 않은 행에만 건다", async () => {
    await ready();
    const c = await claim();
    sql("UPDATE evidence_found SET status = 'confirmed'");
    await finish(c, {
      result: "kept",
      code: "no_passed",
      holds: [{ url: URL_A, code: "conflict" }],
    });
    expect(rows(h, "SELECT * FROM evidence_hold")).toEqual([]);
  });

  it.each([{ grade: "다" }, { url: "https://www.healthychildren.org/synthetic/food" }])(
    "「다」 자료를 use=basis 로 보내 할 일의 근거로 쓰면 422",
    async (over) => {
      await ready();
      const res = await finish(await claim(), { sources: [{ ...SOURCE, ...over }] });
      expect(res.status).toBe(422);
      expect(history()).toEqual([]);
    },
  );
});

describe("ref 겹침과 올라간 뒤 버린 자료", () => {
  const PLAIN_REF = "CDC · 안내문 1";
  const URL_B = "https://www.cdc.gov/synthetic/other";
  const source = (ref: string, url: string) => ({ ...SOURCE, ref, url, org: "CDC" });
  const answer = (...lines: [string, string][]) => ({
    ...FIRST,
    tryNow: lines.map(([action, basis]) => ({ action, basis })),
  });
  const rereport = (id: number) =>
    sql(
      `INSERT INTO ask_revise (find_id, question_id, status, created_at, updated_at)
       VALUES (999, ?, 'waiting', '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
      id,
    );
  /** 2판: URL_A 를 PLAIN_REF 로 넣고, 3판을 기다리는 상태. */
  async function twice(): Promise<{ id: number; c: Claim & { known: unknown } }> {
    const id = await ready();
    const first = await claim();
    expect(
      (
        await finish(first, {
          answer: answer(["앞 판 할 일", PLAIN_REF]),
          sources: [source(PLAIN_REF, URL_A)],
        })
      ).status,
    ).toBe(200);
    rereport(id);
    return { id, c: (await claim()) as Claim & { known: unknown } };
  }

  it("claim 은 앞 판의 ref·주소를 알리고, 같은 ref 에 다른 주소는 거절한다", async () => {
    const { c } = await twice();
    expect(c.known).toEqual([{ ref: PLAIN_REF, url: URL_A }]);
    const res = await finish(c, {
      answer: answer(["앞 판 할 일", PLAIN_REF], ["새 할 일", PLAIN_REF]),
      sources: [source(PLAIN_REF, URL_B)],
    });
    expect(res.status).toBe(422);
    expect(history()).toHaveLength(1);
  });

  it("제목이 같아진 두 주소도 번호를 붙이면 앞 판 링크가 남는다", async () => {
    const { id, c } = await twice();
    const next = `${PLAIN_REF} (2)`;
    const res = await finish(c, {
      answer: answer(["앞 판 할 일", PLAIN_REF], ["새 할 일", next]),
      sources: [source(next, URL_B)],
    });
    expect(res.status).toBe(200);
    const last = (await detail(id)).revisions.at(-1);
    expect(last?.sources.map((s) => [s.ref, s.url])).toEqual([
      [PLAIN_REF, URL_A],
      [next, URL_B],
    ]);
  });

  it("고친 뒤 가족이 다시 답변을 받으면 앞 판 출처를 이어받지 않는다", async () => {
    const id = await ready();
    await finish(await claim(), {
      answer: answer(["앞 판 할 일", PLAIN_REF]),
      sources: [source(PLAIN_REF, URL_A)],
    });
    // 다시 답변: 2판이 이력으로 가고, 새 답의 근거 줄이 같은 글자의 ref 를 다른 자료로 쓴다
    sql(
      `INSERT INTO ask_answer_history (question_id, version, level, answer_json, review_score, model, total_ms, created_at)
       SELECT question_id, 2, level, answer_json, review_score, model, total_ms, created_at FROM ask_answer`,
    );
    rereport(id);
    const c = (await claim()) as Claim & { known: unknown };
    expect(c.known).toEqual([]);
    const next = `${PLAIN_REF} (2)`;
    const res = await finish(c, {
      answer: answer(["다른 자료의 할 일", PLAIN_REF], ["새 할 일", next]),
      sources: [source(next, URL_B)],
    });
    expect(res.status).toBe(200);
    expect((await detail(id)).revisions.at(-1)?.sources.map((s) => s.ref)).toEqual([next]);
  });

  it("올라간 뒤 버리면 꼬리표를 바꾸고 링크·발췌를 숨기며, 이어받은 판도 같다", async () => {
    const { id, c } = await twice();
    const next = `${PLAIN_REF} (2)`;
    await finish(c, {
      answer: answer(["앞 판 할 일", PLAIN_REF], ["새 할 일", next]),
      sources: [source(next, URL_B)],
    });
    sql("UPDATE evidence_found SET status = 'discarded' WHERE url = ?", URL_A);
    const d = await detail(id);
    const hidden = { ref: PLAIN_REF, tag: "관리자가 뺀 자료", url: null, quote: null };
    expect(d.revisions[0]?.sources).toEqual([hidden]);
    expect(d.revisions[1]?.sources[0]).toEqual(hidden);
    expect(d.revisions[1]?.sources[1]?.url).toBe(URL_B);
    // 할 일 문장은 그대로다
    expect(current().answer_json).toContain("앞 판 할 일");
  });
});

describe("답의 출처(T-K6)", () => {
  const SOURCE = {
    ref: "E-SYN-1",
    mode: "excerpt" as const,
    status: "confirmed" as const,
    org: "합성 보건 기관",
    quote: "합성 인용 문장이에요.",
    quoteLang: "ko" as const,
    url: URL_A,
  };

  it("출처가 든 답은 올라가고, 버린 자료의 링크·발췌는 지금 답과 이전 답에서 숨긴다", async () => {
    const id = await ask();
    expect((await report(id)).status).toBe(200);
    expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
    const res = await workerCall(
      h,
      "POST",
      `/api/worker/ask/${String(id)}/answer`,
      workerAnswerBody(5, { sources: [SOURCE] }),
    );
    expect(res.status).toBe(200);
    sql(
      `INSERT INTO ask_answer_history (question_id, version, level, answer_json, created_at)
       SELECT question_id, 1, level, answer_json, created_at FROM ask_answer`,
    );
    interface Body {
      answer: { answer: { sources: unknown[] } };
      history: { answer: { sources: unknown[] } }[];
    }
    const get = async () =>
      (await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`)).json<Body>();
    sql("UPDATE evidence_found SET status = 'confirmed' WHERE url = ?", URL_A);
    expect((await get()).answer.answer.sources).toEqual([SOURCE]);
    sql("UPDATE evidence_found SET status = 'discarded' WHERE url = ?", URL_A);
    const after = await get();
    const hidden = { ref: "E-SYN-1", mode: "link", status: "confirmed", org: "관리자가 뺀 자료" };
    expect(after.answer.answer.sources).toEqual([hidden]);
    expect(after.history[0]?.answer.sources).toEqual([hidden]);
  });
});

describe("답의 출처는 응답을 만들 때 다시 본다(T-K6)", () => {
  const source = (status: "sealed" | "unconfirmed") => ({
    ref: REF,
    mode: "link" as const,
    status,
    org: "합성 보건 기관",
    url: URL_A,
  });
  async function uploaded(status: "sealed" | "unconfirmed"): Promise<number> {
    const id = await ask();
    expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
    const body = workerAnswerBody(5, { sources: [source(status)] });
    const res = await workerCall(h, "POST", `/api/worker/ask/${String(id)}/answer`, body);
    expect(res.status).toBe(200);
    await report(id);
    return id;
  }
  const shown = async (id: number) => {
    const res = await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`);
    const d = await res.json<{ answer: { answer: { sources: Record<string, unknown>[] } } }>();
    return d.answer.answer.sources[0];
  };
  const decide = (status: string) =>
    sql("UPDATE evidence_found SET status = ?1 WHERE url = ?2", status, URL_A);

  it("올린 뒤 관리자가 확인하면 「읽고 확인한 자료」, 거두면 「아직 확인하지 않은 자료」", async () => {
    const id = await uploaded("unconfirmed");
    expect(await shown(id)).toMatchObject({ status: "unconfirmed" });
    decide("confirmed");
    expect(await shown(id)).toMatchObject({ status: "confirmed", url: URL_A });
    decide("unconfirmed");
    expect(await shown(id)).toMatchObject({ status: "unconfirmed" });
  });

  it("같은 주소를 버려도 정식 DB 항목은 그대로다", async () => {
    const id = await uploaded("sealed");
    decide("discarded");
    expect(await shown(id)).toEqual(source("sealed"));
  });

  const upload = async (
    sources: NonNullable<Parameters<typeof workerAnswerBody>[1]>["sources"],
  ): Promise<number> => {
    const id = await ask();
    expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
    const body = workerAnswerBody(5, { sources });
    const res = await workerCall(h, "POST", `/api/worker/ask/${String(id)}/answer`, body);
    expect(res.status).toBe(200);
    await report(id);
    return id;
  };
  const allShown = async (id: number) => {
    const res = await sessionCall(h, cookie, "GET", `/api/ask/${String(id)}`);
    return (await res.json<{ answer: { answer: { sources: unknown[] } } }>()).answer.answer.sources;
  };

  it("같은 주소의 정식 DB 항목과 찾은 자료가 함께 있으면 버릴 때 찾은 자료만 숨긴다", async () => {
    const sealed = source("sealed");
    const id = await upload([sealed, { ...source("unconfirmed"), ref: "E-SYN-2" }]);
    decide("discarded");
    expect(await allShown(id)).toEqual([
      sealed,
      { ref: "E-SYN-2", mode: "link", status: "unconfirmed", org: "관리자가 뺀 자료" },
    ]);
  });

  const hideUnconfirmed = () =>
    sql(
      `INSERT INTO app_setting (key, value) VALUES ('research_show_unconfirmed', '0')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );

  it("「확인 전 자료 숨기기」를 켜면 확인 전 출처는 주소·제목·발췌 없이 링크 모양만 남는다", async () => {
    const sealed = source("sealed");
    const unconfirmed = {
      ...source("unconfirmed"),
      ref: "E-SYN-2",
      mode: "excerpt" as const,
      quote: "합성 인용 문장이에요.",
      quoteLang: "ko" as const,
    };
    const titled = { ref: "E-SYN-3", mode: "link" as const, status: "unconfirmed" as const };
    const noUrl = { ...titled, org: "합성 보건 기관", title: "합성 제목" };
    const id = await upload([sealed, unconfirmed, noUrl]);
    hideUnconfirmed();
    const bare = { mode: "link", status: "unconfirmed", org: "합성 보건 기관" };
    expect(await allShown(id)).toEqual([
      sealed,
      { ref: "E-SYN-2", ...bare },
      { ref: "E-SYN-3", ...bare },
    ]);
    // 관리자가 확인하면 다시 보인다
    decide("confirmed");
    expect((await allShown(id))[1]).toMatchObject({ status: "confirmed", url: URL_A });
  });

  it("「확인 전 자료 숨기기」는 고친 답의 출처에서도 확인 전 링크·발췌를 가린다", async () => {
    const id = await ready();
    expect((await finish(await claim())).status).toBe(200);
    const before = (await detail(id)).revisions[0]?.sources[0];
    expect(before?.url).toBe(URL_A);
    hideUnconfirmed();
    expect((await detail(id)).revisions[0]?.sources[0]).toEqual({
      ...before,
      url: null,
      quote: null,
    });
    sql("UPDATE evidence_found SET status = 'confirmed' WHERE url = ?", URL_A);
    expect((await detail(id)).revisions[0]?.sources[0]?.url).toBe(URL_A);
  });

  it("확인됨으로 올라온 자료도 지금 확인이 없으면 링크만 남는다", async () => {
    const id = await upload([
      {
        ...source("unconfirmed"),
        mode: "full",
        status: "confirmed",
        quote: "합성 인용 문장이에요.",
        quoteLang: "ko",
      },
    ]);
    // 상태는 확인 전으로 돌아가고, 조사 기록에 인용이 있어 내용은 되살린 것만 보인다
    expect(await allShown(id)).toEqual([revived]);
  });

  const QUOTE = "합성 인용 문장이에요.";
  const revived = {
    ...source("unconfirmed"),
    mode: "full",
    quote: QUOTE,
    quoteLang: "ko",
    license: CDC_LICENSE,
  };
  const seedFound = (
    url: string,
    o: {
      quotes?: string[];
      summary?: string | null;
      gap?: string;
      status?: string;
      fetched?: string;
    } = {},
  ) =>
    sql(
      `INSERT INTO evidence_found (research_id, url, title, org, domain, gap_kind, quotes, summary, status, fetched_at, created_at)
       VALUES (0, ?1, '합성 안내문', '합성 보건 기관', 'feeding', ?2, ?3, ?4, ?5, ?6, '2030-01-01T00:00:00.000Z')`,
      url,
      o.gap ?? GAP_KINDS[1],
      JSON.stringify(o.quotes ?? [QUOTE]),
      o.summary ?? null,
      o.status ?? "unconfirmed",
      o.fetched ?? "2030-01-01T00:00:00.000Z",
    );
  /** 링크만 저장된 옛 답 한 건을 올리고 지금 보이는 출처를 돌려준다. quote 는 그 답을 고칠 때 쓴 「나」 발췌다. */
  const linkShown = async (url: string, quote: string | null = null, mine = true) => {
    const link = { ...source("unconfirmed"), ref: "E-SYN-L", url };
    const id = await upload([link]);
    sql(
      `INSERT INTO ask_revise (find_id, question_id, status, version, change, sources, created_at, updated_at)
       VALUES (?1, ?2, 'done', 2, 'fill', ?3, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
      9000 + id,
      id,
      JSON.stringify([{ ref: link.ref, org: link.org, url, quote }]),
    );
    if (mine) {
      // 심어 둔 행을 이 질문의 조사가 저장한 것으로 만든다
      sql(
        "UPDATE evidence_found SET created_at = (SELECT updated_at FROM ask_find WHERE question_id = ?1) WHERE url = ?2",
        id,
        url,
      );
      sql("DELETE FROM ask_find_link");
      sql(
        `INSERT INTO ask_find_link (find_id, seq, kind, url, title, org, evidence_id)
         SELECT f.id, ROW_NUMBER() OVER (ORDER BY e.id), 'usable', e.url, e.title, e.org, e.id
         FROM ask_find f, evidence_found e WHERE f.question_id = ?1 AND e.url = ?2`,
        id,
        url,
      );
    }
    return { id, link, shown: (await allShown(id))[0] };
  };

  it("링크만 저장된 옛 답은 「가」 호스트면 요약·인용·이용 조건을 되살린다", async () => {
    const url = "https://www.nhs.uk/synthetic/old";
    seedFound(url, { quotes: ["Synthetic old quote."] });
    const { link, shown } = await linkShown(url);
    expect(shown).toEqual({
      ...link,
      mode: "full",
      quote: "Synthetic old quote.",
      quoteLang: "en",
      license: NHS_LICENSE,
    });
  });

  it("「가」를 확신할 수 없는 호스트는 요약이 없으면 발췌, 모두 있으면 요약까지", async () => {
    const url = "https://www.who.int/synthetic/a";
    seedFound(url, { quotes: ["다른 질문에서 저장한 옛 인용"] });
    const a = await linkShown(url, QUOTE);
    // 저장된 행의 옛 인용이 아니라 이 답을 고칠 때 쓴 발췌다
    expect(a.shown).toEqual({ ...a.link, mode: "excerpt", quote: QUOTE, quoteLang: "ko" });
    sql("UPDATE evidence_found SET summary = '합성 요약' WHERE url = ?", url);
    expect((await allShown(a.id))[0]).toMatchObject({ mode: "full" });
    seedFound(url, { gap: GAP_KINDS[2] });
    expect((await allShown(a.id))[0]).toMatchObject({ mode: "excerpt" });
  });

  it.each([
    ["「다」 호스트", "https://www.healthychildren.org/synthetic/b", [[QUOTE]]],
    ["인용이 빈 행", "https://www.who.int/synthetic/c", [[]]],
    ["행 없음", "https://www.who.int/synthetic/d", []],
    ["여러 행 가운데 하나가 빈 인용", "https://www.who.int/synthetic/e", [[QUOTE], []]],
    ["금지어가 든 인용뿐", "https://www.who.int/synthetic/f", [["발달 지연 합성 문장"]]],
  ])("%s 이면 링크 그대로다", async (_name, url, quotes) => {
    quotes.forEach((q, i) => seedFound(url, { quotes: q, gap: String(GAP_KINDS[i + 1]) }));
    const { link, shown } = await linkShown(url, quotes[0]?.[0] ?? null);
    expect(shown).toEqual(link);
  });

  it("등급을 모르는 옛 행, 고칠 때 「다」였던 글, 정식 자료와 달라 보류한 행은 링크 그대로다", async () => {
    const old = "https://www.who.int/synthetic/old-row";
    seedFound(old, { summary: "합성 요약", fetched: "2026-12-20T00:00:00.000Z" });
    const a = await linkShown(old, QUOTE);
    expect(a.shown).toEqual(a.link);
    const regraded = "https://www.who.int/synthetic/regraded";
    seedFound(regraded);
    const b = await linkShown(regraded);
    expect(b.shown).toEqual(b.link);
    const heldUrl = "https://www.nhs.uk/synthetic/held";
    seedFound(heldUrl);
    const c = await linkShown(heldUrl);
    expect(c.shown).toMatchObject({ mode: "full" });
    const hold = (code: string) =>
      sql(
        `INSERT OR REPLACE INTO evidence_hold (evidence_id, code, created_at)
         SELECT id, ?1, '2030-01-01T00:00:00.000Z' FROM evidence_found WHERE url = ?2`,
        code,
        heldUrl,
      );
    hold("earlier_consult");
    expect((await allShown(c.id))[0]).toMatchObject({ mode: "full" });
    hold("conflict");
    expect((await allShown(c.id))[0]).toEqual(c.link);
  });

  const twoRows = (url: string) => {
    seedFound(url, { quotes: ["읽지 않은 합성 인용"] });
    seedFound(url, { quotes: ["읽은 합성 인용"], gap: GAP_KINDS[2], status: "confirmed" });
  };

  it.each(["https://www.who.int/synthetic/mix", "https://www.nhs.uk/synthetic/mix"])(
    "한 주소에 읽지 않은 행이 남아 있으면 확인 표시가 없던 자료는 확인 전이고 숨기기에도 걸린다: %s",
    async (url) => {
      twoRows(url);
      const { id, shown } = await linkShown(url, "읽지 않은 합성 인용");
      expect(shown).toMatchObject({ status: "unconfirmed", quote: "읽지 않은 합성 인용" });
      const revision = async () => (await detail(id)).revisions[0]?.sources[0];
      expect((await revision())?.tag).toContain("확인하지 않은");
      hideUnconfirmed();
      expect((await allShown(id))[0]).not.toHaveProperty("url");
      expect(await revision()).toMatchObject({ url: null, quote: null });
    },
  );

  it.each(["https://www.who.int/synthetic/both", "https://www.nhs.uk/synthetic/both"])(
    "확인 표시로 저장한 자료는 새로 찾은 내용의 꼬리표도 근거와 같은 확인이다: %s",
    async (url) => {
      twoRows(url);
      const link = { ...source("unconfirmed"), status: "confirmed" as const, url };
      const id = await upload([link]);
      sql(
        `INSERT INTO ask_answer_history (question_id, version, level, answer_json, created_at)
         SELECT question_id, 1, level, answer_json, created_at FROM ask_answer`,
      );
      sql(
        `INSERT INTO ask_revise (find_id, question_id, status, version, change, sources, created_at, updated_at)
         VALUES (?1, ?2, 'done', 2, 'fill', ?3, '2030-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z')`,
        9000 + id,
        id,
        JSON.stringify([{ ref: link.ref, org: link.org, url, quote: "읽지 않은 합성 인용" }]),
      );
      hideUnconfirmed();
      expect((await allShown(id))[0]).toMatchObject({ status: "confirmed", url });
      const revision = (await detail(id)).revisions[0]?.sources[0];
      expect(revision?.tag).toContain("읽고 확인한");
      expect(revision?.url).toBe(url);
      // 고칠 때 쓴 발췌는 읽지 않은 행의 것일 수 있다
      expect(revision?.quote).toBeNull();
    },
  );

  it.each([
    ["unconfirmed", "https://www.nhs.uk/synthetic/two-unread"],
    ["confirmed", "https://www.nhs.uk/synthetic/two-read"],
  ])(
    "같은 상태(%s)의 행이 여럿이면 어느 인용인지 알 수 없어 링크 그대로다",
    async (status, url) => {
      seedFound(url, { quotes: ["다른 질문의 합성 인용"], status });
      seedFound(url, { quotes: ["이번 질문의 합성 인용"], gap: GAP_KINDS[2], status });
      const { shown } = await linkShown(url);
      expect(shown).not.toHaveProperty("quote");
      expect(shown).toMatchObject({ mode: "link", status, url });
    },
  );

  it("확인하지 않은 「가」 인용은 이 질문의 조사가 저장한 것만 보이고, 확인한 행은 다른 질문에도 보인다", async () => {
    const url = "https://www.nhs.uk/synthetic/first-find";
    const found = (quote: string) => ({
      sources: [
        {
          kind: "usable" as const,
          url,
          title: "합성 안내문",
          org: "합성 보건 기관",
          gapKind: GAP_KINDS[1],
          quotes: [quote],
          summary: null,
          fetchedAt: "2030-01-01T00:00:00.000Z",
          useClass: "가" as const,
        },
      ],
    });
    const link = { ...source("unconfirmed"), url };
    const asked = async (quote: string) => {
      const id = await ask();
      expect((await workerCall(h, "POST", "/api/worker/ask/claim")).status).toBe(200);
      const body = workerAnswerBody(5, { sources: [link] });
      await workerCall(h, "POST", `/api/worker/ask/${String(id)}/answer`, body);
      await report(id, found(quote));
      return id;
    };
    const first = await asked("첫 질문의 합성 인용");
    const second = await asked("둘째 질문의 합성 인용");
    expect((await allShown(first))[0]).toMatchObject({ quote: "첫 질문의 합성 인용" });
    expect((await allShown(second))[0]).toEqual(link);
    sql("UPDATE evidence_found SET status = 'confirmed' WHERE url = ?", url);
    expect((await allShown(second))[0]).toMatchObject({ quote: "첫 질문의 합성 인용" });
  });

  it("다른 질문이 먼저 저장한 「가」 인용은 이 답을 고칠 때 쓴 발췌가 있을 때만 그 발췌를 보인다", async () => {
    const url = "https://www.nhs.uk/synthetic/other-first";
    seedFound(url, { quotes: ["다른 질문의 합성 인용"] });
    const { shown } = await linkShown(url, QUOTE, false);
    expect(shown).toMatchObject({ mode: "full", quote: QUOTE });
  });

  it("한 행에 인용이 여럿이면 첫 인용을 쓴다", async () => {
    const url = "https://www.nhs.uk/synthetic/one-row";
    seedFound(url, { quotes: [QUOTE, "둘째 합성 인용"] });
    const { shown } = await linkShown(url);
    expect(shown).toMatchObject({ mode: "full", quote: QUOTE });
  });

  it.each(["https://www.who.int/synthetic/rejected", "https://www.nhs.uk/synthetic/rejected"])(
    "확인 표시가 없던 자료는 같은 주소의 한 행을 버리고 다른 행을 확인해도 확인이 되지 않고 내용을 되살리지 않는다: %s",
    async (url) => {
      twoRows(url);
      const { id, link } = await linkShown(url, "읽지 않은 합성 인용");
      sql(
        "UPDATE evidence_found SET status = 'discarded' WHERE url = ?1 AND status != 'confirmed'",
        url,
      );
      expect((await allShown(id))[0]).toEqual(link);
      expect((await detail(id)).revisions[0]?.sources[0]?.tag).toContain("확인하지 않은");
    },
  );

  it("확인 표시로 저장한 자료는 같은 주소의 버린 행이 있어도 확인한 행의 인용을 보인다", async () => {
    const url = "https://www.nhs.uk/synthetic/rejected-stored";
    seedFound(url, { quotes: [], status: "discarded" });
    seedFound(url, { quotes: ["읽은 합성 인용"], gap: GAP_KINDS[2], status: "confirmed" });
    const id = await upload([{ ...source("unconfirmed"), status: "confirmed" as const, url }]);
    expect((await allShown(id))[0]).toMatchObject({
      status: "confirmed",
      mode: "full",
      quote: "읽은 합성 인용",
    });
  });

  it("확인 표시로 저장한 자료는 확인한 행이 하나라도 있으면 그 행의 인용으로 확인이다", async () => {
    const url = "https://www.nhs.uk/synthetic/mix-stored";
    twoRows(url);
    const link = { ...source("unconfirmed"), status: "confirmed" as const, url };
    const id = await upload([link]);
    expect((await allShown(id))[0]).toMatchObject({
      status: "confirmed",
      quote: "읽은 합성 인용",
    });
  });

  it.each([
    ["「다」 호스트가 된 주소", "https://www.healthychildren.org/synthetic/regrade", []],
    ["나중 행에 인용이 없는 주소", "https://www.who.int/synthetic/regrade", [[QUOTE], []]],
  ])("저장해 둔 옛 발췌는 %s 에서 링크만 남는다", async (_name, url, quotes) => {
    quotes.forEach((q, i) => seedFound(url, { quotes: q, gap: String(GAP_KINDS[i + 1]) }));
    const link = { ...source("unconfirmed"), url };
    const id = await upload([{ ...link, mode: "excerpt", quote: QUOTE, quoteLang: "ko" }]);
    expect((await allShown(id))[0]).toEqual(link);
  });

  it("고친 답 목록의 옛 발췌도 나중 행에 인용이 없으면 뺀다", async () => {
    const url = "https://www.who.int/synthetic/regrade-list";
    seedFound(url);
    const { id } = await linkShown(url, QUOTE);
    expect((await detail(id)).revisions[0]?.sources[0]?.quote).toBe(QUOTE);
    seedFound(url, { quotes: [], gap: GAP_KINDS[2] });
    expect((await detail(id)).revisions[0]?.sources[0]).toMatchObject({ url, quote: null });
  });

  it.each(["감정 상태를 살피는 합성 문장", "아이의 안정 상태를 보는 합성 문장"])(
    "낱말 사이를 붙여야만 판정 낱말이 되는 인용은 되살린다: %s",
    async (quote) => {
      const url = "https://www.nhs.uk/synthetic/spaced";
      seedFound(url, { quotes: [quote] });
      const { shown } = await linkShown(url);
      expect(shown).toMatchObject({ mode: "full", quote });
    },
  );

  it.each(["발달 지 연 합성 문장", "Synthetic developmental delay."])(
    "띄어 쓰거나 영어로 쓴 판정 낱말이 든 인용도 되살리지 않는다: %s",
    async (quote) => {
      const url = "https://www.nhs.uk/synthetic/word";
      seedFound(url, { quotes: [quote] });
      const { link, shown } = await linkShown(url);
      expect(shown).toEqual(link);
    },
  );

  it("금지어가 없는 첫 인용을 고르고, 확인한 뒤에도 내용이 남는다", async () => {
    const url = "https://www.who.int/synthetic/g";
    seedFound(url, { quotes: ["발달 지연 합성 문장", QUOTE] });
    const { id } = await linkShown(url, QUOTE);
    sql("UPDATE evidence_found SET status = 'confirmed' WHERE url = ?", url);
    expect((await allShown(id))[0]).toMatchObject({
      status: "confirmed",
      mode: "excerpt",
      quote: QUOTE,
    });
  });

  it("버린 자료와 「확인 전 자료 숨기기」는 되살릴 글이 있어도 하나도 내보내지 않는다", async () => {
    const url = "https://www.who.int/synthetic/h";
    seedFound(url, { quotes: ["숨길 합성 인용"] });
    const { id } = await linkShown(url, "숨길 합성 인용");
    hideUnconfirmed();
    expect(JSON.stringify(await allShown(id))).not.toContain("숨길 합성 인용");
    sql("UPDATE app_setting SET value = '1' WHERE key = 'research_show_unconfirmed'");
    expect(JSON.stringify(await allShown(id))).toContain("숨길 합성 인용");
    sql("UPDATE evidence_found SET status = 'discarded' WHERE url = ?", url);
    expect(JSON.stringify(await allShown(id))).not.toContain("숨길 합성 인용");
  });
});
