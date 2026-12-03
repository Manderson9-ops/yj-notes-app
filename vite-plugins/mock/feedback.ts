import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { RECORDERS } from "../../shared/recorders.ts";
import {
  FeedbackConfirmSchema,
  FeedbackCreateSchema,
  sanitizeContext,
} from "../../shared/feedback-schema.ts";
import type { MockContext, MockModule } from "./index.ts";

/**
 * FAKE 앱 의견 API (docs/05 「앱 의견」). 합성 자료만. 상태는 브라우저 세션(쿠키)마다 따로 둔다(병렬 e2e 가 섞이지 않게).
 * 시험용 경로(목업에만): GET /api/feedback/__sent -> 화면이 보낸 요청 본문 그대로(route 의 ?·# 도 자르지 않는다),
 * POST /api/feedback/__done {id?} -> 그 의견(없으면 가장 최근)을 done 으로(안내 대상), POST /api/feedback/__fail {n,status} -> 다음 n 번 POST 를 그 상태로 실패.
 */
interface Row {
  id: number;
  kind: string;
  body: string;
  by: string;
  deviceId: string;
  status: "new" | "queued" | "doing" | "done" | "wont";
  wontReason: string | null;
  reopenCount: number;
  confirm: "ok" | "still" | null;
  seen: boolean;
  /** 짚은 곳 아이디(T-FB2): 등록표에 있는 것만, 화면 전체·모르는 아이디·context 없음이면 null. */
  anchorId: string | null;
  createdAt: string;
  updatedAt: string;
}
interface Store {
  rows: Row[];
  sent: unknown[];
  failNext: { n: number; status: number };
  nextId: number;
}

const COOKIE = "yj_mock_fb";
const STORES = new Map<string, Store>();

function seed(): Store {
  const mk = (id: number, p: Partial<Row>): Row => ({
    id,
    kind: "awkward",
    body: "",
    by: "엄마",
    deviceId: "seed-device",
    status: "new",
    wontReason: null,
    reopenCount: 0,
    confirm: null,
    seen: true,
    anchorId: null,
    createdAt: "2020-01-12T03:00:00.000Z",
    updatedAt: "2020-01-12T03:00:00.000Z",
    ...p,
  });
  return {
    rows: [
      mk(1, { kind: "awkward", body: "목록 글자가 작게 보여요 (합성)", status: "new" }),
      mk(2, { kind: "wish", body: "사진을 크게 보고 싶어요 (합성)", status: "doing" }),
      mk(3, { kind: "broken", body: "저장 단추가 한 번에 안 눌렸어요 (합성)", status: "done" }),
      mk(4, {
        kind: "wish",
        body: "소리로 읽어 주면 좋겠어요 (합성)",
        status: "wont",
        wontReason: "later",
      }),
    ],
    sent: [],
    failNext: { n: 0, status: 503 },
    nextId: 5,
  };
}

export function scopeOf(req: IncomingMessage): { store: Store; setCookie?: string } {
  const m = new RegExp(`${COOKIE}=([\\w-]+)`).exec(req.headers.cookie ?? "");
  const known = m?.[1] !== undefined ? STORES.get(m[1]) : undefined;
  if (known) return { store: known };
  const id = m?.[1] ?? randomUUID();
  const store = seed();
  STORES.set(id, store);
  return { store, setCookie: `${COOKIE}=${id}; Path=/; SameSite=Strict` };
}

/** /api/overview 의 feedback 숫자: 상태가 new 인 수 / 그중 broken. */
export function feedbackCounts(store: Store): { new: number; broken: number } {
  const open = store.rows.filter((r) => r.status === "new");
  return { new: open.length, broken: open.filter((r) => r.kind === "broken").length };
}

const isRecorder = (v: string | null): v is (typeof RECORDERS)[number] =>
  v !== null && (RECORDERS as readonly string[]).includes(v);

