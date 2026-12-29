// T-U1: 이정표 답, 「오늘 하나」, 「작년 오늘」, 알림장 반응. 합성 자료만.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { milestoneSource } from "../../shared/milestone-source";
import type { HomeToday, Milestones } from "../../src/lib/milestoneSchemas";
import type { NoteDay } from "../../src/lib/notesSchemas";
import { onThisDayCandidates } from "../lib/family";
import { ORIGIN, TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";

let h: Harness;
let cookie: string;

function call(method: string, path: string, json?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Cookie: cookie };
  const init: RequestInit = { method, headers };
  if (method !== "GET") {
    headers.Origin = ORIGIN;
    headers["Content-Type"] = "application/json";
  }
  if (json !== undefined) init.body = JSON.stringify(json);
  return h.handle(new Request(ORIGIN + path, init));
}

const run = (sql: string, ...args: (string | number | null)[]) =>
  h.fake.sqlite.prepare(sql).run(...args);
const rows = (sql: string) => h.fake.sqlite.prepare(sql).all() as Record<string, unknown>[];

function milestone(id: string, age: number, source = "SYN", domain = "언어") {
  run(
    "INSERT INTO milestone (evidence_id, domain_ko, age_month, milestone_ko, source_id) VALUES (?, ?, ?, ?, ?)",
    id,
    domain,
    age,
    `합성 이정표 ${id}`,
    source,
  );
}
function note(date: string, age: number, body = "블록을 쌓았어요.") {
  run(
    "INSERT INTO note_day (date, class_name, age_months, n_reports, n_images, n_comments, first_line) VALUES (?, '합성반', ?, 1, 0, 0, ?)",
    date,
    age,
    body,
  );
  run(
    "INSERT INTO note_item (report_id, date, author_role, direction, posted_at, body) VALUES (?, ?, '교사', 'to_home', ?, ?)",
    Number(date.replaceAll("-", "")),
    date,
    `${date} 16:00`,
    body,
  );
}
let obsId = 0;
function observe(evidenceId: string, date: string, confidence = "HIGH", near = 1) {
  run(
    "INSERT INTO observation (id, evidence_id, date, age_months, section, confidence, subject_near, snippet) VALUES (?, ?, ?, 20, 's', ?, ?, 'x')",
    ++obsId,
    evidenceId,
    date,
    confidence,
    near,
  );
}

const list = async () => (await call("GET", "/api/milestones")).json<Milestones>();
const today = async () => (await call("GET", "/api/home/today")).json<HomeToday>();
const put = (id: string, answer: unknown, recorder: unknown = "엄마") =>
  call("PUT", `/api/milestones/${id}`, { answer, recorder });

/** 한국 시각으로 시계를 옮기고 다시 로그인한다(세션 만료를 피한다). */
async function at(kst: string) {
  h.clock.t = Date.parse(`${kst}+09:00`);
  cookie = cookieFrom(await h.login(TEST_PIN));
}

beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await at("2030-03-10T12:00:00");
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/milestones", () => {
  it("월령·날짜는 가장 최근 알림장, 후보는 HIGH·가까운 주어·알림장이 있는 날짜만 최근 3개", async () => {
    note("2030-03-01", 30);
    note("2030-03-09", 31);
    for (const d of ["2030-03-02", "2030-03-03", "2030-03-04", "2030-03-05"]) note(d, 30);
    milestone("A", 30, "CDC");
    for (const d of ["2030-03-02", "2030-03-03", "2030-03-04", "2030-03-05"]) observe("A", d);
    observe("A", "2030-03-05"); // 같은 날 두 번
    observe("A", "2030-03-01", "MED");
    observe("A", "2030-03-09", "HIGH", 0);
    observe("A", "2030-02-01"); // 알림장이 없는 날
    const body = await list();
    expect(body.ageMonths).toBe(31);
    expect(body.noteDate).toBe("2030-03-09");
    expect(body.items[0]).toMatchObject({
      id: "A",
      ageMonth: 30,
      check: null,
      candidates: ["2030-03-05", "2030-03-04", "2030-03-03"],
      source: {
        name: "미국 질병통제예방센터(CDC)",
        url: "https://www.cdc.gov/act-early/milestones/30-months.html",
      },
    });
  });

  it("자료가 없으면 빈 목록과 null", async () => {
    expect(await list()).toEqual({ ageMonths: null, noteDate: null, items: [] });
  });

  it("출처: WHO·모르는 번호", () => {
    expect(milestoneSource("WHO", 9).name).toBe("세계보건기구(WHO)");
    expect(milestoneSource("SYN", 9)).toEqual({ name: "SYN", url: null });
    expect(milestoneSource("CDC", 7).url).toBeNull();
    expect(milestoneSource("CDC", 12).url).toContain("/1-year.html");
  });
});

