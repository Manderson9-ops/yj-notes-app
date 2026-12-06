// 짚을 곳 등록표 ↔ 소스(docs/06 §2-4 「등록표 ↔ 소스」). 합성 값만.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasForbiddenWord } from "../../../shared/ask-forbidden";
import { FEEDBACK_ANCHORS, isKnownAnchor } from "../../../shared/feedback-anchors";
import { ELEMENT_ID_RE, SCREEN_ID_RE, isAnchorIdFormat } from "../../../shared/feedback-enums";
import { NAMES, nameOf } from "./anchorNames";

const ROOT = process.cwd();

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const sources = walk(join(ROOT, "src"))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => ({
    file: f.slice(ROOT.length + 1).replaceAll("\\", "/"),
    text: readFileSync(f, "utf8"),
  }));

/** `data-fb`·`fb` 뒤에 오는 값. 글자 그대로("…")이거나, 아이디를 그대로 넘기는 식별자·`a.b` 경로({fb}, {t.fb})만 허용한다. */
const USE =
  /(?:\bdata-fb|\bfb)\s*(=|:)\s*(?:"([^"]*)"|\{\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\}|(\S+))/g;

interface Use {
  file: string;
  /** 글자 그대로의 값 */
  literal?: string;
  /** 식이라서 시험이 실패해야 하는 것 */
  expr?: string;
}

function usesIn(file: string, text: string): Use[] {
  const out: Use[] = [];
  for (const m of text.matchAll(USE)) {
    if (m[2] !== undefined) out.push({ file, literal: m[2] });
    else if (m[3] !== undefined)
      continue; // {fb}, {t.fb}: 타입 FbId 로 묶인 값을 그대로 넘긴다
    else if (m[1] === ":" && (m[4] ?? "").startsWith("FbId"))
      continue; // 타입 선언
    else if (m[1] === "=" || /^["'`{]/.test(m[4] ?? "")) out.push({ file, expr: m[4] ?? "" });
  }
  return out;
}

const uses = sources.flatMap((s) => usesIn(s.file, s.text));

describe("등록표 ↔ 소스", () => {
  it("소스를 실제로 읽었다(빈 결과로 통과하지 않는다)", () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(uses.filter((u) => u.literal !== undefined).length).toBeGreaterThan(100);
  });

  it('retired 가 아닌 아이디마다 src 파일에 data-fb="<id>" 나 fb: "<id>"(fb="<id>") 가 글자 그대로 있다', () => {
    for (const [id, a] of Object.entries(FEEDBACK_ANCHORS)) {
      if ("retired" in a) continue;
      expect(existsSync(join(ROOT, a.src)), `${id} → ${a.src}`).toBe(true);
      const text = readFileSync(join(ROOT, a.src), "utf8");
      const hit = new RegExp(`(?:data-fb|\\bfb)\\s*[=:]\\s*"${id.replaceAll(".", "\\.")}"`).test(
        text,
      );
      expect(hit, `${id} 가 ${a.src} 에 없다`).toBe(true);
    }
  });

  it("src/** 의 모든 data-fb·fb 값은 문자열 상수이고 등록표에 있다(식이면 실패)", () => {
    const exprs = uses.filter((u) => u.expr !== undefined).map((u) => `${u.file}: ${u.expr ?? ""}`);
    expect(exprs).toEqual([]);
    const unknown = uses
      .filter((u) => u.literal !== undefined && !isKnownAnchor(u.literal))
      .map((u) => `${u.file}: ${u.literal ?? ""}`);
    expect(unknown).toEqual([]);
  });

  it("대조군: 식·템플릿·이어붙이기는 잡히고, 상수와 타입 선언은 통과한다", () => {
    const bad = (code: string) => usesIn("x.tsx", code).filter((u) => u.expr !== undefined).length;
    expect(bad("<a data-fb={`home.${x}`} />")).toBe(1);
    expect(bad('<a data-fb={"home." + x} />')).toBe(1);
    expect(bad("<a data-fb={cond ? 'a' : 'b'} />")).toBe(1);
    expect(bad("<a data-fb={f(x)} />")).toBe(1);
    expect(bad("<a fb={`a${b}`} />")).toBe(1);
    expect(bad('<a data-fb="home.ask" fb="home" />')).toBe(0);
    expect(bad("<a data-fb={fb} fb={t.fb} />")).toBe(0);
    expect(bad("const T = { fb: FbId; fb2: 1 }")).toBe(0);
    expect(bad('const T = { fb: "home.ask" }')).toBe(0);
  });

  it("아이디는 화면 아이디나 요소 아이디 형식이고, 요소 아이디의 첫 마디는 화면 아이디·shell·common 이다", () => {
    const screens = Object.keys(FEEDBACK_ANCHORS).filter((id) => !id.includes("."));
    for (const id of Object.keys(FEEDBACK_ANCHORS)) {
      expect(SCREEN_ID_RE.test(id) || ELEMENT_ID_RE.test(id), id).toBe(true);
      expect(isAnchorIdFormat(id), id).toBe(true);
      const head = id.split(".")[0] ?? "";
      expect(head === "common" || screens.includes(head), id).toBe(true);
    }
  });

  it("label 은 20자 이하이고 판정 어휘가 0건이다", () => {
    for (const [id, a] of Object.entries(FEEDBACK_ANCHORS)) {
      expect(a.label.length, id).toBeGreaterThan(0);
      expect(a.label.length, id).toBeLessThanOrEqual(20);
      expect(hasForbiddenWord(a.label), id).toBe(false);
    }
  });

  it("src 는 화면 코드로 들어가지 않는다: 등록표 파일은 가져오는 곳이 type 뿐이다", () => {
    const importers = sources.filter((s) =>
      /import\s+(?!type\b)[^;]*from\s+["'][^"']*feedback-anchors["']/.test(s.text),
    );
    expect(importers.map((s) => s.file)).toEqual([]);
  });
});

describe("이름 파생 맵(anchorNames.ts)", () => {
  const expected = Object.fromEntries(
    Object.entries(FEEDBACK_ANCHORS).map(([k, v]) => [k, v.label]),
  );

  it("등록표의 아이디 → label 과 같다(다르면 UPDATE_ANCHOR_NAMES=1 로 다시 만든다)", () => {
    if (process.env.UPDATE_ANCHOR_NAMES === "1") {
      const file = join(ROOT, "src/lib/feedback/anchorNames.ts");
      const body = Object.entries(expected)
        .map(([k, v]) => `  ${/^[a-z]+$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)},`)
        .join("\n");
      const text = readFileSync(file, "utf8").replace(
        /const NAMES: Readonly<Record<string, string>> = \{[\s\S]*?\n\};/,
        `const NAMES: Readonly<Record<string, string>> = {\n${body}\n};`,
      );
      writeFileSync(file, text);
      return;
    }
    expect(NAMES).toEqual(expected);
  });

  it("모르는 아이디·상속 키는 undefined 다", () => {
    expect(nameOf("home")).toBe("홈");
    expect(nameOf("nope.nope")).toBeUndefined();
    expect(nameOf("constructor")).toBeUndefined();
    expect(nameOf("__proto__")).toBeUndefined();
  });

  it("첫 5줄 안에 font-subset: skip 이 있다(장식 글꼴에 넣지 않는다)", () => {
    const head = readFileSync(join(ROOT, "src/lib/feedback/anchorNames.ts"), "utf8")
      .split("\n")
      .slice(0, 5)
      .join("\n");
    expect(head).toMatch(/^\s*\/\/\s*font-subset:\s*skip\b/m);
  });
});
