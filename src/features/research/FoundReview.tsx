// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 질문 상세의 「찾은 자료 검토」 시트(관리자 기기만): 이 질문의 자료만 요약·인용과 함께 보이고 근거로 넣기·버리기를 한다.
// 시트를 연 때의 자료 번호(ids)를 기억해 두고, 버린 뒤에도 그 자리에서 다시 근거로 넣을 수 있다. 결정하면 질문 상세를 다시 본다.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { EvidenceState } from "../../../shared/research-consts";
import { Notice } from "../../components/Notice";
import { api, errorLine } from "../../lib/api";
import { askKey } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { decisionRequest, FoundItem, foundParse, useFoundPost, type FoundRow } from "./FoundParts";

/** 결정을 알리는 줄(결정한 항목 아래에 보인다). */
const DECIDED_NOTE: Partial<Record<EvidenceState, string>> = {
  confirmed: COPY.revConfirmed,
  discarded: COPY.revDiscarded,
};

async function loadRows(ids: readonly number[]): Promise<FoundRow[]> {
  const [open, kept] = await Promise.all(
    (["unconfirmed", "confirmed"] as const).map((s) =>
      api("GET", `/research/found?status=${s}`, { schema: foundParse }),
    ),
  );
  return [...(open?.items ?? []), ...(kept?.items ?? [])].filter((r) => ids.includes(r.id));
}

export function FoundReview({ questionId, ids }: { questionId: number; ids: readonly number[] }) {
  const qc = useQueryClient();
  const rows = useQuery({
    queryKey: ["research", "review", questionId, ids.join(",")],
    queryFn: () => loadRows(ids),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const post = useFoundPost();
  // 결정한 뒤의 상태를 따로 기억한다(목록을 다시 받지 않으므로 버린 자료도 그 자리에 남는다).
  const [decided, setDecided] = useState<Record<number, EvidenceState>>({});
  return (
    <div data-testid="found-review">
      {(rows.isError || (rows.isPending && rows.isPaused)) && (
        <div role="alert" data-testid="found-review-error">
          <Notice tone="warn">
            {rows.isError ? (errorLine(rows.error) ?? COPY.loadFail) : COPY.netCheck}
          </Notice>
        </div>
      )}
      {rows.data?.length === 0 && <p className="meta">{COPY.revNone}</p>}
      <ul className="ask-list">
        {rows.data?.map((r) => {
          const status = decided[r.id] ?? r.status;
          return (
            <FoundItem
              key={r.id}
              item={r}
              status={status}
              pending={post.isPending}
              error={post.error}
              note={COPY.revUsed}
              {...(decided[r.id] === undefined
                ? {}
                : { done: DECIDED_NOTE[decided[r.id] ?? "unconfirmed"] })}
              onDecide={(d) => {
                post.mutate(decisionRequest(r.id, d), {
                  onSuccess: () => {
                    setDecided((prev) => ({
                      ...prev,
                      [r.id]: d === "confirm" ? "confirmed" : "discarded",
                    }));
                    void qc.invalidateQueries({ queryKey: [...askKey, "detail", questionId] });
                  },
                });
              }}
            />
          );
        })}
      </ul>
      <p className="meta">{COPY.revSettings}</p>
    </div>
  );
}
