// 이정표·홈 「오늘」 API 클라이언트(docs/05). 답 저장은 항목마다 차례로 보내 늦게 누른 값이 마지막이 되게 한다.
import { useCallback } from "react";
import { skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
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
  // 끊은 조회는 저절로 돌아오지 않는다: 두 조회를 다시 읽는다(첫 목록·다른 가족의 답).
  void qc.invalidateQueries({ queryKey: milestonesKey });
  void qc.invalidateQueries({ queryKey: homeTodayKey });
}

export interface Saving {
  /** 같은 항목을 다시 누른 차례 */
  seq: number;
  /** 아직 서버 답을 못 받은 값(바로 보여 준다) */
  draft?: { answer: Answer | null } | undefined;
  error?: string | undefined;
}
type SaveState = Partial<Record<string, Saving>>;

// 저장 중인 값·실패는 화면이 아니라 조회 캐시에 둔다(어느 화면으로 가도 보이고, 로그아웃·401 에서는 함께 지워진다).
// `milestonesKey` 아래에 두면 위의 끊기·다시 읽기에 걸리므로 따로 둔다.
const saveKey = ["milestone-save"] as const;

export function useSaveState(): SaveState {
  const { data } = useQuery<SaveState>({ queryKey: saveKey, queryFn: skipToken, gcTime: Infinity });
  return data ?? {};
}

/** 항목별 저장 줄. 화면을 옮겨 다녀도 같은 항목의 순서가 지켜지게 앱의 조회 캐시마다 둔다. */
const queues = new WeakMap<QueryClient, Map<string, Promise<void>>>();

export function useCheckSaver() {
  const qc = useQueryClient();
  const state = useSaveState();

  const save = useCallback(
    (id: string, answer: Answer | null, recorder: Recorder) => {
      const current = () => qc.getQueryData<SaveState>(saveKey)?.[id];
      const put = (value: Saving | undefined) => {
        qc.setQueryDefaults(saveKey, { gcTime: Infinity });
        qc.setQueryData<SaveState>(saveKey, (old) => ({ ...old, [id]: value }));
      };
      const seq = (current()?.seq ?? 0) + 1;
      const latest = () => current()?.seq === seq;
      put({ seq, draft: { answer } });
      const chains = queues.get(qc) ?? new Map<string, Promise<void>>();
      queues.set(qc, chains);
      const next = (chains.get(id) ?? Promise.resolve()).then(async () => {
        try {
          const res = await api("PUT", `/milestones/${encodeURIComponent(id)}`, {
            body: { answer, recorder },
            schema: checkResultSchema,
          });
          await applyCheck(qc, id, res.check);
          if (latest()) put(undefined);
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) handleUnauthorized(qc);
          // 뒤에 누른 값이 있으면 그 결과가 정한다.
          else if (latest()) {
            put({ seq, error: `${COPY.saveFailed} ${errorLine(e) ?? ""}` });
          }
        }
      });
      chains.set(id, next);
    },
    [qc],
  );
  return { state, save };
}