describe("PUT /api/milestones/:id", () => {
  beforeEach(() => {
    milestone("A", 24);
  });

  it("저장·바꾸기·지우기, 두 기기가 같은 값을 보내도 한 행", async () => {
    let res = await put("A", "seen");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ check: { answer: "seen", recorder: "엄마" } });
    await put("A", "seen", "아빠");
    await put("A", "seen", "아빠");
    expect(rows("SELECT answer, recorder FROM milestone_check")).toEqual([
      { answer: "seen", recorder: "아빠" },
    ]);
    await put("A", "not_yet", "할머니");
    expect((await list()).items[0]?.check).toMatchObject({
      answer: "not_yet",
      recorder: "할머니",
    });
    res = await put("A", null);
    expect(await res.json()).toEqual({ check: null });
    expect(rows("SELECT * FROM milestone_check")).toEqual([]);
  });

  it("없는 번호는 404, 잘못된 값은 422", async () => {
    expect((await put("NOPE", "seen")).status).toBe(404);
    expect((await put("A", "yes")).status).toBe(422);
    expect((await put("A", "seen", "이웃")).status).toBe(422);
    expect((await call("PUT", "/api/milestones/A", { recorder: "엄마" })).status).toBe(422);
    expect(rows("SELECT * FROM milestone_check")).toEqual([]);
  });

  it("적재를 다시 돌려도(milestone·note_day 를 지웠다 넣어도) 답과 반응이 남는다", async () => {
    note("2030-03-01", 24);
    await put("A", "seen");
    await call("PUT", "/api/notes/2030-03-01/reaction", { recorder: "엄마", note: null });
    for (const t of ["observation", "milestone", "note_item", "note_day"]) run(`DELETE FROM ${t}`);
    expect((await list()).items).toEqual([]);
    milestone("A", 24);
    note("2030-03-01", 24);
    expect((await list()).items[0]?.check?.answer).toBe("seen");
    expect(rows("SELECT recorder FROM note_reaction")).toEqual([{ recorder: "엄마" }]);
    const sqlgen = readFileSync(
      resolve(import.meta.dirname, "../../tools/ingest/sqlgen.py"),
      "utf8",
    );
    expect(sqlgen).not.toMatch(/milestone_check|note_reaction/);
  });
});

