import { useEffect, useRef, useState } from "react";
import { Chip } from "../../components/Chip";
import { Notice } from "../../components/Notice";
import { COPY, KIND_WORD } from "../../lib/feedback/copy";
import { LABELS } from "../../lib/feedback/labels";
import { markSeen, useConfirmFeedback, useFeedbackNotice, type NoticeItem } from "./api";
import { FeedbackDialog } from "./FeedbackDialog";

export type NoticeResult = "ok" | "still" | null;

/** 반영 안내 상자의 안쪽(상태는 부모가 쥔다). 미리보기(S91)도 같은 틀을 쓴다. */
export function FeedbackNoticeBody({
  item,
  result,
  busy,
  stillBusy = false,
  failed,
  onConfirm,
  onClose,
}: {
  item: Pick<NoticeItem, "kind" | "body">;
  result: NoticeResult;
  busy: boolean;
  /** 「아직 안 돼요」를 보내는 중이면 그 단추 글자만 바뀐다 */
  stillBusy?: boolean;
  failed: boolean;
  onConfirm: (c: "ok" | "still") => void;
  onClose: () => void;
}) {
  return (
    <>
      <p className="meta">{KIND_WORD[item.kind]}</p>
      <p className="fb-body" data-testid="feedback-notice-body">
        {item.body}
      </p>
      <div role="status" data-testid="feedback-notice-result">
        {result === "still" && (
          <Notice tone="ok">
            <span>{COPY.again1}</span> <span>{COPY.again2}</span>
          </Notice>
        )}
        {result === "ok" && <Notice tone="ok">{COPY.okThanks}</Notice>}
      </div>
      {failed && (
        <div role="alert">
          <Notice tone="warn">{COPY.saveFail}</Notice>
        </div>
      )}
      <div className="actions">
        {result === null && (
          <>
            <Chip
              fb="common.fbnotice.ok"
              pressed={false}
              onPress={() => {
                if (!busy) onConfirm("ok");
              }}
            >
              {LABELS.works}
            </Chip>
            <button
              type="button"
              className="btn"
              data-fb="common.fbnotice.still"
              disabled={busy}
              onClick={() => {
                onConfirm("still");
              }}
            >
              {stillBusy ? LABELS.stillBrokenBusy : LABELS.stillBroken}
            </button>
          </>
        )}
        <button type="button" className="btn" data-fb="common.fbnotice.close" onClick={onClose}>
          {LABELS.close}
        </button>
      </div>
    </>
  );
}

/** PIN 을 통과해 앱이 열린 뒤 한 번만 묻는다. 보이는 상자는 하나고, 보이면 곧바로 「봤어요」를 알린다. */
export function FeedbackNoticeGate() {
  const q = useFeedbackNotice(true);
  const item = q.data ?? null;
  const [closed, setClosed] = useState(false);
  const [result, setResult] = useState<NoticeResult>(null);
  const confirm = useConfirmFeedback();
  const seen = useRef(false);
  const id = item?.id ?? null;
  useEffect(() => {
    if (id === null || seen.current) return;
    seen.current = true;
    markSeen(id).catch(() => undefined);
  }, [id]);
  if (item === null) return null;
  return (
    <FeedbackDialog
      open={!closed}
      title={LABELS.noticeTitle}
      testId="feedback-notice"
      onClose={() => {
        setClosed(true);
      }}
    >
      <FeedbackNoticeBody
        item={item}
        result={result}
        busy={confirm.isPending}
        stillBusy={confirm.isPending && confirm.variables.confirm === "still"}
        failed={confirm.isError}
        onConfirm={(c) => {
          confirm.mutate(
            { id: item.id, confirm: c },
            {
              onSuccess: () => {
                setResult(c);
              },
            },
          );
        }}
        onClose={() => {
          setClosed(true);
        }}
      />
    </FeedbackDialog>
  );
}
