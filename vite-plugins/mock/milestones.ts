import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { onThisDayCandidates, pickToday, seoulDayStart } from "../../server/lib/today.ts";
import { milestoneSource } from "../../shared/milestone-source.ts";
import { RECORDERS } from "../../shared/recorders.ts";
import type { Answer, Check, MilestoneItem } from "../../src/lib/milestoneSchemas.ts";
import type { NoteMilestone, NoteReaction } from "../../src/lib/notesSchemas.ts";
import type { MockContext, MockModule } from "./index.ts";
import { cleanNote } from "../../shared/note-text.ts";
import { MOCK_DAYS, firstLineOf } from "./notesData.ts";

/**
 * FAKE 발달 이정표·가족 반응 API (docs/05). 합성 자료만. 상태는 쿠키 `yj_mock_ms` 마다 따로 둔다(병렬 e2e 가 섞이지 않게).
 * 같은 쿠키를 다른 브라우저 문맥에 심으면 같은 서버를 보는 두 기기가 된다.
 */
interface Store {
  checks: Map<string, Check>;
  reactions: Map<string, NoteReaction[]>;
}

const COOKIE = "yj_mock_ms";
const STORES = new Map<string, Store>();
const SEEDED_AT = "2020-01-15T03:00:00.000Z";

const BASE: [string, number, string, string, string[]][] = [
  ["MS-18-1", 18, "운동", "합성 이정표: 혼자 몇 걸음 걸어요", []],
  ["MS-18-2", 18, "언어", "합성 이정표: 세 낱말쯤 말해 봐요", []],
  ["MS-24-1", 24, "언어", "합성 이정표: 두 낱말을 이어 말해요", []],
  ["MS-24-2", 24, "사회", "합성 이정표: 다른 사람의 얼굴을 살펴요", []],
  ["MS-30-1", 30, "언어", "합성 이정표: 그림책의 물건 이름을 말해요", ["2020-04-30", "2020-03-05"]],
  ["MS-30-2", 30, "사회", "합성 이정표: 친구 옆에서 따로 놀다가 가끔 함께 놀아요", []],
  ["MS-30-3", 30, "운동", "합성 이정표: 두 발을 모아 뛰어요", ["2020-04-28"]],
  ["MS-30-4", 30, "인지", "합성 이정표: 물건을 다른 것처럼 여기며 놀아요", ["2020-03-05"]],
  ["MS-36-1", 36, "언어", "합성 이정표: 누가·무엇을 하고 물어요", []],
  ["MS-36-2", 36, "인지", "합성 이정표: 동그라미를 따라 그려요", []],
  ["MS-36-3", 36, "운동", "합성 이정표: 혼자 윗옷을 입어 봐요", []],
];
/** 목업의 「마지막 알림장」 월령(지금 목록 = 30개월). */
const AGE_MONTHS = 31;
/** 목업의 한국 날짜. 서버 시계와 상관없이 「1년 전 오늘」에 알림장이 있고, e2e 는 브라우저 시각도 이 날로 고정한다. */
const TODAY = "2021-03-06";
const NOW = `${TODAY}T03:00:00.000Z`;

function seed(): Store {
  const mk = (answer: Answer, recorder: string): Check => ({
    answer,
    recorder,
    updatedAt: SEEDED_AT,
  });
  return {
    checks: new Map([
      ["MS-30-2", mk("seen", "할머니")],
      ["MS-30-3", mk("not_yet", "아빠")],
    ]),
    reactions: new Map(),
  };
}

