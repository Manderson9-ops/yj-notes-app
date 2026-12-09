// 관리자 기기 판단 시험: 예외는 안에서 잡아 「관리자 아님」, 쿠키 위조·세대 불일치는 표시값 없음. 합성 값만.
import { beforeEach, describe, expect, it } from "vitest";
import { base64UrlToBytes } from "../auth/encoding";
import { createSessionToken } from "../auth/session";
import { sha256Hex } from "../auth/worker";
import { ORIGIN, START_MS, createHarness, type Harness } from "../test-utils/harness";
import { adminTags, deviceInfo, deviceTagOf } from "./admin";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  h.fake.sqlite.exec(
    "INSERT OR REPLACE INTO app_setting (key, value) VALUES ('session_epoch', '3')",
  );
});

const req = (cookie?: string) =>
  new Request(`${ORIGIN}/api/research/me`, cookie ? { headers: { Cookie: cookie } } : {});
const cookieOf = async (epoch = 3, secret = h.env.SESSION_SECRET) =>
  `yjs=${await createSessionToken(secret, epoch, START_MS)}`;
const setTags = (v: string) =>
  h.fake.sqlite
    .prepare("INSERT OR REPLACE INTO app_setting (key, value) VALUES ('admin_device_tags', ?)")
    .run(v);
const tagOfCookie = async (cookie: string): Promise<string> => {
  const bytes = base64UrlToBytes(cookie.slice(4).split(".")[0] ?? "");
  const payload = JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as {
    dev: string;
  };
  return (await sha256Hex(`yj-device|${payload.dev}`)).slice(0, 12);
};

describe("deviceTagOf", () => {
  it("서명·만료·세대가 맞는 쿠키에서만 표시값을 만든다", async () => {
    const cookie = await cookieOf();
    expect(await deviceTagOf(req(cookie), h.env, START_MS)).toBe(await tagOfCookie(cookie));
  });

  it("쿠키 없음·위조 서명·다른 비밀키·세대 불일치·만료는 null", async () => {
    expect(await deviceTagOf(req(), h.env, START_MS)).toBeNull();
    const good = await cookieOf();
    expect(await deviceTagOf(req(`${good}x`), h.env, START_MS)).toBeNull();
    expect(
      await deviceTagOf(req(await cookieOf(3, "other-secret-0123456789abcdef")), h.env, START_MS),
    ).toBeNull();
    expect(await deviceTagOf(req(await cookieOf(2)), h.env, START_MS)).toBeNull();
    expect(await deviceTagOf(req(good), h.env, START_MS + 31 * 24 * 3600_000)).toBeNull();
  });

  it("세대 값이 없으면 null", async () => {
    h.fake.sqlite.exec("DELETE FROM app_setting WHERE key = 'session_epoch'");
    expect(await deviceTagOf(req(await cookieOf()), h.env, START_MS)).toBeNull();
  });
});

describe("adminTags", () => {
  it("값 전체가 형식에 맞을 때만 목록, 하나라도 틀리면 빈 목록", async () => {
    setTags("aaaaaaaaaaaa,bbbbbbbbbbbb");
    expect(await adminTags(h.env.DB)).toEqual(["aaaaaaaaaaaa", "bbbbbbbbbbbb"]);
    setTags("aaaaaaaaaaaa,bbbbbbbbbbbB");
    expect(await adminTags(h.env.DB)).toEqual([]);
    setTags("aaaaaaaaaaaa\n");
    expect(await adminTags(h.env.DB)).toEqual([]);
    h.fake.sqlite.exec("DELETE FROM app_setting WHERE key = 'admin_device_tags'");
    expect(await adminTags(h.env.DB)).toEqual([]);
  });
});

describe("deviceInfo — 예외는 안에서 잡는다", () => {
  it("D1 오류가 나도 던지지 않고 관리자 아님", async () => {
    const cookie = await cookieOf();
    setTags(await tagOfCookie(cookie));
    expect((await deviceInfo(req(cookie), h.env, START_MS)).admin).toBe(true);
    h.fake.failWith(new Error("D1 boom"));
    expect(await deviceInfo(req(cookie), h.env, START_MS)).toEqual({ tag: null, admin: false });
    expect(await adminTags(h.env.DB)).toEqual([]);
    h.fake.failWith(null);
  });

  it("표시값은 맞지만 목록 읽기만 실패하면 표시값은 주고 관리자는 아님", async () => {
    const cookie = await cookieOf();
    const tag = await tagOfCookie(cookie);
    setTags(tag);
    const real = h.env.DB;
    const db = {
      prepare: (sql: string) => {
        const stmt = real.prepare(sql);
        return {
          bind: (...v: unknown[]) => {
            if (v[0] === "admin_device_tags") throw new Error("boom");
            return stmt.bind(...v);
          },
        };
      },
    } as unknown as D1Database;
    expect(await deviceInfo(req(cookie), { ...h.env, DB: db }, START_MS)).toEqual({
      tag,
      admin: false,
    });
  });
});
