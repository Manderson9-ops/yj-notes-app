// 앱 의견(T-FB1) API 훅. 응답 모양은 docs/05 「앱 의견」이 정본이고 여기는 화면용 검사본이다.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_CONFIRMS,
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  WONT_REASONS,
  type FeedbackConfirm,
  type FeedbackContextInput,
  type FeedbackKind,
} from "../../../shared/feedback-schema";
import { RECORDERS, deviceId, getDefaultRecorder } from "../../lib/logs/ids";
import { api } from "../../lib/api";
import { overviewKey } from "../../lib/notesApi";

export { FEEDBACK_BODY_MAX };

const itemSchema = z.object({
  id: z.number().int(),
  kind: z.enum(FEEDBACK_KINDS),
  body: z.string(),
  status: z.enum(FEEDBACK_STATUSES),
  wontReason: z.enum(WONT_REASONS).nullable(),
  reopenCount: z.number().int(),
  confirm: z.enum(FEEDBACK_CONFIRMS).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  anchorId: z.string().nullish(),
});
export type FeedbackItem = z.infer<typeof itemSchema>;

const listSchema = z.object({ items: z.array(itemSchema) });
const createdSchema = z.object({ id: z.number().int(), status: z.enum(FEEDBACK_STATUSES) });
const confirmedSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES),
  reopenCount: z.number().int(),
});
const noticeSchema = z.object({
  item: z
    .object({
      id: z.number().int(),
      kind: z.enum(FEEDBACK_KINDS),
      body: z.string(),
      updatedAt: z.string(),
    })
    .nullable(),
});
export type NoticeItem = NonNullable<z.infer<typeof noticeSchema>["item"]>;

export const feedbackListKey = (by: string) => ["feedback", "list", by] as const;
const noticeKey = ["feedback-notice"] as const;

const INVISIBLE = /[\p{Cc}\u061C\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** 서버가 거부하는 제어 문자·보이지 않는 방향·폭 문자를 빼고 앞뒤 공백을 자른다(붙여넣기로 들어올 수 있다). */
export function cleanBody(text: string): string {
  return text.replace(INVISIBLE, " ").trim();
}

export interface SendInput {
  kind: FeedbackKind;
  body: string;
  by: string;
  route: string;
  /** 짚은 곳·화면 상태(T-FB2). 없으면 옛 화면처럼 보낸다 */
  context?: FeedbackContextInput;
}

export function useSendFeedback(onSent?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: SendInput) =>
      api("POST", "/feedback", {
        body: {
          kind: v.kind,
          body: cleanBody(v.body),
          by: v.by,
          deviceId: deviceId(),
          route: v.route,
          appVersion: __APP_VERSION__,
          build: __APP_BUILD__,
          viewportW: Math.max(1, Math.round(window.innerWidth)),
          ...(v.context ? { context: v.context } : {}),
        },
        schema: createdSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["feedback", "list"] });
      void qc.invalidateQueries({ queryKey: overviewKey });
      onSent?.();
    },
  });
}

export function useFeedbackList(by: string) {
  return useQuery({
    queryKey: feedbackListKey(by),
    enabled: by !== "",
    queryFn: () =>
      api("GET", `/feedback?by=${encodeURIComponent(by)}`, { schema: listSchema }).then(
        (r) => r.items,
      ),
  });
}

export function useConfirmFeedback() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; confirm: FeedbackConfirm }) =>
      api("POST", `/feedback/${String(v.id)}/confirm`, {
        body: { confirm: v.confirm },
        schema: confirmedSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["feedback", "list"] });
      void qc.invalidateQueries({ queryKey: overviewKey });
    },
  });
}

const knownRecorder = (v: string | null): v is (typeof RECORDERS)[number] =>
  v !== null && (RECORDERS as readonly string[]).includes(v);

/** 앱을 연 뒤 한 번만 묻는다(다시 가져오지 않는다): 보이는 상자는 최대 하나. */
export function useFeedbackNotice(enabled: boolean) {
  return useQuery({
    queryKey: noticeKey,
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnReconnect: false,
    queryFn: () => {
      const by = getDefaultRecorder();
      const sp = new URLSearchParams({ device: deviceId() });
      if (knownRecorder(by)) sp.set("by", by);
      return api("GET", `/feedback/notice?${sp.toString()}`, { schema: noticeSchema }).then(
        (r) => r.item,
      );
    },
  });
}

export function markSeen(id: number): Promise<undefined> {
  return api("POST", `/feedback/${String(id)}/seen`, { body: {} });
}
