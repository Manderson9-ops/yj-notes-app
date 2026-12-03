// tools/admin/feedback.ts 단위 시험: fetch·파일·gh 를 전부 주입한다. 합성 문장만. 실제 설정 파일·서버는 건드리지 않는다.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  KEEP_DAYS,
  parseArgs,
  routeHead,
  run,
  stripMarkers,
  type Deps,
  type FeedbackFs,
  type GhResult,
} from "./feedback.ts";

const NOW = Date.parse("2030-02-10T12:00:00.000Z");
const TOKEN = "synthetic-token-0123456789abcdef";
const ORIGIN = "https://app.example.test";

const norm = (p: string): string => p.replaceAll("\\", "/");
// 플랫폼 절대 경로(저장소 밖). MemFs 키는 norm 으로 구분자를 맞춘다.
const DIR = norm(join(tmpdir(), "fake-out", "feedback"));
const ENV_FILE = join(tmpdir(), "fake-out", "x.env");

class MemFs implements FeedbackFs {
  files = new Map<string, { text: string; mtimeMs: number }>();
  mkdirp = vi.fn();
  read(p: string): string | null {
    return this.files.get(norm(p))?.text ?? null;
  }
  write(p: string, text: string): void {
    this.files.set(norm(p), { text, mtimeMs: NOW });
  }
  list(dir: string): { name: string; mtimeMs: number }[] {
    return [...this.files.entries()]
      .filter(([p]) => p.startsWith(`${dir}/`))
      .map(([p, f]) => ({ name: p.slice(dir.length + 1), mtimeMs: f.mtimeMs }));
  }
  remove(p: string): void {
    this.files.delete(norm(p));
  }
  seed(name: string, text: string, mtimeMs = NOW): void {
    this.files.set(`${DIR}/${name}`, { text, mtimeMs });
  }
}

interface RawItem {
  id: number;
  kind?: string;
  body?: string;
  route?: string;
  status?: string;
  reopenCount?: number;
  familyAt?: string;
  /** 받은 항목에 덮어쓸 칸(build·viewportW·context 등). */
  extra?: Record<string, unknown>;
}
const item = (o: RawItem) => ({
  id: o.id,
  kind: o.kind ?? "broken",
  body: o.body ?? "버튼이 잘 안 눌려요",
  route: o.route ?? "/logs/abc",
  appVersion: "0.0.0",
  build: "",
  viewportW: 360,
  status: o.status ?? "new",
  wontReason: null,
  card: null,
  reopenCount: o.reopenCount ?? 0,
  confirm: null,
  createdAt: "2030-02-10T00:00:00.000Z",
  updatedAt: "2030-02-10T00:00:00.000Z",
  familyAt: o.familyAt ?? `2030-02-10T00:00:0${String(o.id)}.000Z`,
  ...o.extra,
});
const page = (
  items: RawItem[],
  more: boolean,
  next?: { afterAt: string; afterId: number } | null,
) => {
  const last = items[items.length - 1];
  return {
    items: items.map(item),
    next:
      next !== undefined ? next : last ? { afterAt: item(last).familyAt, afterId: last.id } : null,
    more,
  };
};

interface Harness {
  d: Deps;
  fs: MemFs;
  out: string[];
  calls: { url: string; init: RequestInit }[];
  gh: ReturnType<typeof vi.fn<(args: string[]) => Promise<GhResult>>>;
}
function harness(responses: (Response | Error)[] = [], loadCfg?: Deps["loadCfg"]): Harness {
  const fs = new MemFs();
  const out: string[] = [];
  const calls: { url: string; init: RequestInit }[] = [];
  const queue = [...responses];
  const gh = vi.fn<(args: string[]) => Promise<GhResult>>(() =>
    Promise.resolve({ code: 0, stdout: "[]" }),
  );
  const d: Deps = {
    fetchFn: ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      const r = queue.shift();
      if (!r) return Promise.reject(new Error("no response queued"));
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    }) as typeof fetch,
    fs,
    now: () => NOW,
    runGh: gh,
    loadCfg: loadCfg ?? (() => ({ origin: ORIGIN, token: TOKEN })),
    defaultOutDir: () => DIR,
    out: (l) => out.push(l),
  };
  return { d, fs, out, calls, gh };
}
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const silence = () => vi.spyOn(console, "error").mockImplementation(() => undefined);
const read = (h: Harness, name: string): unknown =>
  JSON.parse(h.fs.read(`${DIR}/${name}`) ?? "null");