describe("GET /api/home/today", () => {
  beforeEach(() => {
    note("2030-03-01", 25);
    milestone("C1", 24);
    milestone("C2", 24);
    milestone("N1", 30);
    milestone("N2", 30);
    milestone("W1", 25, "WHO"); // 1개뿐인 월령은 목록이 아니다
  });

  it("지금 목록 → 다음 목록 → 「잘 모르겠어요」 순서, 같은 날은 같은 것", async () => {
    const first = (await today()).milestone?.id;
    expect(["C1", "C2"]).toContain(first);
    await at("2030-03-10T23:59:00");
    expect((await today()).milestone?.id).toBe(first);

    await put("C1", "unsure");
    await put("C2", "seen");
    await at("2030-03-11T08:00:00");
    expect(["N1", "N2"]).toContain((await today()).milestone?.id);

    await put("N1", "seen");
    await put("N2", "not_yet");
    await at("2030-03-12T08:00:00");
    expect((await today()).milestone?.id).toBe("C1");

    await put("C1", "seen");
    await at("2030-03-13T08:00:00");
    expect(await today()).toMatchObject({ milestone: null, answeredToday: false });
  });

  it("오늘 답한 것이 있으면 answeredToday — 경계는 한국 날짜(UTC 15시)", async () => {
    await at("2030-03-10T23:59:00"); // UTC 14:59
    await put("C1", "seen");
    expect(await today()).toMatchObject({ milestone: null, answeredToday: true });
    await at("2030-03-11T00:00:00"); // UTC 15:00
    const next = await today();
    expect(next.answeredToday).toBe(false);
    expect(next.milestone?.id).toBe("C2");
  });

  it("월령을 모르면 null", async () => {
    run("DELETE FROM note_item");
    run("DELETE FROM note_day");
    expect(await today()).toEqual({ milestone: null, answeredToday: false, onThisDay: null });
  });

  it("작년 오늘: 1·2·3년 전, 없으면 6개월 전, 알림장이 있는 첫 날짜 하나", async () => {
    note("2029-09-10", 19, "반년 전 글이에요.");
    expect((await today()).onThisDay).toEqual({
      date: "2029-09-10",
      label: "6개월 전 오늘",
      firstLine: "반년 전 글이에요.",
    });
    note("2028-03-10", 1, "두 해 전 글이에요.");
    expect((await today()).onThisDay).toMatchObject({ date: "2028-03-10", label: "2년 전 오늘" });
    note("2029-03-10", 13, "한 해 전 글이에요.");
    expect((await today()).onThisDay).toMatchObject({ date: "2029-03-10", label: "1년 전 오늘" });
  });

  it("2월 29일·31일은 없는 날짜를 건너뛴다", () => {
    expect(onThisDayCandidates("2028-02-29")).toEqual([
      { date: "2027-08-29", label: "6개월 전 오늘" },
    ]);
    expect(onThisDayCandidates("2030-03-31").map((c) => c.date)).toEqual([
      "2029-03-31",
      "2028-03-31",
      "2027-03-31",
    ]);
  });
});

