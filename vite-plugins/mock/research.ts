import type { IncomingMessage } from "node:http";
import type { MockContext, MockModule } from "./index.ts";

/**
 * FAKE 앱 안 자료 찾기 API (docs/05 「앱 안 자료 찾기」). 합성 자료만.
 * 켜짐/꺼짐은 쿠키 `yj_mock_research` 값으로 고른다(기본 off): off(꺼짐) · family(켜짐, 관리자 아님) · admin(켜짐, 관리자 기기).
 * 시험용 경로(목업에만): GET /api/research/__mode?mode=off|family|admin -> 쿠키를 심고 204.
 * GET /api/research/me 와 GET /api/ask/:id 의 `research` 필드(ask.ts 목업)가 이 값을 따른다.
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

function handle(req: IncomingMessage, ctx: MockContext): void {
  const mode = researchMode(req);
  if (ctx.subPath === "/me" && req.method === "GET") {
    ctx.send(200, {
      deviceTag: mode === "off" ? null : DEVICE_TAG,
      admin: mode === "admin",
      enabled: mode !== "off",
    });
    return;
  }
  if (ctx.subPath === "/__mode" && req.method === "GET") {
    const next = ctx.query.get("mode") ?? "";
    if (!MODES.includes(next)) {
      ctx.send(422, { error: "validation_error", message: "입력을 확인해 주세요." });
      return;
    }
    ctx.send(204, undefined, { "Set-Cookie": `${COOKIE}=${next}; Path=/; SameSite=Strict` });
    return;
  }
  ctx.send(404, { error: "not_found", message: "찾을 수 없어요." });
}

export const researchMock: MockModule = {
  prefix: "/api/research",
  handle: (req, _res, ctx) => {
    handle(req, ctx);
  },
};
