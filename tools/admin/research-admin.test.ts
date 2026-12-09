// 앱 안 자료 찾기 운영 도구: SQL 문자열·인자 검사만 본다(wrangler 를 실행하지 않는다).
import { describe, expect, it } from "vitest";
import {
  buildSql,
  parseCommand,
  printableCommand,
  wranglerArgs,
  type Command,
} from "./research-admin.ts";

const TAG_A = "0123456789ab";
const TAG_B = "fedcba987654";
const parse = (...argv: string[]) => parseCommand(argv);
const cmd = (...argv: string[]): Command => {
  const p = parse(...argv);
  if (!p.ok) throw new Error(p.error);
  return p.command;
};

describe("research-admin 명령 해석", () => {
  it("devices set: 쉼표 또는 공백으로 나눈 12자 소문자 16진 최대 5개", () => {
    expect(cmd("devices", "set", TAG_A)).toEqual({ kind: "devices_set", tags: [TAG_A] });
    expect(cmd("devices", "set", `${TAG_A},${TAG_B}`)).toEqual({
      kind: "devices_set",
      tags: [TAG_A, TAG_B],
    });
    expect(cmd("devices", "set", TAG_A, TAG_B)).toEqual({
      kind: "devices_set",
      tags: [TAG_A, TAG_B],
    });
    const bad = [
      [],
      ["0123456789a"], // 11자
      ["0123456789abc"], // 13자
      ["0123456789AB"], // 대문자
      ["0123456789zz"], // 16진 아님
      [TAG_A, TAG_A], // 겹침
      [`${TAG_A},,${TAG_B}`], // 쉼표 연속(빈 조각)
      [`${TAG_A},`], // 끝 쉼표
      [`,${TAG_A}`], // 앞 쉼표
      [TAG_A, ""], // 빈 인자
      [""],
      ["000000000001,000000000002,000000000003,000000000004,000000000005,000000000006"], // 6개
      [`${TAG_A}'; DROP TABLE app_setting; --`],
    ];
    for (const rest of bad) expect(parse("devices", "set", ...rest).ok, rest.join()).toBe(false);
    expect(parse("devices", "set", `${TAG_A},,${TAG_B}`)).toEqual({
      ok: false,
      error: "표시값 사이에 빈 칸이 있어요(쉼표가 연속이거나 끝에 있어요)",
    });
  });

  it("devices clear · on · off · unconfirmed show|hide · moved", () => {
    expect(cmd("devices", "clear")).toEqual({ kind: "devices_clear" });
    expect(cmd("on")).toEqual({ kind: "on" });
    expect(cmd("off")).toEqual({ kind: "off" });
    expect(cmd("unconfirmed", "show")).toEqual({ kind: "unconfirmed", show: true });
    expect(cmd("unconfirmed", "hide")).toEqual({ kind: "unconfirmed", show: false });
    expect(cmd("moved", "3", "5", "3")).toEqual({ kind: "moved", ids: [3, 5] });
    for (const argv of [
      [],
      ["devices"],
      ["devices", "clear", "x"],
      ["on", "x"],
      ["unconfirmed"],
      ["unconfirmed", "maybe"],
      ["moved"],
      ["moved", "0"],
      ["moved", "-1"],
      ["moved", "1.5"],
      ["moved", "1; DROP TABLE evidence_found"],
      ["moved", "1000000000"],
      ["moved", ...Array.from({ length: 51 }, (_, i) => String(i + 1))],
      ["nope"],
    ])
      expect(parse(...argv).ok, argv.join(" ")).toBe(false);
  });

  it("--local 은 로컬, 기본과 --remote 는 운영(출력만), 둘 다·모르는 플래그는 거부", () => {
    expect(parse("on", "--local")).toMatchObject({ ok: true, target: "local" });
    expect(parse("on", "--remote")).toMatchObject({ ok: true, target: "remote" });
    expect(parse("on")).toMatchObject({ ok: true, target: "remote" });
    expect(parse("on", "--local", "--remote").ok).toBe(false);
    expect(parse("on", "--force").ok).toBe(false);
  });
});

describe("research-admin SQL", () => {
  const now = new Date("2026-12-10T01:02:03.000Z");
  it("설정은 app_setting 에 ON CONFLICT 로 넣고, 끄기·지우기는 그 행을 지운다", () => {
    expect(buildSql({ kind: "devices_set", tags: [TAG_A, TAG_B] }, now)).toBe(
      `INSERT INTO app_setting (key, value) VALUES ('admin_device_tags', '${TAG_A},${TAG_B}') ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    expect(buildSql({ kind: "devices_clear" }, now)).toBe(
      "DELETE FROM app_setting WHERE key = 'admin_device_tags'",
    );
    expect(buildSql({ kind: "on" }, now)).toBe(
      "INSERT INTO app_setting (key, value) VALUES ('research_ui', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
    expect(buildSql({ kind: "off" }, now)).toBe(
      "DELETE FROM app_setting WHERE key = 'research_ui'",
    );
    expect(buildSql({ kind: "unconfirmed", show: true }, now)).toBe(
      "DELETE FROM app_setting WHERE key = 'research_show_unconfirmed'",
    );
    expect(buildSql({ kind: "unconfirmed", show: false }, now)).toBe(
      "INSERT INTO app_setting (key, value) VALUES ('research_show_unconfirmed', '0') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    );
  });

  it("moved: 확인된 행에만 지금 시각(UTC ISO)을 적는다", () => {
    expect(buildSql({ kind: "moved", ids: [3, 5] }, now)).toBe(
      "UPDATE evidence_found SET moved_at = '2026-12-10T01:02:03.000Z' WHERE id IN (3,5) AND status = 'confirmed'",
    );
  });

  it("wrangler 인자(셸 없음)와 복사용 한 줄 명령", () => {
    const sql = buildSql({ kind: "on" }, now);
    expect(wranglerArgs("local", sql)).toEqual([
      "d1",
      "execute",
      "DB",
      "--local",
      "--command",
      sql,
    ]);
    expect(wranglerArgs("remote", sql).slice(0, 4)).toEqual(["d1", "execute", "DB", "--remote"]);
    expect(printableCommand("remote", sql)).toBe(
      `npx wrangler d1 execute DB --remote --command "${sql}"`,
    );
    expect(sql).not.toContain('"'); // 큰따옴표로 감싸도 깨지지 않는다
  });
});