export const feedbackMock: MockModule = {
  prefix: "/api/feedback",
  async handle(req, _res, ctx: MockContext) {
    const { store, setCookie } = scopeOf(req);
    const headers = setCookie ? { "Set-Cookie": setCookie } : undefined;
    const send = (status: number, body?: unknown) => {
      ctx.send(status, body, headers);
    };
    const method = req.method ?? "GET";
    const sub = ctx.subPath;

    if (method === "GET" && sub === "/__sent") {
      send(200, { sent: store.sent });
      return;
    }
    if (method === "POST" && sub === "/__fail") {
      const b = (await ctx.readJson()) as { n?: number; status?: number } | undefined;
      store.failNext = { n: b?.n ?? 1, status: b?.status ?? 503 };
      send(204);
      return;
    }
    if (method === "POST" && sub === "/__done") {
      const b = (await ctx.readJson()) as { id?: number } | undefined;
      const row = b?.id !== undefined ? store.rows.find((r) => r.id === b.id) : store.rows.at(-1);
      if (!row) {
        send(404, { error: "not_found", message: "not found" });
        return;
      }
      Object.assign(row, {
        status: "done",
        seen: false,
        confirm: null,
        updatedAt: new Date().toISOString(),
      });
      send(204);
      return;
    }

    if (method === "POST" && sub === "") {
      if (store.failNext.n > 0) {
        store.failNext.n -= 1;
        send(store.failNext.status, { error: "mock_fail", message: "mock fail" });
        return;
      }
      const raw = (await ctx.readJson()) as Record<string, unknown> | undefined;
      store.sent.push(raw);
      const cut = typeof raw?.route === "string" ? raw.route.replace(/[?#].*$/s, "") : raw?.route;
      const parsed = FeedbackCreateSchema.safeParse({ ...raw, route: cut });
      if (!parsed.success) {
        send(422, { error: "validation_error", message: "invalid" });
        return;
      }
      const now = new Date().toISOString();
      const row: Row = {
        id: store.nextId++,
        kind: parsed.data.kind,
        body: parsed.data.body,
        by: parsed.data.by,
        deviceId: parsed.data.deviceId,
        status: "new",
        wontReason: null,
        reopenCount: 0,
        confirm: null,
        seen: false,
        anchorId: parsed.data.context ? sanitizeContext(parsed.data.context).anchorId : null,
        createdAt: now,
        updatedAt: now,
      };
      store.rows.push(row);
      send(201, { id: row.id, status: "new" });
      return;
    }

    if (method === "GET" && sub === "") {
      const by = ctx.query.get("by");
      if (!isRecorder(by)) {
        send(422, { error: "validation_error", message: "invalid" });
        return;
      }
      const items = store.rows
        .filter((r) => r.by === by)
        .reverse()
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          body: r.body,
          status: r.status,
          wontReason: r.wontReason,
          reopenCount: r.reopenCount,
          confirm: r.confirm,
          createdAt: r.createdAt,
          updatedAt: r.updatedAt,
          anchorId: r.anchorId,
        }));
      send(200, { items });
      return;
    }

    if (method === "GET" && sub === "/notice") {
      const device = ctx.query.get("device");
      const by = ctx.query.get("by");
      if (!device || (by !== null && !isRecorder(by))) {
        send(422, { error: "validation_error", message: "invalid" });
        return;
      }
      const row = store.rows
        .filter((r) => r.status === "done" && !r.seen && (r.deviceId === device || r.by === by))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))[0];
      send(200, {
        item: row ? { id: row.id, kind: row.kind, body: row.body, updatedAt: row.updatedAt } : null,
      });
      return;
    }

    const m = /^\/(\d+)\/(seen|confirm)$/.exec(sub);
    if (method === "POST" && m) {
      const row = store.rows.find((r) => r.id === Number(m[1]));
      if (!row) {
        send(404, { error: "not_found", message: "not found" });
        return;
      }
      if (row.status !== "done") {
        send(409, { error: "not_done", message: "not done" });
        return;
      }
      if (m[2] === "seen") {
        row.seen = true;
        send(204);
        return;
      }
      const parsed = FeedbackConfirmSchema.safeParse(await ctx.readJson());
      if (!parsed.success) {
        send(422, { error: "validation_error", message: "invalid" });
        return;
      }
      const now = new Date().toISOString();
      if (parsed.data.confirm === "ok") {
        Object.assign(row, { confirm: "ok", seen: true, updatedAt: now });
      } else {
        Object.assign(row, {
          status: "new",
          reopenCount: row.reopenCount + 1,
          seen: false,
          confirm: null,
          updatedAt: now,
        });
      }
      send(200, { status: row.status, reopenCount: row.reopenCount });
      return;
    }
    send(404, { error: "not_found", message: "not found" });
  },
};
