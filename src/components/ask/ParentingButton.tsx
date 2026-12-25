// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { REASK_AS_PARENTING } from "../../../shared/crisis";
import { useAskReask, type AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { Notice } from "../Notice";

/** 위기 안내 답 아래의 단추(T-K1): 원 질문을 양육 질문으로 다시 답해 달라고 청한다. */
export function ParentingButton({ detail, onDone }: { detail: AskDetail; onDone: () => void }) {
  const reask = useAskReask(detail.question.id);
  return (
    <>
      <button
        type="button"
        className="btn ask-bodyfont"
        data-fb="ask-detail.parenting"
        disabled={reask.isPending || detail.threadActive}
        onClick={() => {
          reask.mutate(
            { by: getDefaultRecorder() ?? "가족", choice: REASK_AS_PARENTING },
            { onSuccess: onDone },
          );
        }}
      >
        {COPY.parentingBtn}
      </button>
      {reask.isError && <Notice tone="warn">{COPY.sendFail}</Notice>}
    </>
  );
}
