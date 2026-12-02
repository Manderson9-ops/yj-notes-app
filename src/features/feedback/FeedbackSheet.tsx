import { useState, type RefObject } from "react";
import { useLocation } from "react-router-dom";
import type { FeedbackKind } from "../../../shared/feedback-schema";
import { ApiError } from "../../lib/api";
import { LABELS } from "../../lib/feedback/labels";
import { getDefaultRecorder, setDefaultRecorder } from "../../lib/logs/ids";
import { useSendFeedback } from "./api";
import { FeedbackDialog } from "./FeedbackDialog";
import { FeedbackForm, type SendState } from "./FeedbackForm";

interface Draft {
  kind: FeedbackKind | null;
  text: string;
}

/** 헤더 「앱 의견」 시트. 쓰던 글은 닫아도 남고, 보내면 비운다. 오프라인 대기열에 넣지 않는다(의견은 기록이 아니다). */
export function FeedbackSheet({
  open,
  onClose,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  returnFocus?: RefObject<HTMLElement | null> | undefined;
}) {
  const [draft, setDraft] = useState<Draft>({ kind: null, text: "" });
  return (
    <FeedbackDialog
      open={open}
      title={LABELS.sheetTitle}
      onClose={onClose}
      testId="feedback-sheet"
      returnFocus={returnFocus}
    >
      <SheetBody draft={draft} setDraft={setDraft} onClose={onClose} />
    </FeedbackDialog>
  );
}

function SheetBody({
  draft,
  setDraft,
  onClose,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  onClose: () => void;
}) {
  const { pathname } = useLocation();
  const [by, setBy] = useState(() => getDefaultRecorder() ?? "");
  const send = useSendFeedback(() => {
    setDraft({ kind: null, text: "" });
  });
  const edit = (d: Draft) => {
    if (send.isSuccess) send.reset();
    setDraft(d);
  };
  const state: SendState = send.isPending
    ? "sending"
    : send.isSuccess
      ? "sent"
      : send.isError
        ? send.error instanceof ApiError && send.error.status === 429
          ? "too_many"
          : "failed"
        : "idle";
  return (
    <FeedbackForm
      kind={draft.kind}
      text={draft.text}
      by={by}
      state={state}
      onKind={(kind) => {
        edit({ ...draft, kind });
      }}
      onText={(text) => {
        edit({ ...draft, text });
      }}
      onBy={(r) => {
        setBy(r);
        setDefaultRecorder(r);
      }}
      onClose={onClose}
      onSend={() => {
        if (draft.kind === null) return;
        send.mutate({ kind: draft.kind, body: draft.text, by, route: pathname });
      }}
    />
  );
}