describe("알림장 후보와 가족 반응", () => {
  const day = async () => (await call("GET", "/api/notes/2030-03-01")).json<NoteDay>();
  const react = (body: unknown, date = "2030-03-01") =>
    call("PUT", `/api/notes/${date}/reaction`, body);

  beforeEach(() => {
    note("2030-03-01", 24);
  });

  it("그날 후보는 최대 5개, 조건에 안 맞는 관측은 뺀다", async () => {
    for (let i = 1; i <= 7; i++) {
      milestone(`M${String(i)}`, 24);
      observe(`M${String(i)}`, "2030-03-01", i === 1 ? "MED" : "HIGH");
    }
    const body = await day();
    expect(body.milestones.map((m) => m.id)).toEqual(["M2", "M3", "M4", "M5", "M6"]);
    expect(body.milestones[0]).toEqual({ id: "M2", text: "합성 이정표 M2", ageMonth: 24 });
    expect(body.reactions).toEqual([]);
  });

  it("저장(앞뒤 공백 자르기, 빈 글은 null)·한 사람당 하나·취소", async () => {
    expect((await react({ recorder: "엄마", note: "  잘 놀았네  " })).status).toBe(200);
    await react({ recorder: "할머니", note: "   " });
    h.clock.t += 1000;
    await react({ recorder: "엄마", note: "다시 적음" });
    expect((await day()).reactions.map((r) => [r.recorder, r.note])).toEqual([
      ["할머니", null],
      ["엄마", "다시 적음"],
    ]);
    const del = await call(
      "DELETE",
      `/api/notes/2030-03-01/reaction?recorder=${encodeURIComponent("엄마")}`,
    );
    expect(del.status).toBe(204);
    expect((await day()).reactions.map((r) => r.recorder)).toEqual(["할머니"]);
  });

  it("메모의 제어 문자(줄바꿈 말고)와 폭 없는 공백은 지우고 나서 자르고 센다", async () => {
    const saved = async (text: string) =>
      (await react({ recorder: "엄마", note: text })).json<{ note: string | null }>();
    expect((await saved("\u200B 첫 줄\u0000\n둘째\t줄\uFEFF ")).note).toBe("첫 줄\n둘째 줄");
    expect((await saved("\u200B\u0007 \u200B")).note).toBeNull();
    for (const blank of ["\u3164", "\u2800", "\u00AD", "\u2060", "\u200D", "\u180E"])
      expect((await saved(` ${blank}${blank} `)).note).toBeNull();
    const family = "👨\u200D👩\u200D👧 왔어";
    expect((await saved(family)).note).toBe(family);
    expect((await react({ recorder: "엄마", note: `${"가".repeat(200)}\u200B` })).status).toBe(200);
  });

  it("취소는 그날 알림장이 없어도 204", async () => {
    const path = "/api/notes/2031-01-01/reaction?recorder=" + encodeURIComponent("엄마");
    expect((await call("DELETE", path)).status).toBe(204);
  });

  it("없는 날 404, 200자 넘음·모르는 기록자 422", async () => {
    expect((await react({ recorder: "엄마", note: null }, "2030-04-01")).status).toBe(404);
    expect((await react({ recorder: "엄마", note: "가".repeat(200) })).status).toBe(200);
    expect((await react({ recorder: "엄마", note: "😊".repeat(200) })).status).toBe(200);
    expect((await react({ recorder: "엄마", note: "가".repeat(201) })).status).toBe(422);
    expect((await react({ recorder: "이웃", note: null })).status).toBe(422);
    expect((await call("DELETE", "/api/notes/2030-03-01/reaction")).status).toBe(422);
  });
});

