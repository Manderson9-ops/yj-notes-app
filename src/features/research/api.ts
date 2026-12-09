// 앱 안 자료 찾기(T-G2) API 훅. 응답 모양의 정본은 shared/research-schema.ts, 서버는 server/routes/research.ts.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { EvidenceState } from "../../../shared/research-consts";
import { adminFoundSchema, meSchema } from "../../../shared/research-view";
import { ApiError, api } from "../../lib/api";
import { askKey } from "../../lib/ask/api";

export const researchKey = ["research"] as const;

/** 이 기기의 표시값·관리자 기기인가·켜짐인가. 실패하면 꺼짐으로 본다(화면 요소를 그리지 않는다). */
export function useResearchMe() {
  return useQuery({
    queryKey: [...researchKey, "me"],
    queryFn: () => api("GET", "/research/me", { schema: meSchema }),
    staleTime: 60_000,
    retry: false,
  });
}

const createdSchema = z.object({ id: z.number().int(), status: z.string() });

/** 「자료 찾아보기」: 본문 없음. 성공하면 상세를 다시 본다. */
export function useRequestResearch(questionId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api("POST", `/ask/${String(questionId)}/research`, { body: {}, schema: createdSchema }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [...askKey, "detail", questionId] });
    },
  });
}

/** 관리자 기기만: 찾은 자료(인용·요약 포함). */
export function useAdminFound(status: EvidenceState, enabled: boolean) {
  return useQuery({
    queryKey: [...researchKey, "found", status],
    queryFn: () => api("GET", `/research/found?status=${status}`, { schema: adminFoundSchema }),
    enabled,
    retry: false,
  });
}

export function useDecide() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; decision: "confirm" | "discard" }) =>
      api("POST", `/evidence-found/${String(v.id)}/decision`, {
        body: { decision: v.decision },
        schema: z.object({ id: z.number().int(), status: z.string() }),
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [...researchKey, "found"] });
    },
  });
}

export function useAddByUrl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { url: string; domain: string }) =>
      api("POST", "/research/by-url", { body: v, schema: createdSchema }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: [...researchKey, "found"] });
    },
  });
}

/** 한도·꺼짐 같은 오류 코드를 화면 문구 갈래로 나눈다. */
export function researchErrorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}
