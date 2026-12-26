// 동시에 찾기(T-K4, docs/11 §3-10)의 순수 함수: 앞 카드 값 바꾸기, 줄 세기, 갈래 정하기, 판정 뒤 정하기. 파일을 읽거나 쓰지 않는다.
import { GAP_KINDS, type ApprovedItem, type GapKind } from "../../shared/research-schema.ts";
import { orderKinds } from "../../shared/crisis.ts";
import type { UseClass } from "../../shared/research-hosts.ts";
import { modelKinds } from "./crisis.ts";
import type { Expansion } from "./expand.ts";
import {
  checkTopic,
  cleanWeb,
  DATE,
  hasDenied,
  LONG_NUMBER,
  ORG,
  PERSON,
  QUOTE_MAX,
} from "./research-text.ts";
import { storedLinkOnly } from "./research-grade.ts";
import { looksNamed } from "./topic-names.ts";
import { REPEAT_DAYS, type ResearchRecord } from "./research-store.ts";

export const GIST_MAX = 200;
export const JUDGE_LINES_MAX = 40;
export const FOUND_ROWS_MAX = 6;
export const SAY_MAX = 200;

export type Scope = "none" | "part" | "all";

export interface PlannedAsk {
  questionId: number;
  /** 첫 답은 0. */
  turnId: number;
  redFlag: boolean;
  parentCrisis: boolean;
  isBehavior: boolean;
  scope: Scope;
  domains: readonly string[];
  topic: string;
  asks: readonly GapKind[];
  /** 요지 만들기에만 쓰고 파일에 적지 않는다. */
  body: string;
  ageMonths: number | null;
  milestoneRefs: readonly string[];
}

export interface KnowledgeRow {
  itemId: string;
  kind: GapKind;
  topic: string;
  ageMin: number | null;
  ageMax: number | null;
  say: string;
  status: "sealed" | "confirmed" | "unconfirmed" | "held" | "dropped";
  usable: boolean;
  /** 고쳐 쓰기의 검토가 견줄 칸(T-K5). */
  doNotSay?: string;
  direction?: string;
  caution?: string;
}

const AGE_LINE = /현재 월령: (\d{1,3})개월/;
const REF_LINE = /^- \[ref: ([^\]]+)\]/;

/** 묶음 글 「## B-4. 이정표」 구역의 ref. */
export function milestoneRefsOf(pack: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of pack.split("\n")) {
    if (line.startsWith("## ")) inside = line.startsWith("## B-4. 이정표");
    else if (inside) {
      const ref = REF_LINE.exec(line)?.[1];
      if (ref) out.push(ref);
    }
  }
  return out;
}

/** 앞 카드의 값(질문 풀기·근거 묶음)을 이 카드의 형으로 바꾸는 자리. */
export function adaptPlan(o: {
  questionId: number;
  turnId: number;
  redFlag: boolean;
  expansion: Expansion;
  pack: string;
  body: string;
  /** 「양육 질문으로 답 받기」를 누른 질문: 모델 분류를 보지 않는다(T-K1). */
  parentingAsked?: boolean | undefined;
  /** 짧은 답에서 지금 카드가 위기 답일 때. */
  crisisCard?: boolean | undefined;
}): PlannedAsk {
  const e = o.expansion;
  const age = AGE_LINE.exec(o.pack)?.[1];
  const asks = [...new Set(e.asks ?? [])];
  return {
    questionId: o.questionId,
    turnId: o.turnId,
    redFlag: o.redFlag,
    parentCrisis:
      o.crisisCard === true || (o.parentingAsked !== true && orderKinds(modelKinds(e)).length > 0),
    isBehavior: e.isBehaviorQuestion,
    scope: e.scope ?? "none",
    domains: e.domains,
    topic: e.topic,
    asks: asks.length > 0 ? asks : [GAP_KINDS[0]],
    body: o.body,
    ageMonths: age === undefined ? null : Number(age),
    milestoneRefs: milestoneRefsOf(o.pack),
  };
}

const KIND_OF: Readonly<Record<string, GapKind>> = {
  "대처 방법": "어떤 대처가 효과가 있는가",
  "흔한 모습": "이 나이에 흔한가",
  "상담 신호": "언제 전문가에게 가야 하나",
  "횟수 기준": "얼마나 잦으면 문제인가",
  "오래갈 때 영향": "오래 이어지면 어떤 영향이 있나",
  이정표: "또래 발달은 어떤가",
};
const STATUS_OF: Readonly<Record<string, KnowledgeRow["status"]>> = {
  "정식 DB": "sealed",
  "확인 전": "unconfirmed",
  보류: "held",
};