describe("같은 기기의 늦게 온 앞 누름", () => {
  const AT = 1_900_000_000_000;
  const press = (pressedAt: number, device = "device-mom-1") => ({ device, pressedAt });
  const check = (answer: string | null, extra: object = {}, recorder = "엄마") =>
    call("PUT", "/api/milestones/A", { answer, recorder, ...extra });
  const stored = () => rows("SELECT answer, recorder FROM milestone_check");
  const path = "/api/notes/2030-03-01/reaction";
  const react = (extra: object) => call("PUT", path, { recorder: "엄마", ...extra });
  const unreact = (p: { device: string; pressedAt: number }) =>
    call(
      "DELETE",
      `${path}?recorder=${encodeURIComponent("엄마")}&device=${p.device}&pressedAt=${String(p.pressedAt)}`,
    );
  const notes = () => rows("SELECT note FROM note_reaction");

  beforeEach(() => {
    milestone("A", 24);
    note("2030-03-01", 24);
  });

  it("늦게 온 앞 누름은 쓰지 않고 지금 값을 200 으로 돌려준다(같은 누름을 다시 보내도 같다)", async () => {
    await check("not_yet", press(AT + 10));
    const late = await check("seen", press(AT));
    expect(late.status).toBe(200);
    expect(await late.json()).toMatchObject({ check: { answer: "not_yet" } });
    expect(await (await check("not_yet", press(AT + 10))).json()).toMatchObject({
      check: { answer: "not_yet" },
    });
    expect(stored()).toEqual([{ answer: "not_yet", recorder: "엄마" }]);
  });

  it("지운 뒤 늦게 온 앞 답은 되살아나지 않는다", async () => {
    await check(null, press(AT + 10));
    expect(await (await check("seen", press(AT))).json()).toEqual({ check: null });
    expect(stored()).toEqual([]);

    expect((await unreact(press(AT + 10))).status).toBe(204);
    const late = await react({ note: "앞 메모", ...press(AT) });
    expect(late.status).toBe(200);
    expect(await late.json()).toBeNull();
    expect(notes()).toEqual([]);
  });

  it("다른 가족이 답한 뒤 늦게 온 앞 답은 덮지 않는다(같은 누름의 재전송도)", async () => {
    await check("seen", press(AT));
    await check("unsure", press(5, "device-dad-1"), "아빠");
    await check("seen", press(AT));
    await check("not_yet", press(AT - 1));
    expect(stored()).toEqual([{ answer: "unsure", recorder: "아빠" }]);
  });

  it("반응의 늦게 온 앞 저장·취소는 버린다", async () => {
    await react({ note: "새 메모", ...press(AT + 10) });
    expect(await (await react({ note: "앞 메모", ...press(AT) })).json()).toMatchObject({
      note: "새 메모",
    });
    const late = await unreact(press(AT));
    expect(late.status).toBe(200);
    expect(await late.json()).toMatchObject({ note: "새 메모" });
    expect(notes()).toEqual([{ note: "새 메모" }]);
  });

  it("메모 없는 하트 뒤에 늦게 온 앞 메모는 남기고, 늦게 온 앞 취소와 하트는 버린다", async () => {
    await react(press(AT + 10));
    await react({ note: "앞 메모", ...press(AT) });
    expect(notes()).toEqual([{ note: "앞 메모" }]);
    expect((await unreact(press(AT + 5))).status).toBe(200);
    expect(notes()).toEqual([{ note: "앞 메모" }]);
    expect((await unreact(press(AT + 20))).status).toBe(204);
    await react(press(AT + 15));
    await react({ note: "앞 메모", ...press(AT + 12) });
    expect(notes()).toEqual([]);
  });

  it("61초 넘게 늦게 온 앞 저장도 새 답을 덮지 않는다", async () => {
    await check("not_yet", press(AT));
    await check("seen", press(AT - 61_000));
    await check("unsure", press(AT - 86_000_000));
    expect(stored()[0]?.answer).toBe("not_yet");
    await react({ note: "새 메모", ...press(AT) });
    await react({ note: "앞 메모", ...press(AT - 61_000) });
    expect(notes()).toEqual([{ note: "새 메모" }]);
  });

  it("값이 없는 요청은 지금처럼 쓰고, 하루 지난 순서 기록은 쓸 때 지운다", async () => {
    await check("seen", press(AT));
    await check("not_yet");
    expect(stored()[0]?.answer).toBe("not_yet");
    expect(rows("SELECT target, device, pressed_at FROM family_press")).toEqual([
      { target: "m:A", device: "device-mom-1", pressed_at: AT },
    ]);
    await at("2030-03-11T12:00:01");
    await react({});
    expect(rows("SELECT * FROM family_press")).toEqual([]);
  });

  it.each(["/api/milestones/A", "/api/notes/2030-03-01/reaction"])(
    "본문이 JSON 이 아니면 400: %s",
    async (path) => {
      const res = await h.handle(
        new Request(ORIGIN + path, {
          method: "PUT",
          headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" },
          body: "{",
        }),
      );
      expect(res.status).toBe(400);
    },
  );

  it("모양이 다른 기기 표시·누른 때는 422", async () => {
    for (const bad of [
      { device: "short", pressedAt: AT },
      { device: "x".repeat(41), pressedAt: AT },
      { device: "bad device!", pressedAt: AT },
      { device: "device-mom-1", pressedAt: -1 },
      { device: "device-mom-1", pressedAt: 1.5 },
      { device: "device-mom-1", pressedAt: "1" },
    ]) {
      expect((await check("seen", bad)).status).toBe(422);
      expect((await react(bad)).status).toBe(422);
    }
    expect((await unreact({ device: "device-mom-1", pressedAt: -1 })).status).toBe(422);
    expect(stored()).toEqual([]);
    expect(notes()).toEqual([]);
  });
});

