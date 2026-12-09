// 관리자가 확인한 자료의 집 PC 미러 파일(docs/12 §10-3). 질문·턴을 집은 직후 서버에서 받아 바꿔 치기로 다시 쓴다.
import { readFileSync } from "node:fs";
import { approvedItemSchema, type ApprovedItem } from "../../shared/research-schema.ts";
import type { ApprovedResponse } from "./client.ts";
import type { Logger } from "./logger.ts";
import { writeAtomic } from "./research-store.ts";

export const MIRROR_FILE = "research-approved.json";

/** 미러 파일을 읽는다. 없거나 깨졌으면 빈 목록, 모양이 틀린 항목은 뺀다. */
export function readMirror(path: string): ApprovedItem[] {
  try {
    const j = JSON.parse(readFileSync(path, "utf8")) as { items?: unknown };
    if (!Array.isArray(j.items)) return [];
    return (j.items as unknown[]).flatMap((i) => {
      const p = approvedItemSchema.safeParse(i);
      return p.success ? [p.data] : [];
    });
  } catch {
    return [];
  }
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