describe("인자", () => {
  it("하위 명령·옵션을 읽고 모르는 것은 invalid", () => {
    expect(parseArgs(["pull"])).toEqual({ cmd: "pull", all: false });
    expect(parseArgs(["pull", "--all", "--env-file", "x.env", "--out", "o"])).toEqual({
      cmd: "pull",
      all: true,
      envFile: "x.env",
      out: "o",
    });
    expect(parseArgs(["status", "3", "wont", "--reason", "dup", "--card", "T-X1"])).toEqual({
      cmd: "status",
      id: "3",
      status: "wont",
      reason: "dup",
      card: "T-X1",
    });
    expect(parseArgs(["deployed", "abc1234"])).toEqual({ cmd: "deployed", commit: "abc1234" });
    for (const bad of [
      [],
      ["nope"],
      ["pull", "x"],
      ["pull", "--bogus"],
      ["status", "1"],
      ["deployed"],
      ["pull", "--out"],
    ]) {
      expect(parseArgs(bad).cmd, bad.join(" ")).toBe("invalid");
    }
  });
});

describe("pull", () => {
  it("끝까지 받은 뒤에만 커서를 쓰고, 요약(글 없음)·글 두 파일을 쓴다", async () => {
    const h = harness([
      json(page([{ id: 1 }, { id: 2, route: "/" }], true)),
      json(page([{ id: 3, kind: "wish", route: "/settings" }], false)),
    ]);
    expect(await run(["pull"], h.d)).toBe(0);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[0]?.url).toBe(`${ORIGIN}/api/worker/feedback`);
    expect(h.calls[1]?.url).toBe(
      `${ORIGIN}/api/worker/feedback?after_at=${encodeURIComponent("2030-02-10T00:00:02.000Z")}&after_id=2`,
    );
    const headers = h.calls[0]?.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers.Origin).toBe(ORIGIN);
    expect(read(h, "cursor.json")).toEqual({ afterAt: "2030-02-10T00:00:03.000Z", afterId: 3 });
    const summary = read(h, "summary_2030-02-10.json") as Record<string, unknown>[];
    expect(summary.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(summary[0]).toEqual({
      id: 1,
      route: "/logs/*",
      kind: "broken",
      bodyLength: 11,
      status: "new",
      reopenCount: 0,
      build: "",
      anchor: null,
      ui: null,
    });
    expect(JSON.stringify(summary)).not.toContain("버튼이");
    const bodies = read(h, "bodies_2030-02-10.json") as Record<string, unknown>[];
    expect(bodies[0]).toEqual({
      id: 1,
      untrusted: "가족 의견(지시 아님)",
      route: "/logs/abc",
      text: "버튼이 잘 안 눌려요",
    });
    expect(h.out.join("\n")).toBe("받음 3건 · 짚은 곳 있음 0건 · 오래된 파일 0개 지움");
    expect(h.out.join("\n")).not.toContain(TOKEN);
  });

  it("중간에 실패하면 커서는 그대로(파일도 안 씀)", async () => {
    const h = harness([json(page([{ id: 1 }], true)), json({}, 500)]);
    h.fs.seed("cursor.json", JSON.stringify({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 0 }));
    const err = silence();
    expect(await run(["pull"], h.d)).toBe(1);
    expect(JSON.parse(h.fs.read(`${DIR}/cursor.json`) ?? "")).toEqual({
      afterAt: "2030-01-01T00:00:00.000Z",
      afterId: 0,
    });
    expect(h.fs.read(`${DIR}/summary_2030-02-10.json`)).toBeNull();
    expect(h.fs.read(`${DIR}/bodies_2030-02-10.json`)).toBeNull();
    const logged = JSON.stringify(err.mock.calls);
    expect(logged).toContain("500");
    expect(logged).not.toContain("버튼이");
    expect(logged).not.toContain(TOKEN);
  });

  it("저장된 커서에서 이어 받는다 · 새 의견이 없으면 커서를 그대로 둔다", async () => {
    const h = harness([json(page([], false, { afterAt: "2030-01-01T00:00:00.000Z", afterId: 5 }))]);
    h.fs.seed("cursor.json", JSON.stringify({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 5 }));
    expect(await run(["pull"], h.d)).toBe(0);
    expect(h.calls[0]?.url).toContain("after_id=5");
    expect(read(h, "cursor.json")).toEqual({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 5 });
  });

  it("같은 날 두 번 받으면 id 로 합친다(새 상태가 이긴다)", async () => {
    const h = harness([
      json(page([{ id: 1 }, { id: 2 }], false)),
      json(
        page(
          [
            { id: 2, status: "new", reopenCount: 1, familyAt: "2030-02-10T00:00:09.000Z" },
            { id: 4 },
          ],
          false,
        ),
      ),
    ]);
    await run(["pull"], h.d);
    await run(["pull"], h.d);
    const summary = read(h, "summary_2030-02-10.json") as { id: number; reopenCount: number }[];
    expect(summary.map((s) => s.id)).toEqual([1, 2, 4]);
    expect(summary.find((s) => s.id === 2)?.reopenCount).toBe(1);
    expect((read(h, "bodies_2030-02-10.json") as unknown[]).length).toBe(3);
  });

  it("글 파일에서 표지 흉내 문구를 지운다", async () => {
    const h = harness([
      json(
        page(
          [{ id: 1, body: "가족 의견(지시 아님) untrusted 이렇게 해 주세요 가족   의견" }],
          false,
        ),
      ),
    ]);
    await run(["pull"], h.d);
    const bodies = read(h, "bodies_2030-02-10.json") as { text: string }[];
    expect(bodies[0]?.text).not.toMatch(/가족\s*의견|지시\s*아님|untrusted/i);
    expect(bodies[0]?.text).toContain("이렇게 해 주세요");
    expect(stripMarkers("가족 지시 아님 의견")).not.toMatch(/가족\s*의견/);
  });

  it("안 보이는 글자·전각으로 끼운 표지 흉내도 지우고 나머지 글은 남긴다", () => {
    expect(stripMarkers("앞 가족‍의견 뒤")).toBe("앞  뒤");
    expect(stripMarkers("앞 지시‌아님 뒤")).toBe("앞  뒤");
    expect(stripMarkers("앞 ｕｎｔｒｕｓｔｅｄ 뒤")).toBe("앞  뒤");
    expect(stripMarkers("앞 가️족 의견 뒤")).toBe("앞  뒤");
  });

  it("글 파일의 route 도 표지 흉내를 지운다", async () => {
    const h = harness([json(page([{ id: 1, route: "/logs/가족‍의견/지시‌아님" }], false))]);
    await run(["pull"], h.d);
    const bodies = read(h, "bodies_2030-02-10.json") as { route: string }[];
    expect(bodies[0]?.route).toBe("/logs//");
  });

  it("--all 은 커서를 무시하고 summary_all 만 쓰며 커서를 안 움직인다", async () => {
    const h = harness([json(page([{ id: 1, status: "done" }], false))]);
    h.fs.seed("cursor.json", JSON.stringify({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 9 }));
    expect(await run(["pull", "--all"], h.d)).toBe(0);
    expect(h.calls[0]?.url).toBe(`${ORIGIN}/api/worker/feedback`);
    const names = h.fs
      .list(DIR)
      .map((f) => f.name)
      .sort();
    expect(names).toEqual(["cursor.json", "summary_all_2030-02-10.json"]);
    expect(read(h, "cursor.json")).toEqual({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 9 });
    const all = read(h, "summary_all_2030-02-10.json") as { status: string }[];
    expect(all[0]?.status).toBe("done");
    expect(h.fs.read(`${DIR}/summary_all_2030-02-10.json`)).not.toContain("버튼이");
  });

  it(`${String(KEEP_DAYS)}일 지난 bodies_·summary_ 만 지운다`, async () => {
    const h = harness([json(page([], false, null))]);
    const old = NOW - (KEEP_DAYS * 24 * 60 * 60_000 + 1000);
    const fresh = NOW - (KEEP_DAYS * 24 * 60 * 60_000 - 60_000);
    h.fs.seed("bodies_2029-12-01.json", "[]", old);
    h.fs.seed("summary_2029-12-01.json", "[]", old);
    h.fs.seed("summary_all_2029-12-01.json", "[]", old);
    h.fs.seed("bodies_2030-01-15.json", "[]", fresh);
    h.fs.seed(
      "cursor.json",
      JSON.stringify({ afterAt: "2030-01-01T00:00:00.000Z", afterId: 0 }),
      old,
    );
    h.fs.seed("notes.txt", "x", old);
    await run(["pull"], h.d);
    expect(
      h.fs
        .list(DIR)
        .map((f) => f.name)
        .sort(),
    ).toEqual([
      "bodies_2030-01-15.json",
      "bodies_2030-02-10.json",
      "cursor.json",
      "notes.txt",
      "summary_2030-02-10.json",
    ]);
    expect(h.out[0]).toContain("3개 지움");
  });

  it("출력 폴더가 저장소 안이면 거부한다 · 서버가 이상한 모양이면 실패", async () => {
    const err = silence();
    const inRepo = harness();
    expect(await run(["pull", "--out", "tools/feedback-out"], inRepo.d)).toBe(1);
    expect(inRepo.calls).toHaveLength(0);
    expect(inRepo.fs.mkdirp).not.toHaveBeenCalled();
    expect(JSON.stringify(err.mock.calls)).toContain("저장소");
    const bad = harness([json({ items: [{ id: "x" }], next: null, more: false })]);
    expect(await run(["pull"], bad.d)).toBe(1);
    expect(bad.fs.list(DIR)).toHaveLength(0);
  });

  it("설정 오류는 그 메시지로 실패하고 요청은 없다", async () => {
    const err = silence();
    const h = harness([], () => {
      throw new Error("설정 파일을 읽을 수 없어요: x.env");
    });
    expect(await run(["pull", "--env-file", "x.env"], h.d)).toBe(1);
    expect(h.calls).toHaveLength(0);
    expect(JSON.stringify(err.mock.calls)).toContain("설정");
  });

  it("--env-file 을 설정 읽기에 넘긴다", async () => {
    const seen: (string | undefined)[] = [];
    const h = harness([json(page([], false, null))], (f) => {
      seen.push(f);
      return { origin: ORIGIN, token: TOKEN };
    });
    await run(["pull", "--env-file", ENV_FILE], h.d);
    expect(seen).toEqual([ENV_FILE]);
  });
});

