// context.py 호출. 질문은 stdin(JSON)으로만 넘긴다(명령줄·로그에 남지 않게).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { FamilyLogItem } from "../../shared/family-logs.ts";
import type { Expansion } from "./expand.ts";

export const CONTEXT_PY = join(dirname(fileURLToPath(import.meta.url)), "context.py");

export class PackError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "PackError";
    this.code = code;
  }
}

export interface PackResult {
  pack: string;
  refs: string[];
  tokens: number;
  runId: string;
  cacheHit: boolean;
  timingMs: Record<string, number>;
  topics: string[];
  search: SearchSummary;
  /** ref 마다의 출처 칸(T-K6). 모양은 attachSources 가 확인한다. */
  sources?: Record<string, unknown> | undefined;
  /** 집에 묻는 한 줄(T-K8). 코드가 만든다. */
  homeAsk?: string | undefined;
  /** 상담 안내가 필요할 때 답에 있어야 할 낱말. */
  care?: string[] | undefined;
  /** 후속 짧은 답에서도 care 를 요구하는가. */
  careNow?: boolean | undefined;
  /** 상태 정리 표를 못 쓴 까닭. */
  stateNote?: "missing" | "broken" | "stale" | undefined;
}

/** 키워드 전수 검색 요약(결정적 검사용): 걸린 글 총 건수·날짜·낱말별 건수, 근거 DB 의 실천(INT-*) ref. */
export interface SearchSummary {
  total: number;
  shown: number;
  dates: string[];
  keywords: Record<string, number>;
  ints: string[];
  /** 알림장 전체 날짜 수 / 낱말별 걸린 서로 다른 날짜 수 / 낱말별 최근 날짜(최대 4) / 서로 다른 낱말 2개 이상이 한 글에 걸린 날짜. */
  days?: number | undefined;
  keywordDays?: Record<string, number> | undefined;
  keywordDates?: Record<string, string[]> | undefined;
  multi?: { date: string; keywords: string[] }[] | undefined;
}

const packSchema = z.object({
  pack: z.string(),
  refs: z.array(z.string()),
  tokens: z.number(),
  runId: z.string(),
  cacheHit: z.boolean(),
  timingMs: z.record(z.string(), z.number()),
  topics: z.array(z.string()),
  sources: z.record(z.string(), z.unknown()).optional().catch(undefined),
  homeAsk: z.string().optional(),
  care: z.array(z.string()).optional(),
  careNow: z.boolean().optional(),
  stateNote: z.enum(["missing", "broken", "stale"]).optional(),
  search: z.object({
    total: z.number(),
    shown: z.number(),
    dates: z.array(z.string()),
    keywords: z.record(z.string(), z.number()),
    ints: z.array(z.string()),
    days: z.number().optional(),
    keywordDays: z.record(z.string(), z.number()).optional(),
    keywordDates: z.record(z.string(), z.array(z.string())).optional(),
    multi: z.array(z.object({ date: z.string(), keywords: z.array(z.string()) })).optional(),
  }),
});

export interface PackOptions {
  pythonBin: string;
  dataDir: string;
  ingestRoot?: string;
  cacheDir: string;
  /** 아이 생년월일(YYYY-MM-DD, 선택). 있으면 월령을 이것으로 계산한다. */
  birthDate?: string;
  /** 아이가 태어난 주수(22~42, 선택). 이정표 나이에만 쓴다. */
  gestationWeeks?: number;
  timeoutMs?: number;
}

export function buildPack(
  o: PackOptions,
  question: string,
  signal?: AbortSignal,
  expansion?: Expansion,
  familyLogs?: readonly FamilyLogItem[],
  redFlag?: boolean,
): Promise<PackResult> {
  const args = [CONTEXT_PY, "--data-dir", o.dataDir, "--cache-dir", o.cacheDir];
  if (o.ingestRoot) args.push("--ingest-root", o.ingestRoot);
  return new Promise((resolveRun, reject) => {
    const child = spawn(o.pythonBin, args, {
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: {
        ...process.env,
        PYTHONUTF8: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        ...(o.birthDate ? { YJ_CHILD_BIRTH_DATE: o.birthDate } : {}),
        ...(o.gestationWeeks ? { YJ_GESTATION_WEEKS: String(o.gestationWeeks) } : {}),
      },
      ...(signal ? { signal } : {}),
    });
    const out: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
    }, o.timeoutMs ?? 60_000);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.on("error", () => {
      clearTimeout(timer);
      reject(new PackError("pack_spawn_failed"));
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const json: unknown = JSON.parse(Buffer.concat(out).toString("utf8"));
        const parsed = packSchema.safeParse(json);
        if (!parsed.success) throw new Error("shape");
        resolveRun(parsed.data);
      } catch {
        reject(new PackError("pack_failed"));
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(
      JSON.stringify({
        question,
        ...(expansion ? { expansion } : {}),
        ...(familyLogs ? { familyLogs } : {}),
        ...(redFlag ? { redFlag: true } : {}),
      }),
    );
  });
}

/** 지식 보기 줄(T-K4). 질문은 넘기지 않는다. 보기가 없거나 실패하면 빈 배열. */
export function readKnowledge(
  o: PackOptions,
  domains: readonly string[],
  signal?: AbortSignal,
): Promise<unknown[]> {
  return readKnowledgeStrict(o, domains, signal).catch(() => []);
}

/**
 * 같은 줄을 읽되 **실패와 0줄을 구분한다**(T-K5): 실행 오류·시간 초과·깨진 출력·DB 읽기 오류는 던진다.
 * 고쳐 쓰기는 0줄이면 「견줄 것 없음」이므로 실패를 0줄로 보면 어긋남 검사가 꺼진다.
 */
export function readKnowledgeStrict(
  o: PackOptions,
  domains: readonly string[],
  signal?: AbortSignal,
): Promise<unknown[]> {
  const args = [CONTEXT_PY, "--data-dir", o.dataDir, "--knowledge", domains.join(",")];
  return new Promise((resolveRun, reject) => {
    const fail = () => {
      reject(new PackError("pack_failed"));
    };
    const child = spawn(o.pythonBin, args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, PYTHONUTF8: "1", PYTHONDONTWRITEBYTECODE: "1" },
      ...(signal ? { signal } : {}),
    });
    const out: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
    }, o.timeoutMs ?? 60_000);
    child.stdout.on("data", (b: Buffer) => out.push(b));
    child.on("error", () => {
      clearTimeout(timer);
      fail();
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const json = JSON.parse(Buffer.concat(out).toString("utf8")) as {
          rows?: unknown;
          error?: unknown;
        };
        if (code !== 0 || json.error !== undefined || !Array.isArray(json.rows)) fail();
        else resolveRun(json.rows as unknown[]);
      } catch {
        fail();
      }
    });
  });
}
