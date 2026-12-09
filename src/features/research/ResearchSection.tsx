// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 답 카드 아래 「확보할 자료」 줄·「자료 찾아보기」·「새로 찾은 자료」·「새 자료로 다시 답 받기」(docs/11 §3-11).
// 글은 정해진 목록(COPY·NEED_LABELS·GAP_KINDS·DOMAIN_LABELS)과 서버가 정리해 준 제목·기관 이름뿐이고, 모두 글자로만 그린다.
import { REASK_NEW_MATERIAL } from "../../../shared/research-consts";
import { useAskReask, type AskDetail } from "../../lib/ask/api";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Notice } from "../../components/Notice";
import { api, errorLine } from "../../lib/api";

export function ResearchSection({ detail }: { detail: AskDetail }) {
  const id = detail.question.id;
  const block = detail.research;
  const qc = useQueryClient();
  const request = useMutation({
    mutationFn: () => api("POST", `/ask/${String(id)}/research`, { body: {} }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["ask", "detail", id] });
    },
  });
  const reask = useAskReask(id);
  if (!block || detail.status !== "done" || detail.redLock || detail.redFlag) return null;
  const pending = block.request?.status === "waiting" || block.request?.status === "working";
  const err = errorLine(request.error ?? reask.error);
  const by = getDefaultRecorder() ?? "가족";
  return (
    <section className="ask-research" aria-labelledby="ask-research-h" data-testid="ask-research">
      <h3 id="ask-research-h">자료</h3>
      {block.needs.length > 0 && (
        <ul className="ask-list">
          {block.needs.map((n) => (
            <li key={n.label}>{n.label}</li>
          ))}
        </ul>
      )}
      {block.request && <p className="meta">{block.request.line}</p>}
      {!pending && (
        <p>
          <button
            type="button"
            className="btn"
            disabled={request.isPending}
            onClick={() => {
              request.mutate();
            }}
          >
            자료 찾아보기
          </button>
        </p>
      )}
      {err !== null && <Notice tone="warn">{err}</Notice>}
      {block.found.length > 0 && (
        <>
          <h4>새로 찾은 자료</h4>
          <ul className="ask-list" data-testid="ask-found">
            {block.found.map((f) => (
              <li key={f.id}>
                {f.org} · {f.title}{" "}
                <a
                  href={f.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${f.title} 열기`}
                >
                  열기
                </a>
                <span className="meta">
                  {" "}
                  ({f.host}) · {f.tag}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {block.canReask && (
        <p>
          <button
            type="button"
            className="btn"
            disabled={reask.isPending}
            onClick={() => {
              reask.mutate({ by, choice: REASK_NEW_MATERIAL });
            }}
          >
            {REASK_NEW_MATERIAL}
          </button>
        </p>
      )}
    </section>
  );
}
