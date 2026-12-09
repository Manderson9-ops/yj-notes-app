// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 답 카드 아래 「확보할 자료」 줄·「자료 찾아보기」·「새로 찾은 자료」·「새 자료로 다시 답 받기」(docs/11 §3-11).
// 글은 정해진 목록(RESEARCH_COPY·NEED_LABELS·GAP_KINDS·DOMAIN_LABELS)과 서버가 정리해 준 제목·기관 이름뿐이고, 모두 글자로만 그린다.
import {
  DOMAIN_LABELS,
  NEED_LABELS,
  REASK_NEW_MATERIAL,
  RESEARCH_COPY,
} from "../../../shared/research-consts";
import type { ResearchBlock } from "../../../shared/research-view";
import { useAskReask, type AskDetail } from "../../lib/ask/api";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { Notice } from "../../components/Notice";
import { researchErrorCode, useRequestResearch } from "./api";

type Req = NonNullable<ResearchBlock["request"]>;

/** 요청 상태 줄의 정해진 문구. */
export function requestLine(r: Req): string {
  if (r.status === "waiting" || r.status === "working") return RESEARCH_COPY.waiting;
  if (r.status === "done") return r.code === "recent" ? RESEARCH_COPY.recent : RESEARCH_COPY.found;
  return r.code === "paused" ? RESEARCH_COPY.paused : RESEARCH_COPY.none;
}

export function ResearchSection({ detail }: { detail: AskDetail }) {
  const id = detail.question.id;
  const block = detail.research;
  const request = useRequestResearch(id);
  const reask = useAskReask(id);
  if (!block || detail.status !== "done" || detail.redLock || detail.redFlag) return null;
  const pending = block.request?.status === "waiting" || block.request?.status === "working";
  const limited = researchErrorCode(request.error) === "research_limit";
  const by = getDefaultRecorder() ?? "가족";
  return (
    <section className="ask-research" aria-labelledby="ask-research-h" data-testid="ask-research">
      <h3 id="ask-research-h">자료</h3>
      {block.needs.length > 0 && (
        <ul className="ask-list" data-testid="ask-needs">
          {block.needs.map((n) => (
            <li key={`${n.domain}-${n.gapKind}`}>
              확보할 자료: {DOMAIN_LABELS[n.domain]} · {n.gapKind} — {NEED_LABELS[n.status]}
            </li>
          ))}
        </ul>
      )}
      {block.request && (
        <p className="meta" data-testid="ask-research-line">
          {requestLine(block.request)}
        </p>
      )}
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
            {RESEARCH_COPY.find}
          </button>
        </p>
      )}
      {limited && <Notice tone="warn">{RESEARCH_COPY.limit}</Notice>}
      {block.found.length > 0 && (
        <>
          <h4>새로 찾은 자료(확인 전)</h4>
          <ul className="ask-list" data-testid="ask-found">
            {block.found.map((f) => (
              <li key={f.id}>
                {f.org} · {f.title}{" "}
                <a href={f.url} target="_blank" rel="noopener noreferrer">
                  열기
                </a>
                <span className="meta">
                  {" "}
                  ({f.host}) ·{" "}
                  {f.state === "confirmed" ? RESEARCH_COPY.confirmed : RESEARCH_COPY.unconfirmed}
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
            {RESEARCH_COPY.reask}
          </button>
        </p>
      )}
    </section>
  );
}