/** 지식 보기 `v_knowledge` 한 줄. 종류·상태를 모르면 버린다. */
export function adaptRow(raw: unknown): KnowledgeRow | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const age = (v: unknown): number | null => (typeof v === "number" ? v : null);
  const kind = KIND_OF[text(r.kind)];
  const status = STATUS_OF[text(r.status)];
  const itemId = text(r.item_id);
  if (!kind || !status || itemId === "") return null;
  const say = text(r.say).trim();
  return {
    itemId,
    kind,
    topic: text(r.topic),
    ageMin: age(r.age_min),
    ageMax: age(r.age_max),
    say,
    status,
    usable: say !== "",
    doNotSay: text(r.do_not_say).trim(),
    direction: text(r.direction).trim(),
    caution: text(r.caution).trim(),
  };
}

/** 원래 번호(`#` 앞). */
export const baseId = (itemId: string): string => itemId.split("#")[0] ?? itemId;

/** 묻는 것 하나에 걸리는 정식 DB 줄. 이정표는 나이 대신 B-4 구역에 실린 번호로 센다. */
export function countRows(
  rows: readonly KnowledgeRow[],
  ask: GapKind,
  domain: string,
  ageMonths: number | null,
  milestoneRefs: readonly string[],
): KnowledgeRow[] {
  const refs = new Set(milestoneRefs);
  return rows.filter((r) => {
    if (r.kind !== ask || r.topic !== domain || !r.usable || r.status !== "sealed") return false;
    if (ask === "또래 발달은 어떤가") return refs.has(r.itemId);
    if (ageMonths === null) return true;
    return (
      (r.ageMin === null || r.ageMin <= ageMonths) && (r.ageMax === null || ageMonths <= r.ageMax)
    );
  });
}

export interface FoundRow {
  ref: string;
  gapKind: GapKind;
  url: string;
  title: string;
  org: string;
  quotes: string[];
  useClass: UseClass | undefined;
  summary: string | null;
  fetchedAt: string;
}

/** 주제 문구의 정리(topicKey 와 같은 방식). */
export const cleanTopic = (topic: string): string =>
  topic.toLowerCase().replace(/\s+/g, " ").trim();

const since = (now: Date): number => now.getTime() - REPEAT_DAYS * 86_400_000;
const isGapKind = (v: string): v is GapKind => (GAP_KINDS as readonly string[]).includes(v);

/** 30일 안 조사 기록과 관리자 확인 사본에서 같은 영역·종류의 인용 있는 출처. */
export function foundRows(
  records: readonly ResearchRecord[],
  mirror: readonly ApprovedItem[],
  q: { domain: string; topic: string; asks: readonly GapKind[] },
  now: Date,
): FoundRow[] {
  const out: FoundRow[] = [];
  const seen = new Set<string>();
  const add = (s: Omit<FoundRow, "ref">): void => {
    const quotes = s.quotes.map((x) => cleanWeb(x, QUOTE_MAX)).filter((x) => x !== "");
    if (out.length >= FOUND_ROWS_MAX || quotes.length === 0) return;
    if (!q.asks.includes(s.gapKind) || seen.has(s.url) || storedLinkOnly(s)) return;
    seen.add(s.url);
    out.push({ ...s, quotes, ref: `F${String(out.length + 1)}` });
  };
  if (q.domain !== "other")
    for (const m of mirror)
      if (m.domain === q.domain)
        add({
          gapKind: m.gapKind,
          url: m.url,
          title: m.title,
          org: m.org,
          quotes: m.quotes,
          useClass: undefined,
          summary: null,
          fetchedAt: m.decidedAt ?? now.toISOString(),
        });
  const topic = cleanTopic(q.topic);
  for (const r of [...records].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (r.hidden || r.domain !== q.domain || !(Date.parse(r.createdAt) >= since(now))) continue;
    if (q.domain === "other" && (topic === "" || cleanTopic(r.topic) !== topic)) continue;
    for (const s of r.sources) {
      const gap = s.gap ?? r.gap;
      if (!isGapKind(gap)) continue;
      add({
        gapKind: gap,
        url: s.url,
        title: s.title,
        org: s.org,
        quotes: s.quotes,
        useClass: s.useClass,
        summary: s.summaryReview === "pass" ? s.summary : null,
        fetchedAt: s.fetchedAt,
      });
    }
  }
  return out;
}

