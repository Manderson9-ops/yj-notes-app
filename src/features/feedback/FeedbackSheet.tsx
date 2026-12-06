import { useEffect, useState, type RefObject } from "react";
import { useLocation } from "react-router-dom";
import type { FeedbackKind } from "../../../shared/feedback-schema";
import { ApiError } from "../../lib/api";
import { LABELS } from "../../lib/feedback/labels";
import { useContrast } from "../../lib/highContrast";
import { useLargeText } from "../../lib/largeText";
import { getDefaultRecorder, setDefaultRecorder } from "../../lib/logs/ids";
import { resolveScheme, useScheme } from "../../lib/scheme";
import { useTheme } from "../../lib/theme";
import { useSendFeedback } from "./api";
import { contextOf, pinLine, type Picked } from "./context";
import { FeedbackDialog } from "./FeedbackDialog";
import { FeedbackForm, type SendState } from "./FeedbackForm";
import "./pin.css";

interface Draft {
  kind: FeedbackKind | null;
  text: string;
}

/**
 * 헤더 「앱 의견」 시트. 쓰던 글은 닫아도 남고, 보내면 비운다. 오프라인 대기열에 넣지 않는다(의견은 기록이 아니다).
 * `pick` 은 짚은 곳(null 이면 「이 화면 전체」). 「다른 곳 짚기」는 글을 둔 채 짚기 모드로 돌아간다.
 */
export function FeedbackSheet({
  open,
  pick,
  onClose,
  onRepin,
  returnFocus,
}: {
  open: boolean;
  pick: Picked | null;
  onClose: () => void;
  onRepin: () => void;
  returnFocus?: RefObject<HTMLElement | null> | undefined;
}) {
  const [draft, setDraft] = useState<Draft>({ kind: null, text: "" });
  useEffect(() => {
    const el = open ? pick?.el : undefined;
    el?.setAttribute("data-fb-pick", "");
    return () => {
      el?.removeAttribute("data-fb-pick");
    };
  }, [open, pick]);
  return (
    <FeedbackDialog
      open={open}
      title={LABELS.sheetTitle}
      onClose={onClose}
      testId="feedback-sheet"
      returnFocus={returnFocus}
    >
      <SheetBody
        draft={draft}
        setDraft={setDraft}
        pick={pick}
        onClose={onClose}
        onRepin={onRepin}
      />
    </FeedbackDialog>
  );
}

function SheetBody({
  draft,
  setDraft,
  pick,
  onClose,
  onRepin,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  pick: Picked | null;
  onClose: () => void;
  onRepin: () => void;
}) {
  const { pathname } = useLocation();
  const [by, setBy] = useState(() => getDefaultRecorder() ?? "");
  const [theme] = useTheme();
  const [schemePref] = useScheme();
  const [contrast] = useContrast();
  const [largeText] = useLargeText();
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
      where={pinLine(pick)}
      onRepin={onRepin}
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
        send.mutate({
          kind: draft.kind,
          body: draft.text,
          by,
          route: pathname,
          context: contextOf(pick, {
            theme,
            scheme: resolveScheme(schemePref),
            contrast,
            largeText,
            viewportH: window.innerHeight,
          }),
        });
      }}
    />
  );
}
