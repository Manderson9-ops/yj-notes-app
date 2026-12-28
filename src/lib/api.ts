import { parseErrorBody, type Parser } from "./schemas";

/** Typed API error. status 0 means the request never reached the server. */
/** 실패한 요청을 한 줄로: 서버가 준 정해진 문구, 연결이 안 되면 연결 안내. */
export const errorLine = (e: unknown): string | null =>
  e instanceof ApiError ? (e.status === 0 ? "연결을 확인해 주세요" : e.message) : null;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec: number | undefined;
  /** 422 validation_error: field name -> reason (docs/05). */
  readonly fields: Record<string, string> | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfterSec?: number,
    fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
    this.fields = fields;
  }
}

export async function api<S extends Parser<unknown>>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options: { body?: unknown; schema: S; signal?: AbortSignal; keepalive?: boolean },
): Promise<ReturnType<S["parse"]>>;
export async function api(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  options?: { body?: unknown; signal?: AbortSignal; keepalive?: boolean },
): Promise<undefined>;
export async function api(
  method: string,
  path: string,
  options: {
    body?: unknown;
    schema?: Parser<unknown>;
    signal?: AbortSignal;
    keepalive?: boolean;
  } = {},
): Promise<unknown> {
  const init: RequestInit = { method, credentials: "same-origin", headers: {} };
  if (options.signal) init.signal = options.signal;
  if (options.keepalive) init.keepalive = true;
  if (options.body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(options.body);
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "network", "network error");
  }
  if (!res.ok) {
    let body: ReturnType<typeof parseErrorBody> = null;
    try {
      body = parseErrorBody(await res.json());
    } catch {
      body = null;
    }
    throw new ApiError(
      res.status,
      body?.error ?? "unknown",
      body?.message ?? "",
      body?.retryAfterSec,
      body?.fields,
    );
  }
  if (res.status === 204 || !options.schema) return undefined;
  return options.schema.parse(await res.json());
}