/** 30일 안에 끝난 「같은 찾기」의 기록(없으면 null). 빈 문구는 늘 다른 문구다. */
export function sameTopicDone(
  records: readonly ResearchRecord[],
  q: { domain: string; topic: string; kinds: readonly GapKind[] },
  now: Date,
): ResearchRecord | null {
  const topic = cleanTopic(q.topic);
  if (topic === "") return null;
  const hits = records.filter((r) => {
    if (r.result !== "found" && r.result !== "empty") return false;
    if (!(Date.parse(r.createdAt) >= since(now))) return false;
    if (r.domain !== q.domain || cleanTopic(r.topic) !== topic) return false;
    const had: readonly string[] = r.gaps ?? [r.gap];
    return q.kinds.every((k) => had.includes(k));
  });
  // 숨기지 않은 기록을 앞세운다(숨긴 기록만 있으면 30일 규칙에는 세고 링크는 보내지 않는다)
  const shown = (r: ResearchRecord): number => (r.hidden ? 0 : 1);
  return (
    hits.sort((a, b) => shown(b) - shown(a) || b.createdAt.localeCompare(a.createdAt))[0] ?? null
  );
}

// ── 주제 문구와 요지 ─────────────────────────────────────────

/** 사람·기관 낱말을 역할 낱말로 바꾼다. */
const SWAPS: Readonly<Record<string, string>> = {
  남동생: "형제",
  여동생: "형제",
  선생님: "교사",
  선생: "교사",
  어린이집: "등원",
  유치원: "등원",
  동생: "형제",
  누나: "형제",
  언니: "형제",
  오빠: "형제",
  형: "형제",
  친구: "또래",
};
/** 바꾼 낱말의 받침에 맞춘 조사. */
const JOSA = [
  ["과", "와"],
  ["이랑", "랑"],
  ["이", "가"],
  ["은", "는"],
  ["을", "를"],
] as const;
const josaFor = (word: string, tail: string): string => {
  const pair = JOSA.find((p) => p.some((j) => j === tail));
  if (!pair) return tail;
  return (word.charCodeAt(word.length - 1) - 0xac00) % 28 === 0 ? pair[1] : pair[0];
};
/** 바꾸는 낱말 뒤에 붙어도 되는 조사. 다른 것이 붙었으면 바꾸지 않는다(뒤의 검사에 걸린다). */
const TAILS: ReadonlySet<string> = new Set([
  "",
  ..."와 과 랑 이랑 하고 가 이 는 은 도 를 을 의 에 에서 에게 한테 께 들 들이 들과".split(" "),
]);
// 긴 낱말이 앞에 온다(SWAPS 의 순서)
const TITLE = new RegExp(
  `^([^\\p{L}\\p{M}\\p{N}]*)(${Object.keys(SWAPS).join("|")})([가-힣]*)([^\\p{L}\\p{M}\\p{N}]*)$`,
  "u",
);

/**
 * 호칭이 든 글에 있어도 되는 낱말. 여기에 글자 그대로 있는 것만 안전하고, 나머지는 이름일 수 있다고 본다.
 * 사람·사물·장소 낱말은 조사를 붙인 꼴까지 넣는다.
 */
