import type { IncomingMessage } from "node:http";
import { domainChoices } from "../../server/research/labels.ts";
import {
  DOMAIN_LABELS,
  EVIDENCE_STATES,
  GAP_KINDS,
  TOPIC_DOMAINS,
  type EvidenceState,
  type TopicDomain,
} from "../../shared/research-consts.ts";
import { hostAllowed } from "../../shared/research-hosts.ts";
import type { MockContext, MockModule } from "./index.ts";

/**
 * FAKE 앱 안 자료 찾기 API (docs/05 「앱 안 자료 찾기」). 합성 자료만. 상태는 두지 않는다(요청·결정은 응답만 돌려준다).
 * 켜짐/꺼짐은 쿠키 `yj_mock_research` 값으로 고른다(기본 off): off(꺼짐) · family(켜짐, 관리자 아님) · admin(켜짐, 관리자 기기).
 * 시험용 경로(목업에만): GET /api/research/__mode?mode=off|family|admin -> 쿠키를 심고 204.
 * GET /api/research/me 와 GET /api/ask/:id 의 `research` 필드(ask.ts 목업)가 이 값을 따른다.
 * GET /api/research/found?status= · POST /api/research/by-url · POST /api/evidence-found/:id/decision(evidenceFoundMock)은 관리자 기기만.
 */
export type ResearchMode = "off" | "family" | "admin";

const COOKIE = "yj_mock_research";
const MODES: readonly string[] = ["off", "family", "admin"];
const DEVICE_TAG = "a1b2c3d4e5f6";

export function researchMode(req: IncomingMessage): ResearchMode {
  const m = new RegExp(`${COOKIE}=(\\w+)`).exec(req.headers.cookie ?? "");
  const v = m?.[1];
  return v === "family" || v === "admin" ? v : "off";
}

interface SeedFound {
  id: number;
  status: EvidenceState;
  domain: TopicDomain;
  gapKind: (typeof GAP_KINDS)[number];
  linkOnly?: boolean;
}
const SEEDS: SeedFound[] = [
  { id: 1, status: "unconfirmed", domain: "feeding", gapKind: GAP_KINDS[1] },
  { id: 2, status: "unconfirmed", domain: "sleep", gapKind: GAP_KINDS[2] },
  { id: 3, status: "confirmed", domain: "feeding", gapKind: GAP_KINDS[0] },
  { id: 4, status: "discarded", domain: "tantrum", gapKind: GAP_KINDS[3] },
  // 글을 저장하지 않는 자료(링크만): 인용이 없어 「근거로 넣기」 단추가 없다
  { id: 5, status: "unconfirmed", domain: "discipline", gapKind: GAP_KINDS[0], linkOnly: true },
];

function itemOf(s: SeedFound) {
  const decided = s.status === "unconfirmed" ? null : "2020-01-15T06:00:00.000Z";
  const host = s.linkOnly ? "www.healthychildren.org" : "www.cdc.gov";
  return {
    id: s.id,
    researchId: 100 + s.id,
    url: `https://${host}/synthetic-example-${String(s.id)}`,
    host,
    title: `합성 안내문 제목 ${String(s.id)}`,
    org: "합성 기관",
    domain: s.domain,
    domainLabel: DOMAIN_LABELS[s.domain],
    gapKind: s.gapKind,
    quotes: s.linkOnly ? [] : ["합성 인용 문장이에요 (합성 예시)"],
    summary: !s.linkOnly && s.id % 2 === 1 ? "합성 요약이에요 (합성 예시)" : null,
    status: s.status,
    fetchedAt: "2020-01-15T05:00:00.000Z",
    decidedAt: decided,
    movedAt: null,
  };
}

const notFound = { error: "not_found", message: "찾을 수 없어요." };
const invalid = { error: "validation_error", message: "입력을 확인해 주세요." };
const notAdmin = { error: "not_admin", message: "관리자 기기에서만 할 수 있어요." };

/** 꺼짐 404 → 관리자 아님 403(서버와 같은 순서). 통과하면 true. */
function adminGate(req: IncomingMessage, ctx: MockContext): boolean {
  const mode = researchMode(req);
  if (mode === "off") ctx.send(404, notFound);
  else if (mode !== "admin") ctx.send(403, notAdmin);
  return mode === "admin";
}

function urlAllowed(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.href === raw && hostAllowed(u.hostname);
  } catch {
    return false;
  }
}

async function handle(req: IncomingMessage, ctx: MockContext): Promise<void> {
  const mode = researchMode(req);
  if (ctx.subPath === "/me" && req.method === "GET") {
    ctx.send(200, {
      deviceTag: DEVICE_TAG,
      admin: mode === "admin",
      enabled: mode !== "off",
      domains: mode === "admin" ? domainChoices() : [],
    });
    return;
  }
  if (ctx.subPath === "/__mode" && req.method === "GET") {
    const next = ctx.query.get("mode") ?? "";
    if (!MODES.includes(next)) {
      ctx.send(422, invalid);
      return;
    }
    ctx.send(204, undefined, { "Set-Cookie": `${COOKIE}=${next}; Path=/; SameSite=Strict` });
    return;
  }
  if (ctx.subPath === "/found" && req.method === "GET") {
    if (!adminGate(req, ctx)) return;
    const status = ctx.query.get("status") ?? "";
    if (!(EVIDENCE_STATES as readonly string[]).includes(status)) {
      ctx.send(422, invalid);
      return;
    }
    ctx.send(200, { items: SEEDS.filter((s) => s.status === status).map(itemOf) });
    return;
  }
  if (ctx.subPath === "/by-url" && req.method === "POST") {
    if (!adminGate(req, ctx)) return;
    const b = (await ctx.readJson()) as { url?: unknown; domain?: unknown } | undefined;
    if (typeof b?.url !== "string" || !(TOPIC_DOMAINS as readonly unknown[]).includes(b.domain)) {
      ctx.send(422, invalid);
      return;
    }
    if (!urlAllowed(b.url)) {
      ctx.send(422, { ...invalid, code: "url" });
      return;
    }
    ctx.send(201, { id: 900, status: "waiting" });
    return;
  }
  ctx.send(404, notFound);
}

export const researchMock: MockModule = {
  prefix: "/api/research",
  handle: (req, _res, ctx) => handle(req, ctx),
};

/** POST /api/evidence-found/:id/decision — 이 모듈은 vite-plugins/mock/index.ts 의 MOCK_MODULES 에 올려야 돈다. */
export const evidenceFoundMock: MockModule = {
  prefix: "/api/evidence-found",
  handle: async (req, _res, ctx) => {
    const m = /^\/(\d{1,9})\/decision$/.exec(ctx.subPath);
    if (!m || req.method !== "POST") {
      ctx.send(404, notFound);
      return;
    }
    if (!adminGate(req, ctx)) return;
    const b = (await ctx.readJson()) as { decision?: unknown } | undefined;
    if (b?.decision !== "confirm" && b?.decision !== "discard") {
      ctx.send(422, invalid);
      return;
    }
    const id = Number(m[1]);
    if (!SEEDS.some((s) => s.id === id)) {
      ctx.send(404, notFound);
      return;
    }
    ctx.send(200, { id, status: b.decision === "confirm" ? "confirmed" : "discarded" });
  },
};