export function msStoreOf(req: IncomingMessage): { store: Store; setCookie?: string } {
  const m = new RegExp(`${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "");
  const known = m?.[1] !== undefined ? STORES.get(m[1]) : undefined;
  if (known) return { store: known };
  const id = m?.[1] ?? randomUUID();
  const store = seed();
  STORES.set(id, store);
  return { store, setCookie: `${COOKIE}=${id}; Path=/; SameSite=Strict` };
}

const items = (store: Store): MilestoneItem[] =>
  BASE.map(([id, ageMonth, domain, text, candidates]) => ({
    id,
    domain,
    ageMonth,
    text,
    source: milestoneSource("CDC", ageMonth),
    check: store.checks.get(id) ?? null,
    candidates,
  }));

export const candidatesOfDay = (date: string): NoteMilestone[] =>
  BASE.filter((b) => b[4].includes(date)).map(([id, ageMonth, , text]) => ({ id, text, ageMonth }));

export const reactionsOfDay = (store: Store, date: string): NoteReaction[] =>
  store.reactions.get(date) ?? [];

const isRecorder = (v: unknown): v is string =>
  typeof v === "string" && (RECORDERS as readonly string[]).includes(v);

/** PUT·DELETE /api/notes/:date/reaction */
export async function handleReaction(req: IncomingMessage, date: string, ctx: MockContext) {
  const { store, setCookie } = msStoreOf(req);
  const headers = setCookie ? { "Set-Cookie": setCookie } : undefined;
  const put = req.method === "PUT";
  const body = put
    ? ((await ctx.readJson()) as { recorder?: unknown; note?: unknown } | undefined)
    : { recorder: ctx.query.get("recorder") };
  const recorder = body?.recorder;
  if (!isRecorder(recorder)) {
    ctx.send(422, { error: "validation_error", message: "입력을 확인해 주세요." }, headers);
    return;
  }
  const others = reactionsOfDay(store, date).filter((r) => r.recorder !== recorder);
  if (!put) {
    store.reactions.set(date, others);
    ctx.send(204, undefined, headers);
    return;
  }
  const note = body && "note" in body && typeof body.note === "string" ? cleanNote(body.note) : "";
  const saved = { recorder, note: note === "" ? null : note, updatedAt: new Date().toISOString() };
  store.reactions.set(date, [...others, saved]);
  ctx.send(200, saved, headers);
}

export const milestonesMock: MockModule = {
  prefix: "/api/milestones",
  async handle(req, _res, ctx) {
    const { store, setCookie } = msStoreOf(req);
    const headers = setCookie ? { "Set-Cookie": setCookie } : undefined;
    if (ctx.subPath === "" && req.method === "GET") {
      const last = MOCK_DAYS.at(-1);
      ctx.send(
        200,
        { ageMonths: AGE_MONTHS, noteDate: last?.date ?? null, items: items(store) },
        headers,
      );
      return;
    }
    const id = ctx.subPath.slice(1);
    if (req.method !== "PUT" || !BASE.some((b) => b[0] === id)) {
      ctx.send(404, { error: "not_found", message: "찾을 수 없어요." }, headers);
      return;
    }
    const b = (await ctx.readJson()) as { answer?: Answer | null; recorder?: unknown } | undefined;
    if (!b || !isRecorder(b.recorder) || b.answer === undefined) {
      ctx.send(422, { error: "validation_error", message: "입력을 확인해 주세요." }, headers);
      return;
    }
    let check: Check | null = null;
    if (b.answer === null) store.checks.delete(id);
    else {
      check = { answer: b.answer, recorder: b.recorder, updatedAt: NOW };
      store.checks.set(id, check);
    }
    ctx.send(200, { check }, headers);
  },
};

/** GET /api/home/today. 고르는 규칙은 서버의 순수 함수를 그대로 쓴다(server/lib/family.ts). */
export const homeTodayMock: MockModule = {
  prefix: "/api/home/today",
  handle(req, _res, { send }) {
    const { store, setCookie } = msStoreOf(req);
    const dayStart = seoulDayStart(TODAY);
    const answeredToday = [...store.checks.values()].some((c) => c.updatedAt >= dayStart);
    const hit = onThisDayCandidates(TODAY)
      .map((c) => ({ ...c, day: MOCK_DAYS.find((d) => d.date === c.date) }))
      .find((c) => c.day);
    send(
      200,
      {
        milestone: answeredToday ? null : pickToday(items(store), AGE_MONTHS, TODAY),
        answeredToday,
        onThisDay: hit?.day
          ? { date: hit.date, label: hit.label, firstLine: firstLineOf(hit.day) }
          : null,
      },
      setCookie ? { "Set-Cookie": setCookie } : undefined,
    );
  },
};