const SAFE_WORDS: ReadonlySet<string> = new Set([
  ...(
    "또래 교사 형제 등원 아이 아기 엄마 아빠 우리 장난감 놀이터 간식 식탁 화장실 욕실 침대 이불 " +
    "신발 그림책 인형 곰인형 블록 물건 말 밥 자전거 공원 마트 식당 거실 부엌 소파 미끄럼틀 그네 가방 우유 양치 목욕"
  )
    .split(" ")
    .flatMap((noun) =>
      ["", ..."을 를 이 가 은 는 도 와 과 랑 이랑 하고 의 에 에서".split(" ")].map((p) => noun + p),
    ),
  ...(
    "같은 다른 새 새로 새로운 낯선 동네 모든 어린 큰 작은 온 바뀐 자꾸 자주 계속 갑자기 혼자 서로 늘 " +
    "처음 요즘 오늘 어제 아침 저녁 안 잘 못 때 뒤 후 때문에 생긴 낯가림 적응 다툼 싸움 질투 관계 " +
    "놀이 놀기 뺏기 뺏어요 때리기 때려요 밀기 밀어요 울기 울어요 떼쓰기 거부 장난쳐요 물기 물어요 " +
    "깨물기 깨물어요 꼬집기 꼬집어요 던지기 던져요 가기 싫어함 싫어해요 무서워함 무서워해요 어울리기 " +
    "어울리지 못함 못해요 않음 않아요 태어난 태어나고 들어요 듣기 나누기 양보 양보하기 인사 인사하기 " +
    "헤어지기 떨어지기 따라하기 많이 너무 심하게 함께 같이"
  ).split(" "),
]);
/** 두 글자 넘는 말 뒤의 「형」 + 조사(이름 + 형). 조사 없는 꼴은 PERSON 이 잡는다. */
const NAMED_ELDER =
  /(?<!\p{L})(?!(?:곰|토끼|아기|강아지)?인형)\p{L}{2,}형(?:이랑|하고|한테|이|은|을|과|도|의)(?![가-힣])/u;

const titleOf = (token: string): { swapped: string } | null => {
  const m = TITLE.exec(token);
  if (!m) return null;
  const [, lead = "", word = "", tail = "", end = ""] = m;
  const role = SWAPS[word] ?? word;
  return TAILS.has(tail) ? { swapped: lead + role + josaFor(role, tail) + end } : null;
};
const safeWord = (token: string): boolean =>
  SAFE_WORDS.has(token.replace(/[^\p{L}\p{M}\p{N}]/gu, "")) || titleOf(token) !== null;

/** 호칭이 든 글에 이름일 수 있는 낱말이 하나라도 있으면 null. */
function swapWords(s: string): string | null {
  if (NAMED_ELDER.test(s)) return null;
  const tokens = s.split(/(\s+)/);
  if (!tokens.some(titleOf)) return s;
  // 문장부호뿐인 토막은 낱말이 아니다. 자모·한자·다른 나라 글자는 이름일 수 있으므로 낱말로 본다
  if (!tokens.every((t) => !/[\p{L}\p{M}\p{N}]/u.test(t) || safeWord(t))) return null;
  return tokens
    .map((t) => titleOf(t)?.swapped ?? t)
    .join("")
    .replace(/등원\s+(?=등원)/g, "");
}

export function searchTopic(topic: string, denylist: readonly string[] | null): string {
  const t = topic.normalize("NFKC");
  // 바꾸기 전 글로 먼저 본다(목록의 낱말에 바꿀 낱말이 들어 있을 수 있다). 바꾼 뒤에는 checkTopic 이 다시 본다
  if (denylist && hasDenied(t, denylist)) return "";
  const swapped = swapWords(t);
  return swapped === null ? "" : checkTopic(swapped, denylist);
}

/** 판정 호출에만 쓰는 질문 요지. 실명 목록이 없으면 빈 글. */
export function gistOf(body: string, denylist: readonly string[] | null): string {
  if (!denylist || denylist.length === 0) return "";
  const kept = body
    .normalize("NFKC")
    .split(/(?<=[.?!。\n])/)
    .flatMap((s) => (hasDenied(s, denylist) ? [] : (swapWords(s) ?? [])))
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(
      (s) =>
        s !== "" &&
        !hasDenied(s, denylist) &&
        !looksNamed(s) &&
        ![DATE, LONG_NUMBER, ORG, PERSON].some((re) => re.test(s)),
    );
  // 이름이 문장부호에서 갈린 꼴(「테스트.아이」)은 이어 붙인 글에서 한 번 더 본다
  const gist = kept.join(" ");
  return hasDenied(gist, denylist) ? "" : gist.slice(0, GIST_MAX);
}

// ── 갈래 ─────────────────────────────────────────────────────

/** 파일을 만들기 전의 갈래(표 1~3행). true 면 진행 파일을 만든다. */
export function wantsFind(p: PlannedAsk, topic: string, gist: string): boolean {
  if (p.redFlag || p.parentCrisis) return false;
  if (!p.isBehavior || p.scope === "all") return false;
  const domain = p.domains.find((d) => d !== "other") ?? "other";
  return domain !== "other" || topic !== "" || gist !== "";
}

