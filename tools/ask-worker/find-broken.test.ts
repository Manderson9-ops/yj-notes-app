// 깨진 진행 파일(docs/12 §9-3). 합성 값만 쓴다.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FindReportSchema, type FindReport } from "../../shared/research-schema.ts";
import { createFinder, type FinderHost, type FindResponse } from "./finder.ts";

function setup(answer: () => Promise<FindResponse> = () => Promise.resolve({ enabled: true })) {
  const home = mkdtempSync(join(tmpdir(), "yj-broken-"));
  const dir = join(home, "research-finds");
  mkdirSync(dir, { recursive: true });
  const sent: FindReport[] = [];
  const logs: string[] = [];
  const host = {
    options: {
      dir,
      report: (b: FindReport) => {
        sent.push(b);
        return answer();
      },
      knowledge: () => Promise.resolve([]),
      judgePrompt: "",
      deferHour: 23,
    },
    recordsDir: join(home, "research"),
    dailyMax: 5,
    now: () => new Date(2030, 0, 2, 9),
    log: (event: string, fields?: object) => logs.push(`${event} ${JSON.stringify(fields)}`),
    paused: () => false,
    blocked: () => true,
    denylist: () => [],
  } as unknown as FinderHost;
  const file = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    return join(dir, name);
  };
  return { finder: createFinder(host), sent, logs, file };
}
const signal = new AbortController().signal;
const BROKEN = '{"v":1,"topic":"합성 주제 문구';

describe("깨진 진행 파일", () => {
  it("이름에서 번호를 읽어 실패로 알리고 치운다", async () => {
    const s = setup();
    const cut = s.file("41-0.json", BROKEN);
    const wrong = s.file("42-7.json", "{}");
    await s.finder.idle(signal);
    expect(s.sent.map((r) => [r.questionId, r.turnId, r.status, r.code])).toEqual([
      [41, 0, "failed", "error"],
      [42, 7, "failed", "error"],
    ]);
    for (const r of s.sent) expect(FindReportSchema.safeParse(r).success).toBe(true);
    expect([existsSync(cut), existsSync(wrong)]).toEqual([false, false]);
    expect(s.logs.join("\n")).not.toContain("합성");
  });

  it("번호를 모르면 코드만 한 번 남기고 파일을 둔다", async () => {
    const s = setup();
    const odd = s.file("합성.json", BROKEN);
    const judge = s.file("_judge.json", BROKEN);
    await s.finder.idle(signal);
    await s.finder.idle(signal);
    expect(s.sent).toEqual([]);
    expect([existsSync(odd), existsSync(judge)]).toEqual([true, true]);
    expect(s.logs).toEqual([`research_step ${JSON.stringify({ step: "find", code: "bad_file" })}`]);
  });

  it("서버에 못 알렸으면 파일을 남겨 다음에 다시 보낸다", async () => {
    let fail = true;
    const s = setup(() =>
      fail ? Promise.reject(new Error("offline")) : Promise.resolve({ enabled: true }),
    );
    const path = s.file("43-0.json", BROKEN);
    await s.finder.idle(signal);
    expect(existsSync(path)).toBe(true);
    fail = false;
    await s.finder.idle(signal);
    expect(existsSync(path)).toBe(false);
  });

  it.each([404, 409])("서버에 질문이 없으면(%i) 치운다", async (status) => {
    const s = setup(() => Promise.reject(Object.assign(new Error("x"), { status })));
    const path = s.file("44-0.json", BROKEN);
    await s.finder.idle(signal);
    expect(existsSync(path)).toBe(false);
  });

  it("켤 때도 본다", async () => {
    const s = setup();
    const path = s.file("45-0.json", BROKEN);
    s.finder.resume(signal);
    await s.finder.settled();
    expect(s.sent[0]?.status).toBe("failed");
    expect(existsSync(path)).toBe(false);
  });
});
