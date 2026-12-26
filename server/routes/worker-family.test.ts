// 가족 기록 내주기(T-K8 수용 기준 A9·A10). 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fitFamilyLogs,
  familyLogsResponseSchema,
  type FamilyLogItem,
} from "../../shared/family-logs";
import { sessionCall, workerCall } from "../test-utils/ask";
import { TEST_PIN, cookieFrom, createHarness, type Harness } from "../test-utils/harness";

const PATH = "/api/worker/family-logs";
let h: Harness;
let seq = 0;

beforeEach(async () => {
  h = await createHarness();
  h.clock.t = Date.parse("2020-03-05T20:00:00Z"); // 한국 시간 2020-03-06 05:00
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function add(
  type: string,
  on: string,
  payload: unknown,
  over: { note?: string; deleted?: boolean; createdAt?: string } = {},
): void {
  seq += 1;
  const at = over.createdAt ?? "2020-03-01T00:00:00Z";
  h.fake.sqlite
    .prepare(
      "INSERT INTO family_log (id, type, occurred_on, recorder, payload, note, created_at, updated_at, deleted_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      `synthetic-${String(seq).padStart(4, "0")}`,
      type,
      on,
      "합성기록자",
      typeof payload === "string" ? payload : JSON.stringify(payload),
      over.note ?? null,
      at,
      at,
      over.deleted ? at : null,
      "synthetic-device-id",
    );
}

const items = async (query = ""): Promise<FamilyLogItem[]> => {
  const res = await workerCall(h, "GET", PATH + query);
  expect(res.status).toBe(200);
  return familyLogsResponseSchema.parse(await res.json()).items;
};

describe("GET /api/worker/family-logs", () => {
  it("A9: 토큰이 없거나 틀리면, 세션 쿠키만 있으면 401", async () => {
    add("meal", "2020-03-05", { came: "바로 옴" });
    const cookie = cookieFrom(await h.login(TEST_PIN));
    for (const res of [
      await workerCall(h, "GET", PATH, undefined, null),
      await workerCall(h, "GET", PATH, undefined, "x".repeat(40)),
      await sessionCall(h, cookie, "GET", PATH),
    ]) {
      expect(res.status).toBe(401);
      expect(await res.text()).not.toContain("바로 옴");
    }
  });

  it("A9: 허용한 칸과 값만 나가고 메모·자유 글·적은 사람·기기·「정상」·지운 기록은 0건", async () => {
    add(
      "meal",
      "2020-03-05",
      {
        announced: "O",
        came: "달래서 옴",
        tantrum_min: 10,
        aggression: "없음",
        amount: "조금",
        snack_before: "없음",
        sick: "X",
        phone: "영상",
        extra: "합성 덧붙인 글",
      },
      { note: "합성 메모 글" },
    );
    add("cry", "2020-03-04", { trigger: "기타", minutes: 5, soothed_by: "기타", place: "외출" });
    add("skin_pick", "2020-03-03", {
      when: "기타",
      mood: "심심",
      hand_state: "정상",
      response: "합성 대응 글",
    });
    add("bandage_step", "2020-03-02", { step: 2, result: "성공", helper: "합성도운이" });
    add("meal", "2020-03-01", { came: "안 옴" }, { deleted: true });

    const res = await workerCall(h, "GET", PATH);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      items: [
        {
          type: "meal",
          on: "2020-03-05",
          values: { came: "달래서 옴", amount: "조금", tantrum_min: 10 },
        },
        { type: "cry", on: "2020-03-04", values: { minutes: 5, place: "외출" } },
        { type: "skin_pick", on: "2020-03-03", values: {} },
        { type: "bandage_step", on: "2020-03-02", values: { step: 2, result: "성공" } },
      ],
    });
    for (const hidden of [
      "합성 메모 글",
      "합성 대응 글",
      "합성도운이",
      "합성 덧붙인 글",
      "합성기록자",
      "synthetic-device-id",
      "synthetic-0",
      "정상",
      "없음",
      "기타",
      "심심",
      "announced",
      "phone",
      "2020-03-01",
    ])
      expect(text, hidden).not.toContain(hidden);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("A10: 깨진 payload·모르는 값·범위 밖 숫자는 빼고 나머지가 나온다", async () => {
    add("meal", "2020-03-05", "{깨진");
    add("meal", "2020-03-05", "[1,2]");
    add("skin_pick", "2020-03-05", "null");
    add("meal", "2020-03-04", { came: "모름", amount: "많이", tantrum_min: 121 });
    add("cry", "2020-03-03", { trigger: "모름", minutes: -1 });
    add("cry", "2020-03-02", { minutes: 1.5, place: "집" });
    add("bandage_step", "2020-03-01", { step: 6, result: "모름" });
    add("meal", "2020-03-01", { tantrum_min: "10" });
    expect(await items()).toEqual([
      { type: "meal", on: "2020-03-04", values: { amount: "많이" } },
      { type: "cry", on: "2020-03-02", values: { place: "집" } },
    ]);
  });

  it("A10: 한국 시간 오늘까지 days 일 안만, 500건까지 최신 순", async () => {
    add("cry", "2020-03-07", { place: "집" }); // 한국 시간으로도 내일
    add("cry", "2020-03-06", { place: "집" });
    add("cry", "2020-03-05", { place: "집" });
    add("cry", "2019-11-08", { place: "집" }); // 오늘을 넣어 120일째
    add("cry", "2019-11-07", { place: "집" });
    expect((await items()).map((i) => i.on)).toEqual(["2020-03-06", "2020-03-05", "2019-11-08"]);
    expect((await items("?days=1")).map((i) => i.on)).toEqual(["2020-03-06"]);
    expect((await items("?days=180")).map((i) => i.on)).toContain("2019-11-07");

    for (let i = 0; i < 520; i++)
      add("meal", "2020-03-04", {
        came: "달래서 옴",
        amount: "안 먹음",
        tantrum_min: 120,
        aggression: "사람 때림",
        snack_before: "조금",
        sick: "O",
      });
    const many = await items();
    expect(many).toHaveLength(500);
    expect(many[0]?.on).toBe("2020-03-06");
  });

  it("날짜가 YYYY-MM-DD 모양이 아닌 기록은 건너뛰고 나머지를 낸다", async () => {
    add("cry", "2020-03-05T10:00:00", { place: "집" });
    add("cry", "2020-03-5", { place: "집" });
    add("cry", "2020-03-04", { place: "집" });
    expect((await items()).map((i) => i.on)).toEqual(["2020-03-04"]);
  });

  it("A10: days 가 0·181·x·빈 값이면 400", async () => {
    for (const q of ["?days=0", "?days=181", "?days=x", "?days=", "?days=1.5"]) {
      const res = await workerCall(h, "GET", PATH + q);
      expect(res.status, q).toBe(400);
      expect(await res.json()).toMatchObject({ error: "validation_error" });
    }
  });

  it("A10: 크기 상한을 넘으면 오래된 것부터 버린다", () => {
    const list: FamilyLogItem[] = ["2020-03-05", "2020-03-04", "2020-03-03"].map((on) => ({
      type: "cry",
      on,
      values: { place: "집" },
    }));
    const size = (n: number) =>
      new TextEncoder().encode(JSON.stringify({ items: list.slice(0, n) })).byteLength;
    expect(fitFamilyLogs(list, size(3))).toHaveLength(3);
    expect(fitFamilyLogs(list, size(3) - 1).map((i) => i.on)).toEqual(["2020-03-05", "2020-03-04"]);
    expect(fitFamilyLogs(list, size(1) - 1)).toEqual([]);
  });
});