/** 표 3~5행: 바로 찾거나 판정한다. */
export function route(o: {
  domain: string;
  topic: string;
  asks: readonly GapKind[];
  rows: Readonly<Partial<Record<GapKind, readonly KnowledgeRow[]>>>;
  found: readonly FoundRow[];
}): "search" | "judge" {
  if (o.domain === "other" && o.topic === "") return "judge";
  const none = o.asks.every((a) => (o.rows[a]?.length ?? 0) === 0);
  return none && o.found.length === 0 ? "search" : "judge";
}

/** 판정 입력의 자료 줄: 정식 DB 는 K1.., 찾아 둔 자료는 F1... ids 는 K 번호 → 원래 번호. */
export function judgeLines(
  rows: Readonly<Partial<Record<GapKind, readonly KnowledgeRow[]>>>,
  found: readonly FoundRow[],
): { lines: string[]; ids: Map<string, KnowledgeRow> } {
  const ids = new Map<string, KnowledgeRow>();
  const lines: string[] = [];
  // 묻는 것마다 번갈아 뽑는다(첫 물음의 줄이 상한을 다 쓰지 않게)
  const queues = Object.values(rows);
  const longest = Math.max(0, ...queues.map((q) => q.length));
  const all = Array.from({ length: longest }, (_, i) => queues.flatMap((q) => q[i] ?? [])).flat();
  for (const r of all.slice(0, JUDGE_LINES_MAX - found.length)) {
    const id = `K${String(ids.size + 1)}`;
    ids.set(id, r);
    lines.push(`${id} [${r.kind}] ${r.say.replace(/\s+/g, " ").slice(0, SAY_MAX)}`);
  }
  for (const f of found)
    lines.push(`${f.ref} [${f.gapKind}] ${(f.quotes[0] ?? "").slice(0, SAY_MAX)}`);
  return { lines, ids };
}

export interface Verdict {
  asks: readonly { kind: GapKind; direct: readonly string[] }[];
}

export type Decision =
  | { action: "covered" }
  | { action: "found"; sources: FoundRow[] }
  | { action: "none"; record: ResearchRecord }
  | { action: "search"; kinds: GapKind[] };

export interface Decided {
  decision: Decision;
  /** 직접 답한 정식 DB 줄의 원래 번호와 나머지. */
  direct: string[];
  notDirect: string[];
  /** 직접 답하는 정식 DB 줄이 없는 묻는 것. */
  missing: GapKind[];
}

/** 판정 뒤 표. verdict 가 null(실패·시간 초과·상한)이면 줄 수로만 정한다. */
export function decide(o: {
  domain: string;
  topic: string;
  asks: readonly GapKind[];
  rows: Readonly<Partial<Record<GapKind, readonly KnowledgeRow[]>>>;
  ids: ReadonlyMap<string, KnowledgeRow>;
  found: readonly FoundRow[];
  verdict: Verdict | null;
  records: readonly ResearchRecord[];
  now: Date;
}): Decided {
  const picked = (kind: GapKind): readonly string[] =>
    o.verdict?.asks.filter((a) => a.kind === kind).flatMap((a) => a.direct) ?? [];
  const direct = new Set<string>();
  for (const a of o.asks)
    for (const id of picked(a)) {
      const row = o.ids.get(id);
      if (row) direct.add(baseId(row.itemId));
    }
  const notDirect = [...new Set([...o.ids.values()].map((r) => baseId(r.itemId)))].filter(
    (id) => !direct.has(id),
  );
  const missing = o.asks.filter((a) =>
    o.verdict ? !picked(a).some((id) => o.ids.has(id)) : (o.rows[a]?.length ?? 0) === 0,
  );
  const done = (decision: Decision): Decided => ({
    decision,
    direct: o.verdict ? [...direct] : [],
    notDirect: o.verdict ? notDirect : [],
    missing: [...missing],
  });
  if (missing.length === 0) return done({ action: "covered" });
  if (o.verdict) {
    const byRef = new Map(o.found.map((f) => [f.ref, f]));
    const per = missing.map((a) => picked(a).flatMap((id) => byRef.get(id) ?? []));
    if (per.every((p) => p.length > 0))
      return done({ action: "found", sources: [...new Set(per.flat())] });
  }
  const record = sameTopicDone(
    o.records,
    { domain: o.domain, topic: o.topic, kinds: missing },
    o.now,
  );
  return done(record ? { action: "none", record } : { action: "search", kinds: [...missing] });
}
