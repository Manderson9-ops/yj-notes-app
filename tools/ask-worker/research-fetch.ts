// 근거 빈칸 조사의 받아오기: 허용 목록의 https 주소만, 리디렉트는 한 단계씩 검사한 뒤에 따라간다.
// HTTP 호출(fetch)은 주입받는다(시험은 목업을 넣어 실제 웹에 나가지 않는다).

export interface Allowlist {
  allow: { host: string; org: string }[];
  deny: string[];
}

const HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

/** 한 줄에 `호스트 | 기관 이름`, `!호스트` 는 제외, `#` 는 주석. 모양이 아닌 줄은 버린다. */
export function parseAllowlist(text: string): Allowlist {
  const out: Allowlist = { allow: [], deny: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("!")) {
      const h = line.slice(1).trim().toLowerCase();
      if (HOST.test(h)) out.deny.push(h);
      continue;
    }
    const [host = "", org = ""] = line.split("|").map((s) => s.trim());
    const h = host.toLowerCase();
    if (HOST.test(h)) out.allow.push({ host: h, org: org || h });
  }
  return out;
}

const under = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

/** 열어도 되는 주소면 정리한 URL 과 기관 이름, 아니면 null. */
export function allowedUrl(raw: string, list: Allowlist): { url: URL; org: string } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "")
    return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!HOST.test(host) || /^[\d.]+$/.test(host)) return null;
  if (list.deny.some((d) => under(host, d))) return null;
  const hit = list.allow.find((a) => under(host, a.host));
  if (!hit) return null;
  u.hash = "";
  return { url: u, org: hit.org };
}

export type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

export type FetchOutcome =
  | { ok: true; url: string; org: string; html: string; pdf?: Uint8Array }
  | { ok: false; code: "not_allowed" | "fetch_failed"; network: boolean };

export const FETCH_TIMEOUT_MS = 20_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const PDF_MAX_BYTES = 12 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
const USER_AGENT = "Mozilla/5.0 (compatible; guideline-reader/1.0)";

const failed = (code: "not_allowed" | "fetch_failed", network = false): FetchOutcome => ({
  ok: false,
  code,
  network,
});

async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array();
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export async function fetchPage(
  raw: string,
  list: Allowlist,
  o: { fetch: HttpFetch; signal: AbortSignal; timeoutMs?: number; maxBytes?: number },
): Promise<FetchOutcome> {
  const signal = AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? FETCH_TIMEOUT_MS)]);
  let target = raw;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const ok = allowedUrl(target, list);
      if (!ok) return failed("not_allowed");
      // Node 의 fetch 는 쿠키 저장소와 Referer 가 없다. 코드가 정하는 머리말은 아래 둘이다.
      const res = await o.fetch(ok.url.href, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": USER_AGENT, accept: "text/html, application/pdf" },
        signal,
      });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location");
        await res.body?.cancel();
        if (!next || !URL.canParse(next, ok.url.href)) return failed("fetch_failed");
        target = new URL(next, ok.url.href).href;
        continue;
      }
      const type = res.headers.get("content-type") ?? "";
      const isPdf = /^\s*application\/pdf\b/i.test(type);
      if (res.status !== 200 || !(isPdf || /^\s*text\/html\b/i.test(type))) {
        await res.body?.cancel();
        return failed("fetch_failed");
      }
      const bytes = await readCapped(res, o.maxBytes ?? (isPdf ? PDF_MAX_BYTES : FETCH_MAX_BYTES));
      if (!bytes) return failed("fetch_failed");
      if (isPdf) return { ok: true, url: ok.url.href, org: ok.org, html: "", pdf: bytes };
      return { ok: true, url: ok.url.href, org: ok.org, html: decode(bytes, type) };
    }
    return failed("fetch_failed");
  } catch {
    return failed("fetch_failed", true);
  }
}