describe("못 본 메모 지키기(seen)", () => {
  const path = "/api/notes/2030-03-01/reaction";
  interface Saved {
    note: string | null;
    updatedAt: string;
  }
  const react = async (body: object): Promise<Saved> => {
    const res = await call("PUT", path, { recorder: "엄마", ...body });
    return res.json();
  };
  const unreact = (seen?: string) =>
    call(
      "DELETE",
      `${path}?recorder=${encodeURIComponent("엄마")}${seen === undefined ? "" : `&seen=${encodeURIComponent(seen)}`}`,
    );
  const notes = () => rows("SELECT note FROM note_reaction");

  beforeEach(() => {
    note("2030-03-01", 24);
  });

  it("본 때가 다르면 메모를 바꾸지도 지우지도 않고 지금 반응을 200 으로 준다", async () => {
    const first = await react({ note: "있던 메모", seen: "" });
    for (const seen of ["", "2000-01-01T00:00:00.000Z"]) {
      expect(await react({ note: "덮는 메모", seen })).toEqual(first);
      expect(await react({ note: null, seen })).toEqual(first);
      const res = await unreact(seen);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(first);
    }
    expect(notes()).toEqual([{ note: "있던 메모" }]);
  });

  it("본 때가 같으면 바꾸고 지운다", async () => {
    const first = await react({ note: "있던 메모" });
    const next = await react({ note: "새 메모", seen: first.updatedAt });
    expect(next.note).toBe("새 메모");
    expect((await unreact(next.updatedAt)).status).toBe(204);
    expect(notes()).toEqual([]);
  });

  it("메모 없는 하트는 있는 반응의 때를 바꾸지 않아 다른 화면의 저장이 거절되지 않는다", async () => {
    const first = await react({ note: "있던 메모" });
    h.clock.t += 1000;
    expect((await react({})).updatedAt).toBe(first.updatedAt);
    expect((await react({ note: "새 메모", seen: first.updatedAt })).note).toBe("새 메모");
  });

  it("seen 이 없으면(옛 화면) 지금처럼 쓰고 지운다", async () => {
    await react({ note: "있던 메모" });
    expect((await react({ note: "덮는 메모" })).note).toBe("덮는 메모");
    expect((await unreact()).status).toBe(204);
  });

  it("메모 없는 행은 본 때가 달라도 쓰고 지운다. 메모 없는 하트는 메모를 둔다", async () => {
    await react({});
    expect((await react({ note: "새 메모", seen: "" })).note).toBe("새 메모");
    expect((await react({})).note).toBe("새 메모");
    await react({ note: null });
    expect((await unreact("")).status).toBe(204);
  });

  it("긴 seen 은 422", async () => {
    expect((await call("PUT", path, { recorder: "엄마", seen: "x".repeat(41) })).status).toBe(422);
  });
});

describe("반응 메모 생략", () => {
  it("note 를 생략하면 저장된 메모를 두고, null 이면 지운다(응답은 저장된 값)", async () => {
    note("2030-03-01", 24);
    const react = async (body: object) =>
      (await call("PUT", "/api/notes/2030-03-01/reaction", { recorder: "엄마", ...body })).json<{
        note: string | null;
      }>();
    expect((await react({})).note).toBeNull();
    await react({ note: "남긴 메모" });
    expect((await react({})).note).toBe("남긴 메모");
    expect(rows("SELECT note FROM note_reaction")).toEqual([{ note: "남긴 메모" }]);
    expect((await react({ note: null })).note).toBeNull();
    expect(rows("SELECT note FROM note_reaction")).toEqual([{ note: null }]);
  });
});
