import { useState } from "react";
import type { FeedbackKind } from "../../../shared/feedback-schema";
import { LABELS } from "../../lib/feedback/labels";
import { FeedbackForm } from "./FeedbackForm";
import { FeedbackNoticeBody } from "./FeedbackNotice";
import { FeedbackRows } from "./FeedbackRows";
import { PREVIEW_FEEDBACK, PREVIEW_NOTICE } from "./previewData";

/** S91 미리보기: 시트·목록·반영 안내를 합성 자료로 한 화면에(대화상자 틀 없이 안쪽만). */
export function FeedbackPreview() {
  const [kind, setKind] = useState<FeedbackKind | null>("broken");
  const [text, setText] = useState("");
  const [by, setBy] = useState("엄마");
  return (
    <>
      <h3>{LABELS.sheetTitle}</h3>
      <div className="card">
        <FeedbackForm
          idPrefix="pv-fb"
          kind={kind}
          text={text}
          by={by}
          state="idle"
          onKind={setKind}
          onText={setText}
          onBy={setBy}
          onSend={() => undefined}
          onClose={() => undefined}
        />
      </div>
      <div className="card">
        <FeedbackRows items={PREVIEW_FEEDBACK} onConfirm={() => undefined} />
      </div>
      <h3>{LABELS.noticeTitle}</h3>
      <div className="card">
        <FeedbackNoticeBody
          item={PREVIEW_NOTICE}
          result={null}
          busy={false}
          failed={false}
          onConfirm={() => undefined}
          onClose={() => undefined}
        />
      </div>
    </>
  );
}