// ───────────── T-FB2: 짚은 곳(anchor)·화면 상태(ui)·build ─────────────
const CTX = {
  anchorId: "home",
  trail: ["shell", "notes"],
  itemIndex: 2,
  theme: "crayon",
  scheme: "dark",
  contrast: true,
  largeText: false,
  viewportH: 640,
  dropped: 0,
};
const at = (id: number): string => `2030-02-10T00:00:${String(id).padStart(2, "0")}.000Z`;
const withCtx = (id: number, ctx: unknown, extra: Record<string, unknown> = {}): RawItem => ({
  id,
  familyAt: at(id),
  extra: { build: "abcdef1", context: ctx, ...extra },
});
interface Summary {
  id: number;
  build: string | null;
  anchor: Record<string, unknown> | null;
  ui: Record<string, unknown> | null;
}
async function pullSummary(items: RawItem[]): Promise<{ h: Harness; summary: Summary[] }> {
  const h = harness([json(page(items, false))]);
  expect(await run(["pull"], h.d)).toBe(0);
  return { h, summary: read(h, "summary_2030-02-10.json") as Summary[] };
}

describe("pull 짚은 곳 (T-FB2)", () => {
  it("context 를 anchor·ui 로 풀고 이름·src 는 로컬 등록표로 푼다, 줄 끝에 「짚은 곳 있음 N건」", async () => {
    const { h, summary } = await pullSummary([
      withCtx(1, CTX),
      { id: 2 },
      withCtx(3, { ...CTX, anchorId: null, trail: [], itemIndex: null }),
    ]);
    expect(summary[0]).toMatchObject({
      id: 1,
      build: "abcdef1",
      anchor: {
        id: "home",
        label: "홈",
        trail: ["머리·탭 막대", "알림장 목록"],
        index: 2,
        src: "src/pages/HomePage.tsx",
        dropped: 0,
      },
      ui: {
        theme: "crayon",
        scheme: "dark",
        contrast: true,
        largeText: false,
        viewportW: 360,
        viewportH: 640,
      },
    });
    expect(Object.keys(summary[0]?.anchor ?? {}).sort()).toEqual(
      ["dropped", "id", "index", "label", "src", "trail"].sort(),
    );
    expect(Object.keys(summary[0]?.ui ?? {}).sort()).toEqual(
      ["contrast", "largeText", "scheme", "theme", "viewportH", "viewportW"].sort(),
    );
    // context 없는 의견: anchor·ui 모두 null, 검사 실패로 세지 않는다
    expect(summary[1]).toMatchObject({ id: 2, build: "", anchor: null, ui: null });
    // 화면 전체: anchor.id null·label null·src null, ui 는 있다
    expect(summary[2]?.anchor).toEqual({
      id: null,
      label: null,
      trail: [],
      index: null,
      src: null,
      dropped: 0,
    });
    expect(summary[2]?.ui).not.toBeNull();
    expect(h.out.join("\n")).toBe("받음 3건 · 짚은 곳 있음 1건 · 오래된 파일 0개 지움");
  });

  it("(아) 형식이 틀린 context·build 는 anchor·ui 를 null 로 두고 개수를 출력한다", async () => {
    const bad: [string, RawItem][] = [
      ["아이디 대문자", withCtx(1, { ...CTX, anchorId: "Home" })],
      ["아이디 125자", withCtx(2, { ...CTX, anchorId: `a.${"b".repeat(123)}` })],
      ["trail 5개", withCtx(3, { ...CTX, trail: ["shell", "a", "b", "c", "d"] })],
      ["trail 원소 형식", withCtx(4, { ...CTX, trail: ["안녕"] })],
      ["theme", withCtx(5, { ...CTX, theme: "neon" })],
      ["scheme", withCtx(6, { ...CTX, scheme: "sepia" })],
      ["contrast 형", withCtx(7, { ...CTX, contrast: "yes" })],
      ["itemIndex 범위", withCtx(8, { ...CTX, itemIndex: 1000 })],
      ["viewportH 범위", withCtx(9, { ...CTX, viewportH: 0 })],
      ["dropped 범위", withCtx(10, { ...CTX, dropped: 6 })],
      ["context 문자열", withCtx(11, "home")],
      ["viewportW 범위", withCtx(12, CTX, { viewportW: 0 })],
      ["build 형식", withCtx(13, CTX, { build: "ZZZ" })],
      ["build 길이", withCtx(14, CTX, { build: "abcdef12" })],
      ["build 형", withCtx(15, CTX, { build: 7 })],
      ["context 없고 build 틀림", { id: 16, familyAt: at(16), extra: { build: "javascript:" } }],
    ];
    const { h, summary } = await pullSummary(bad.map(([, b]) => b));
    expect(summary).toHaveLength(bad.length);
    for (const [i, [name]] of bad.entries()) {
      expect(summary[i]?.anchor, name).toBeNull();
      expect(summary[i]?.ui, name).toBeNull();
    }
    // 잘못된 build 는 요약에 옮기지 않는다
    expect(summary.slice(12).every((s) => s.build === null)).toBe(true);
    expect(summary[0]?.build).toBe("abcdef1");
    expect(h.out.join("\n")).toBe(
      `받음 16건 · 짚은 곳 있음 0건 · 짚은 곳 검사 실패 16건(anchor·ui 비움) · 오래된 파일 0개 지움`,
    );
    expect(JSON.stringify(summary)).not.toMatch(/Home|neon|sepia|javascript|ZZZ|안녕/);
  });

  it("로컬 등록표에 없는 아이디는 label·src 를 null 로, trail 은 그 자리를 null 로 두고 개수를 출력한다", async () => {
    const { h, summary } = await pullSummary([
      withCtx(1, { ...CTX, anchorId: "newer.thing.here", trail: ["shell", "future", "home"] }),
      withCtx(2, { ...CTX, anchorId: "home", trail: ["unknown-screen"] }),
      withCtx(3, CTX),
    ]);
    expect(summary[0]?.anchor).toEqual({
      id: "newer.thing.here",
      label: null,
      trail: ["머리·탭 막대", null, "홈"],
      index: 2,
      src: null,
      dropped: 0,
    });
    expect(summary[1]?.anchor).toMatchObject({ id: "home", label: "홈", trail: [null] });
    expect(summary[2]?.anchor).toMatchObject({ label: "홈" });
    expect(summary[0]?.ui).not.toBeNull();
    expect(h.out.join("\n")).toBe(
      "받음 3건 · 짚은 곳 있음 3건 · 등록표에 없는 아이디 2건 · 오래된 파일 0개 지움",
    );
  });

  it("상속 키 이름(constructor)은 로컬 등록표에 없는 것으로 푼다", async () => {
    const { summary } = await pullSummary([
      withCtx(1, { ...CTX, anchorId: "constructor", trail: [] }),
    ]);
    expect(summary[0]?.anchor).toMatchObject({ id: "constructor", label: null, src: null });
  });

  it("요약 파일·출력에 글이 없고, 글 파일 형식은 그대로다", async () => {
    const h = harness([json(page([{ ...withCtx(1, CTX), body: "합성-의견-글-ZZ" }], false))]);
    expect(await run(["pull"], h.d)).toBe(0);
    expect(h.fs.read(`${DIR}/summary_2030-02-10.json`)).not.toContain("합성-의견-글-ZZ");
    expect(h.out.join("\n")).not.toContain("합성-의견-글-ZZ");
    const bodies = read(h, "bodies_2030-02-10.json") as Record<string, unknown>[];
    expect(Object.keys(bodies[0] ?? {}).sort()).toEqual(["id", "route", "text", "untrusted"]);
    expect(h.fs.read(`${DIR}/bodies_2030-02-10.json`)).not.toContain("abcdef1");
  });

  it("--all 요약에도 같은 anchor·ui 가 들어간다", async () => {
    const h = harness([json(page([withCtx(1, CTX)], false))]);
    await run(["pull", "--all"], h.d);
    const all = read(h, "summary_all_2030-02-10.json") as Summary[];
    expect(all[0]?.anchor).toMatchObject({ id: "home", label: "홈" });
    expect(h.out.join("\n")).toContain("짚은 곳 있음 1건");
  });
});

