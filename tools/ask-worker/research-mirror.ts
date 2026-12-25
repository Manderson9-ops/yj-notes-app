// 관리자가 확인한 자료의 집 PC 미러 파일(docs/12 §10-3). 질문·턴을 집은 직후 서버에서 받아 바꿔 치기로 다시 쓴다.
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { linkOnly } from "../../shared/research-hosts.ts";
import { approvedItemSchema, type ApprovedItem } from "../../shared/research-schema.ts";
import type { ApprovedResponse } from "./client.ts";
import type { Logger } from "./logger.ts";
import { writeAtomic } from "./research-store.ts";

export const MIRROR_FILE = "research-approved.json";

/** 미러 파일을 읽는다. 없거나 깨졌으면 빈 목록, 모양이 틀린 항목과 「다」 호스트 항목은 뺀다. */
export function readMirror(path: string): ApprovedItem[] {
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as { items?: unknown };
    if (!Array.isArray(j.items)) return [];
    return (j.items as unknown[]).flatMap((i) => {
      const p = approvedItemSchema.safeParse(i);
      return p.success && !linkOnly(p.data.url) ? [p.data] : [];
    });
  } catch {
    return [];
  }
}

/**
 * 미러 파일에서 「다」 호스트 항목을 지워 다시 쓴다(없으면 만들지 않는다). 깨진 파일은 빈 목록으로 다시 쓰고,
 * 쓰다 멈춘 임시 파일은 지운다. 고친 것의 수. 읽기·쓰기에 실패하면 던진다.
 */
export function scrubMirror(path: string): number {
  let changed = 0;
  if (existsSync(`${path}.tmp`)) {
    unlinkSync(`${path}.tmp`);
    changed += 1;
  }
  if (!existsSync(path)) return changed;
  const text = readFileSync(path, "utf8");
  let old: { updatedAt?: unknown; items?: unknown } | null;
  try {
    old = JSON.parse(text) as { updatedAt?: unknown; items?: unknown } | null;
  } catch {
    old = null; // 깨진 파일
  }
  if (!Array.isArray(old?.items)) {
    writeAtomic(path, { updatedAt: new Date().toISOString(), items: [] });
    return changed + 1;
  }
  const items = readMirror(path);
  if (old.items.length === items.length) return changed;
  writeAtomic(path, { updatedAt: old.updatedAt ?? new Date().toISOString(), items });
  return changed + old.items.length - items.length;
}

/**
 * 서버에서 받아 미러 파일을 다시 쓴다. 꺼짐(enabled=false)이면 빈 목록으로 덮어쓴다.
 * 받기가 실패하면 기존 파일을 그대로 둔다. 던지지 않는다.
 */
export async function refreshMirror(o: {
  path: string;
  fetchApproved: (signal?: AbortSignal) => Promise<ApprovedResponse>;
  log: Logger;
  now?: () => Date;
  signal?: AbortSignal;
}): Promise<void> {
  try {
    const r = await o.fetchApproved(o.signal);
    writeAtomic(o.path, {
      updatedAt: (o.now ?? (() => new Date()))().toISOString(),
      items: r.enabled ? r.items : [],
    });
    o.log("research_step", { step: "mirror", code: "ok" });
  } catch {
    o.log("research_step", { step: "mirror", code: "failed" });
  }
}
