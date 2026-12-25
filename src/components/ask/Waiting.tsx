// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { useState, type Ref } from "react";
import { Link } from "react-router-dom";
import type { AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { reaskByLine, STATUS_LINE, STEPS, stepIndex } from "../../lib/ask/format";
import { LABELS } from "../../lib/ask/labels";
import { splitReaskReason } from "../../../shared/ask-schema";
import { CheckIcon } from "../icons";
import { Notice } from "../Notice";
import { Instant } from "./Instant";
import { WorkerStatus } from "./WorkerStatus";

/** 다시 답변 중이면 줄 문구를 「다시 작성」 쪽으로 바꾼다(단계 모양은 그대로). */
function lineOf(status: AskDetail["status"], reasking: boolean): string {
  if (!reasking) return STATUS_LINE[status];
  if (status === "reviewing") return COPY.reaskReview;
  if (status === "pending") return COPY.reaskPending;
  return `${COPY.reaskLine1} ${COPY.reaskLine2}`;
}

export function Progress({ status, reasking }: { status: AskDetail["status"]; reasking: boolean }) {
  const at = stepIndex(status);
  // 미완료에서 완료로 바뀐 단계만 체크가 그려진다(T-MO1 M36-15): 다시 답변으로 되돌아갔다 끝나도 다시 그려지고, 처음부터 끝나 있던 단계는 그대로 보인다.
  const [prev, setPrev] = useState({ at, status, fresh: [] as number[] });
  if (prev.at !== at || prev.status !== status) {
    const was = (i: number) => i < prev.at || prev.status === "done";
    const fresh = STEPS.flatMap((_, i) => ((i < at || status === "done") && !was(i) ? [i] : []));
    setPrev({ at, status, fresh });
  }
  return (
    <>
      <ol className="ask-progress" aria-label="진행 단계">
        {STEPS.map((label, i) => (
          <li
            key={label}
            data-state={i < at || status === "done" ? "done" : i === at ? "now" : "next"}
            data-draw={prev.fresh.includes(i) ? "1" : undefined}
            aria-current={i === at && status !== "done" ? "step" : undefined}
          >
            {i < at || status === "done" ? (
              <CheckIcon size={16} />
            ) : (
              <span aria-hidden="true">{i + 1}</span>
            )}
            <span>{reasking && label === "작성 중" ? "다시 작성 중" : label}</span>
          </li>
        ))}
      </ol>
      <p role="status" aria-live="polite" className="ask-status-line">
        {lineOf(status, reasking)}
      </p>
    </>
  );
}

/**
 * 답이 오기 전(또는 실패한)의 말풍선 하나: 진행 단계 + 집 PC 상태 + 비슷한 기록. 실패면 안내와 「새로 질문하기」.
 * 답이 오면 이 말풍선이 있던 자리에 답 카드가 온다.
 */
export function WaitingBubble({
  detail,
  medianTotalMs,
  checkedAt,
  headingRef,
}: {
  detail: AskDetail;
  medianTotalMs: number | null;
  checkedAt: number;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const { status, question } = detail;
  const reasking = detail.reask.count > 0 && status !== "done" && status !== "failed";
  const reaskChoice = detail.reask.reason
    ? (splitReaskReason(detail.reask.reason).choice ?? detail.reask.reason)
    : "";
  return (
    <div className="ask-bubble ask-wait" data-role="reply">
      <h2 id="ask-progress" ref={headingRef} tabIndex={-1}>
        진행 상황
      </h2>
      <Progress status={status} reasking={reasking} />
      {reasking && (
        <p className="ask-reask-by" data-testid="ask-reask-by">
          {reaskByLine(detail.reask.by ?? "", reaskChoice)}
        </p>
      )}
      {status !== "failed" && (
        <WorkerStatus detail={detail} medianTotalMs={medianTotalMs} checkedAt={checkedAt} />
      )}
      {status !== "failed" && detail.find?.status === "searching" && (
        <p className="meta">{detail.find.line}</p>
      )}
      {status === "failed" && (
        <>
          <Notice tone="alert">
            <span>{COPY.fail1}</span> <span>{COPY.fail2}</span>
          </Notice>
          <p>
            <Link to="/ask" className="btn" data-fb="ask-detail.new">
              {LABELS.askNew}
            </Link>
          </p>
        </>
      )}
      <Instant id={question.id} />
    </div>
  );
}