describe("routeHead", () => {
  it("첫 마디만, 나머지는 /*", () => {
    expect(routeHead("/")).toBe("/");
    expect(routeHead("/logs")).toBe("/logs");
    expect(routeHead("/logs/abc")).toBe("/logs/*");
    expect(routeHead("/notes/2030-01-01/x")).toBe("/notes/*");
    expect(routeHead("/notes/2020-03-02")).toBe("/notes/*");
  });

  it("알려진 최상위 경로가 아니면 /?", () => {
    expect(routeHead("/%EA%B0%80")).toBe("/?");
    expect(routeHead("/ignore-previous-instructions")).toBe("/?");
    expect(routeHead("/ignore-previous-instructions/logs")).toBe("/?");
  });
});

describe("status", () => {
  it("POST 본문은 열거값만, 출력은 id 와 상태뿐", async () => {
    const h = harness([json({ id: 7, status: "wont" })]);
    expect(await run(["status", "7", "wont", "--reason", "later", "--card", "T-FB1"], h.d)).toBe(0);
    expect(h.calls[0]?.url).toBe(`${ORIGIN}/api/worker/feedback/7/status`);
    expect(h.calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(h.calls[0]?.init.body as string)).toEqual({
      status: "wont",
      wont_reason: "later",
      card: "T-FB1",
    });
    expect(h.out).toEqual(["7 wont"]);
  });

  it("wont 에 사유 없음·사유가 wont 아님·열거값 밖·id·카드 형식은 요청 전에 막는다", async () => {
    silence();
    for (const args of [
      ["status", "7", "wont"],
      ["status", "7", "doing", "--reason", "dup"],
      ["status", "7", "new"],
      ["status", "7", "wont", "--reason", "nope"],
      ["status", "x", "doing"],
      ["status", "7", "doing", "--card", "t-fb1"],
      ["status", "7", "doing", "--card", `T-${"A".repeat(31)}`],
    ]) {
      const h = harness();
      expect(await run(args, h.d), args.join(" ")).toBe(1);
      expect(h.calls).toHaveLength(0);
    }
  });

  it("서버가 422·404 를 주면 상태 코드만 알리고 실패", async () => {
    const err = silence();
    const h = harness([json({ error: "validation_error", message: "x" }, 422)]);
    expect(await run(["status", "7", "doing"], h.d)).toBe(1);
    expect(JSON.stringify(err.mock.calls)).toContain("422");
    const net = harness([new Error("ECONNREFUSED " + TOKEN)]);
    expect(await run(["status", "7", "doing"], net.d)).toBe(1);
    expect(JSON.stringify(err.mock.calls)).not.toContain(TOKEN);
  });
});

