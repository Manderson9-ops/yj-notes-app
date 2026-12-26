// 이정표·홈 「오늘」 API 클라이언트(docs/05). 답 저장은 항목마다 차례로 보내 늦게 누른 값이 마지막이 되게 한다.
import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, errorLine } from "../../lib/api";
import {
  checkResultSchema,
  homeTodaySchema,
  milestonesSchema,
  type Answer,
  type Check,
  type HomeToday,
  type Milestones,
} from "../../lib/milestoneSchemas";
import { handleUnauthorized } from "../../lib/queryClient";
import { ApiError } from "../../lib/api";
import type { Recorder } from "../../../shared/recorders";
import { COPY } from "./copy";

export const milestonesKey = ["milestones"] as const;
export const homeTodayKey = ["home", "today"] as const;

// 다른 가족이 바꾼 답은 화면을 다시 볼 때 새로 읽는다.
export function useMilestones() {
  return useQuery({
    queryKey: milestonesKey,
    queryFn: () => api("GET", "/milestones", { schema: milestonesSchema }),
    refetchOnWindowFocus: "always",
  });
}

export function useHomeToday() {
  return useQuery({
    queryKey: homeTodayKey,
    queryFn: () => api("GET", "/home/today", { schema: homeTodaySchema }),
    refetchOnWindowFocus: "always",
  });
}

async function applyCheck(qc: QueryClient, id: string, check: Check | null) {
  // 저장 전에 시작한 조회가 늦게 도착해 옛 값으로 덮지 않게 끊는다.
  await qc.cancelQueries({ queryKey: milestonesKey });
  await qc.cancelQueries({ queryKey: homeTodayKey });
  qc.setQueryData<Milestones>(milestonesKey, (old) =>
    old ? { ...old, items: old.items.map((i) => (i.id === id ? { ...i, check } : i)) } : old,
  );
  if (check) {
    qc.setQueryData<HomeToday>(homeTodayKey, (old) =>
      old ? { ...old, milestone: null, answeredToday: true } : old,
    );
  }
  void qc.invalidateQueries({ queryKey: homeTodayKey });
}

/** 항목별 저장 줄. 화면을 옮겨 다녀도 같은 항목의 순서가 지켜지게 앱의 조회 캐시마다 둔다. */
const queues = new WeakMap<QueryClient, Map<string, Promise<void>>>();

export function useCheckSaver() {
  const qc = useQueryClient();
  /** 아직 서버 답을 못 받은 값(바로 보여 준다) */
  const [drafts, setDrafts] = useState<Record<string, { answer: Answer | null } | undefined>>({});
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const seqs = useRef(new Map<string, number>());

  const save = useCallback(
    (id: string, answer: Answer | null, recorder: Recorder) => {
      const seq = (seqs.current.get(id) ?? 0) + 1;
      seqs.current.set(id, seq);
      const latest = () => seqs.current.get(id) === seq;
      setDrafts((d) => ({ ...d, [id]: { answer } }));
      setErrors((e) => ({ ...e, [id]: undefined }));
      const chains = queues.get(qc) ?? new Map<string, Promise<void>>();
      queues.set(qc, chains);
      const next = (chains.get(id) ?? Promise.resolve()).then(async () => {
        try {
          const res = await api("PUT", `/milestones/${encodeURIComponent(id)}`, {
            body: { answer, recorder },
            schema: checkResultSchema,
          });
          await applyCheck(qc, id, res.check);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) handleUnauthorized(qc);
          // 뒤에 누른 값이 있으면 그 결과가 정한다.
          if (latest()) {
            setErrors((x) => ({ ...x, [id]: `${COPY.saveFailed} ${errorLine(e) ?? ""}` }));
          }
        }
        if (latest()) setDrafts((d) => ({ ...d, [id]: undefined }));
      });
      chains.set(id, next);
    },
    [qc],
  );
  return { drafts, errors, save };
}
