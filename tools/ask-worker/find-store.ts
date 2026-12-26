// 동시에 찾기의 진행 파일(T-K4, docs/12 §9-3): 한 질문(턴)에 파일 하나. 질문 글과 요지는 적지 않는다.
import { readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { domainSchema, FindReportSchema, gapKindSchema } from "../../shared/research-schema.ts";
import { localDay, writeAtomic } from "./research-store.ts";

export const FIND_DIR = "research-finds";
export const FIND_KEEP_DAYS = 30;
const JUDGE_FILE = "_judge.json";
const NAME_RE = /^\d+-\d+\.json$/;

export const FIND_STATES = [
  "queued",
  "judging",
  "searching",
  "reporting",
  "done",
  "covered",
  "deferred",
  "closed",
] as const;
export type FindState = (typeof FIND_STATES)[number];

const findSchema = z.object({
  v: z.literal(1),
  questionId: z.number().int(),
  turnId: z.number().int(),
  state: z.enum(FIND_STATES),
  domain: domainSchema,
  topic: z.string(),
  ageMonths: z.number().nullable(),
  asks: z.array(gapKindSchema),
  rows: z.partialRecord(gapKindSchema, z.number()),
  milestoneRefs: z.array(z.string()),
  direct: z.array(z.string()),
  notDirect: z.array(z.string()),
  missing: z.array(gapKindSchema),
  gapKinds: z.array(gapKindSchema),
  /** 확보 목록에 이미 적은 종류(두 번 세지 않는다). */
  noted: z.array(gapKindSchema).default([]),
  general: z.boolean(),
  reason: z.string().nullable(),
  tries: z.number().int(),
  recordIds: z.array(z.string()),
  /** 서버에 보낼(보낸) 끝 상태 본문. */
  outcome: FindReportSchema.nullable(),
  /** `reporting` 이 된 때. 보고를 그만두는 30일을 여기서 센다. */
  reportingAt: z.string().nullable().default(null),
  /** 미룬 적이 있으면 그 날(집 PC 날짜). */
  deferredDay: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type FindJob = z.infer<typeof findSchema>;

export const findKeyOf = (j: { questionId: number; turnId: number }): string =>
  `${String(j.questionId)}-${String(j.turnId)}`;

export function readFind(dir: string, key: string): FindJob | null {
  try {
    const p = findSchema.safeParse(JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8")));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** 쓰지 못하면 false. */
export function writeFind(dir: string, job: FindJob, now: Date): boolean {
  job.updatedAt = now.toISOString();
  try {
    writeAtomic(join(dir, `${findKeyOf(job)}.json`), job);
    return true;
  } catch {
    return false;
  }
}

/** 오래된 것부터. 깨진 파일과 `_judge.json` 은 빠진다. */
export function listFinds(dir: string): FindJob[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => NAME_RE.test(n));
  } catch {
    return [];
  }
  return names
    .flatMap((n) => readFind(dir, n.slice(0, -".json".length)) ?? [])
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.questionId - b.questionId);
}

/** 내용이 깨진 진행 파일. 번호는 파일 이름에서 읽고, 이름이 다른 꼴이면 null. 읽기 자체가 안 되는 파일은 다음에 본다. */
export function brokenFinds(
  dir: string,
): { name: string; ids: { questionId: number; turnId: number } | null }[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json") && n !== JUDGE_FILE);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    let text: string;
    try {
      text = readFileSync(join(dir, name), "utf8");
    } catch {
      return [];
    }
    try {
      if (findSchema.safeParse(JSON.parse(text)).success) return [];
    } catch {
      // JSON 이 아니다
    }
    const m = NAME_RE.test(name) ? name.slice(0, -".json".length).split("-") : null;
    return [{ name, ids: m ? { questionId: Number(m[0]), turnId: Number(m[1]) } : null }];
  });
}

/** 끝난 파일(done·covered·closed)은 30일 뒤 지운다. */
export function pruneFinds(dir: string, now: Date): void {
  const before = now.getTime() - FIND_KEEP_DAYS * 86_400_000;
  for (const j of listFinds(dir)) {
    if (!["done", "covered", "closed"].includes(j.state) || !(Date.parse(j.updatedAt) < before))
      continue;
    try {
      unlinkSync(join(dir, `${findKeyOf(j)}.json`));
    } catch {
      // 다음 시작 때 다시
    }
  }
}

const judgeSchema = z.object({ day: z.string(), count: z.number().int().min(0) });

/** 오늘 판정 몫이 남았으면 부르기 전에 올려 적고 true. 적지 못해도 false. */
export function takeJudge(dir: string, max: number, now: Date): boolean {
  const day = localDay(now);
  let count = 0;
  try {
    const p = judgeSchema.safeParse(JSON.parse(readFileSync(join(dir, JUDGE_FILE), "utf8")));
    if (p.success && p.data.day === day) count = p.data.count;
  } catch {
    // 없으면 0부터
  }
  if (count >= max) return false;
  try {
    writeAtomic(join(dir, JUDGE_FILE), { day, count: count + 1 });
    return true;
  } catch {
    return false;
  }
}