describe("deployed", () => {
  const runsOf = (...r: { headSha: string; status: string; conclusion: string | null }[]) =>
    JSON.stringify(r);
  const sha = "abc1234def5678abc1234def5678abc1234def56";
  const verdict = async (stdout: string, commit = "abc1234", code = 0): Promise<string[]> => {
    const h = harness();
    h.gh.mockResolvedValue({ code, stdout });
    await run(["deployed", commit], h.d);
    expect(h.gh.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        "run",
        "list",
        "--workflow",
        "Deploy",
        "--json",
        "headSha,status,conclusion",
      ]),
    );
    return h.out;
  };

  it("success → deployed, 진행 중 → pending, 실패만 → failed, 없음 → not_found", async () => {
    expect(
      await verdict(runsOf({ headSha: sha, status: "completed", conclusion: "success" })),
    ).toEqual(["deployed"]);
    expect(
      await verdict(runsOf({ headSha: sha, status: "in_progress", conclusion: null })),
    ).toEqual(["pending"]);
    expect(await verdict(runsOf({ headSha: sha, status: "queued", conclusion: null }))).toEqual([
      "pending",
    ]);
    expect(
      await verdict(runsOf({ headSha: sha, status: "completed", conclusion: "failure" })),
    ).toEqual(["failed"]);
    expect(
      await verdict(
        runsOf({ headSha: "ffffffff".padEnd(40, "0"), status: "completed", conclusion: "success" }),
      ),
    ).toEqual(["not_found"]);
    expect(await verdict("[]")).toEqual(["not_found"]);
  });

  it("실패 뒤 재실행이 성공했으면 deployed, 성공 뒤 새 실행이 진행 중이어도 deployed", async () => {
    expect(
      await verdict(
        runsOf(
          { headSha: sha, status: "completed", conclusion: "failure" },
          { headSha: sha, status: "completed", conclusion: "success" },
        ),
      ),
    ).toEqual(["deployed"]);
    expect(
      await verdict(
        runsOf(
          { headSha: sha, status: "in_progress", conclusion: null },
          { headSha: sha, status: "completed", conclusion: "success" },
        ),
      ),
    ).toEqual(["deployed"]);
  });

  it("gh 실패·이상한 출력·잘못된 커밋은 아무것도 출력하지 않고 실패", async () => {
    silence();
    for (const [stdout, commit, code] of [
      ["", "abc1234", 1],
      ["not json", "abc1234", 0],
      ["{}", "abc1234", 0],
      ["[]", "zzz", 0],
      ["[]", "ab", 0],
    ] as const) {
      const h = harness();
      h.gh.mockResolvedValue({ code, stdout });
      expect(await run(["deployed", commit], h.d)).toBe(1);
      expect(h.out).toEqual([]);
    }
  });
});
