// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 대화 맨 끝의 자료 캡슐(화면에 하나뿐, docs/design/ask-thread.md §5·docs/11 §3-11): 한 줄 상태 + 상태에 맞는 단추 하나.
// 글은 정해진 목록(COPY·서버가 정해 둔 상태 줄·NEED_LABELS)과 서버가 정리해 준 제목·기관 이름뿐이고, 모두 글자로만 그린다.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { REASK_NEW_MATERIAL, RESEARCH_COPY } from "../../../shared/research-consts";
import { UnreadNote } from "../../components/ask/UnreadNote";
import { ChevronIcon } from "../../components/icons";
import { Notice } from "../../components/Notice";
import { api, errorLine } from "../../lib/api";
import { useAskReask, type AskDetail } from "../../lib/ask/api";
import { COPY, foundLine, needsLine } from "../../lib/ask/copy";
import { getDefaultRecorder } from "../../lib/logs/ids";

export function ResearchSection({
  detail,
  admin,
  onReview,
  onReasked,
}: {
  detail: AskDetail;
  admin: boolean;
  onReview: () => void;
  /** 「새 자료로 다시 답 받기」를 보낸 뒤(알림·따라 내려가기는 화면이 한다). */
  onReasked: () => void;
}) {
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
  const hid = useId();
  if (!block || detail.status !== "done" || detail.redLock || detail.redFlag) return null;
  const req = block.request;
  const pending = req?.status === "waiting" || req?.status === "working";
  const err = errorLine(request.error ?? reask.error);
  const by = getDefaultRecorder() ?? "가족";
  // 동시에 찾기(T-K4): 가족 요청이 진행 중이 아니고 요청보다 새것이면 그 상태 줄을 앞세운다
  const own = detail.find;
  const auto = !pending && own && (!req || own.updatedAt > req.createdAt) ? own : null;
  // 같은 주소가 종류만 달리 두 번 올 수 있어 주소를 key 로 쓰지 않는다
  const items = [
    ...block.found.map((f) => ({ ...f, key: String(f.id) })),
    ...(auto?.links ?? []).map((f) => ({ ...f, key: `find:${f.url}` })),
  ];
  const found = items.length > 0;
  // 상태 한 줄: 찾는 중(집 PC 꺼짐이면 이어서 찾는다는 안내) · 동시에 찾기 · 찾음 · 못 찾음·쉬는 중(서버의 상태 줄) · 요청 없음
  const line = pending
    ? detail.workerOnline
      ? req.line
      : COPY.resOff
    : auto
      ? auto.line
      : found
        ? foundLine(block.found.length)
        : req
          ? req.line
          : COPY.resAsk;
  // 찾는 중·답을 고치는 중·미룬 때에는 단추를 숨긴다
  const busy = auto !== null && ["searching", "revising", "deferred"].includes(auto.status);
  const find = !pending && !busy && (
    <button
      type="button"
      className="btn ask-bodyfont"
      data-fb="ask-detail.research.find"
      disabled={request.isPending}
      onClick={() => {
        request.mutate();
      }}
    >
      {req || found || auto ? COPY.resAgain : COPY.resFind}
    </button>
  );
  return (
    <section
      className="ask-capsule"
      aria-labelledby={hid}
      data-testid="ask-research"
      data-state={pending ? "pending" : found ? "found" : "idle"}
    >
      <h3 id={hid} className="sr-only">
        자료
      </h3>
      {pending && (
        <div className="ask-cap-bar" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <i key={n} data-on={n <= (req.status === "working" ? 2 : 1) ? "1" : undefined} />
          ))}
        </div>
      )}
      <div className="ask-cap-main">
        <p>{line}</p>
        {!found && find}
      </div>
      {auto?.missing && <p className="meta">{auto.missing}</p>}
      {found && (
        <ul className="ask-list" data-testid="ask-found">
          {items.map((f) => (
            <li key={f.key}>
              {f.org} · {f.title}{" "}
              <a
                href={f.url}
                className="ask-open"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${f.title} 열기`}
                data-fb="ask-detail.found.open"
              >
                {COPY.resOpen}
              </a>
              <span className="meta">
                {" "}
                ({f.host}) · {f.tag}
              </span>
            </li>
          ))}
        </ul>
      )}
      {items.some((f) => f.tag === RESEARCH_COPY.unconfirmed) && <UnreadNote />}
      {auto?.places && <p className="meta">{auto.places}</p>}
      {auto?.ask && <p>{auto.ask}</p>}
      {(found || block.canReask) && auto?.status !== "revising" && (
        <div className="ask-cap-actions">
          {block.canReask && (
            <button
              type="button"
              className="btn ask-bodyfont"
              data-fb="ask-detail.research.reask"
              disabled={reask.isPending}
              onClick={() => {
                reask.mutate({ by, choice: REASK_NEW_MATERIAL }, { onSuccess: onReasked });
              }}
            >
              {REASK_NEW_MATERIAL}
            </button>
          )}
          {block.found.length > 0 && admin && (
            <button
              type="button"
              className="btn ask-bodyfont"
              data-fb="ask-detail.research.review"
              onClick={onReview}
            >
              {COPY.resReview}
            </button>
          )}
          {found && find}
        </div>
      )}
      {err !== null && <Notice tone="warn">{err}</Notice>}
      {block.needs.length > 0 && (
        <details className="ask-old ask-needs">
          <summary>
            <ChevronIcon size={20} />
            <span>{needsLine(block.needs.length)}</span>
          </summary>
          <ul className="ask-list">
            {block.needs.map((n) => (
              <li key={n.label}>{n.label}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
