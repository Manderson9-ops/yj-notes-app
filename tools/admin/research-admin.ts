// 앱 안 자료 찾기(T-G2) 운영 명령: 관리자 기기 등록, 켜기·끄기, 확인 전 자료 보이기, 정식 DB 로 옮긴 날 적기. docs/09 §5-4.
// 사용:
//   node tools/admin/research-admin.ts devices set <표시값>[,<표시값>…] [--local | --remote]
//   node tools/admin/research-admin.ts devices clear
//   node tools/admin/research-admin.ts on | off
//   node tools/admin/research-admin.ts unconfirmed show | hide
//   node tools/admin/research-admin.ts moved <자료 번호>…
// --local 은 로컬 D1 에서 실행하고, --remote(기본)는 운영 명령을 '출력만' 한다(자동 실행 안 함). 관리자가 직접 실행.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  ADMIN_TAGS_RE,
  SETTING_ADMIN_TAGS,
  SETTING_RESEARCH_UI,
  SETTING_SHOW_UNCONFIRMED,
} from "../../shared/research-schema.ts";

export type Target = "local" | "remote";

export type Command =
  | { kind: "devices_set"; tags: string[] }
  | { kind: "devices_clear" }
  | { kind: "on" }
  | { kind: "off" }
  | { kind: "unconfirmed"; show: boolean }
  | { kind: "moved"; ids: number[] };

export const MAX_TAGS = 5;
export const MAX_MOVED = 50;
const ID_MAX = 999_999_999;

const upsert = (key: string, value: string): string =>
  `INSERT INTO app_setting (key, value) VALUES ('${key}', '${value}') ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
const remove = (key: string): string => `DELETE FROM app_setting WHERE key = '${key}'`;

/** 실행할 SQL 한 문장. 값은 parseCommand 가 검사한 것(16진·정수·고정 문구)만 들어온다. */
export function buildSql(c: Command, now: Date = new Date()): string {
  switch (c.kind) {
    case "devices_set":
      return upsert(SETTING_ADMIN_TAGS, c.tags.join(","));
    case "devices_clear":
      return remove(SETTING_ADMIN_TAGS);
    case "on":
      return upsert(SETTING_RESEARCH_UI, "1");
    case "off":
      return remove(SETTING_RESEARCH_UI);
    case "unconfirmed":
      return c.show ? remove(SETTING_SHOW_UNCONFIRMED) : upsert(SETTING_SHOW_UNCONFIRMED, "0");
    case "moved":
      return `UPDATE evidence_found SET moved_at = '${now.toISOString()}' WHERE id IN (${c.ids.join(",")}) AND status = 'confirmed'`;
  }
}

export type Parsed = { ok: true; target: Target; command: Command } | { ok: false; error: string };

const USAGE =
  "사용법: node tools/admin/research-admin.ts <devices set <표시값>[,…] | devices clear | on | off | unconfirmed show|hide | moved <번호…>> [--local | --remote]";

/** 표시값 입력(쉼표 또는 공백으로 나눈 12자 소문자 16진, 최대 5개, 중복 없음). */
function parseTags(args: readonly string[]): string[] | string {
  const tags = args.flatMap((a) => a.split(","));
  if (args.length === 0) return "표시값이 없어요";
  if (tags.includes("")) return "표시값 사이에 빈 칸이 있어요(쉼표가 연속이거나 끝에 있어요)";
  if (tags.length > MAX_TAGS) return `표시값은 최대 ${String(MAX_TAGS)}개예요`;
  if (!ADMIN_TAGS_RE.test(tags.join(","))) return "표시값은 12자 소문자 16진 글자예요";
  if (new Set(tags).size !== tags.length) return "같은 표시값이 겹쳐요";
  return tags;
}

function parseIds(args: readonly string[]): number[] | string {
  if (args.length === 0) return "자료 번호가 없어요";
  if (args.length > MAX_MOVED) return `자료 번호는 한 번에 최대 ${String(MAX_MOVED)}개예요`;
  const ids: number[] = [];
  for (const a of args) {
    if (!/^[1-9]\d{0,8}$/.test(a) || Number(a) > ID_MAX) return "자료 번호는 양의 정수예요";
    ids.push(Number(a));
  }
  return [...new Set(ids)];
}

export function parseCommand(argv: readonly string[]): Parsed {
  const flags = argv.filter((a) => a.startsWith("--"));
  const args = argv.filter((a) => !a.startsWith("--"));
  if (flags.some((f) => f !== "--local" && f !== "--remote")) return { ok: false, error: USAGE };
  if (flags.includes("--local") && flags.includes("--remote")) return { ok: false, error: USAGE };
  const target: Target = flags.includes("--local") ? "local" : "remote";
  const done = (command: Command): Parsed => ({ ok: true, target, command });
  const [name, sub, ...rest] = args;
  if (name === "devices" && sub === "clear" && rest.length === 0)
    return done({ kind: "devices_clear" });
  if (name === "devices" && sub === "set") {
    const tags = parseTags(rest);
    return typeof tags === "string"
      ? { ok: false, error: tags }
      : done({ kind: "devices_set", tags });
  }
  if ((name === "on" || name === "off") && sub === undefined) return done({ kind: name });
  if (name === "unconfirmed" && (sub === "show" || sub === "hide") && rest.length === 0)
    return done({ kind: "unconfirmed", show: sub === "show" });
  if (name === "moved") {
    const ids = parseIds([...(sub === undefined ? [] : [sub]), ...rest]);
    return typeof ids === "string" ? { ok: false, error: ids } : done({ kind: "moved", ids });
  }
  return { ok: false, error: USAGE };
}

/** wrangler 인자 배열(셸을 거치지 않으므로 SQL 인용 문제가 없다). */
export function wranglerArgs(target: Target, sql: string): string[] {
  return ["d1", "execute", "DB", target === "local" ? "--local" : "--remote", "--command", sql];
}

/** 사람이 복사해 실행할 한 줄 명령(PowerShell/bash 공용: SQL 은 큰따옴표로 감쌈, SQL 안에는 큰따옴표가 없다). */
export function printableCommand(target: Target, sql: string): string {
  return `npx wrangler d1 execute DB --${target} --command "${sql}"`;
}

function main(): void {
  const parsed = parseCommand(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const sql = buildSql(parsed.command);
  if (parsed.target === "local") {
    const wrangler = resolve(import.meta.dirname, "../../node_modules/wrangler/bin/wrangler.js");
    const r = spawnSync(process.execPath, [wrangler, ...wranglerArgs("local", sql)], {
      stdio: "inherit",
    });
    process.exitCode = r.status ?? 1;
    return;
  }
  console.log("# 운영 DB (관리자가 직접 실행):");
  console.log(printableCommand("remote", sql));
}

if (import.meta.main) main();
