// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 lib/ask/labels.ts 에 있다.
import { useState } from "react";
import { useAskFeedback, type AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { whenKo } from "../../lib/ask/format";
import { LABELS } from "../../lib/ask/labels";
import { versionSeen } from "../../lib/ask/thread";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { Notice } from "../Notice";

/**
 * 해 봤어요 메모: 해 본 방법과 결과를 적으면 다음 답변에 반영돼요(도움 여부는 가족 의견 시트의 표).
 * 시트 제목이 「해 봤어요 메모」라 따로 제목을 달지 않는다. 시트를 닫아도 쓰던 글은 남는다.
 */
export function AskMemo({ detail }: { detail: AskDetail }) {
  const id = detail.question.id;
  const send = useAskFeedback(id);
  const by = getDefaultRecorder() ?? "가족";
  const [note, setNote] = useState("");
  return (
    <div>
      <p className="meta" id="ask-note-guide">
        {COPY.noteGuide}
      </p>
      <div className="field-row">
        <label htmlFor="ask-note" className="sr-only">
          {LABELS.noteTitle}
        </label>
        <textarea
          id="ask-note"
          aria-describedby="ask-note-guide"
          className="field field-area"
          data-fb="ask-detail.note"
          rows={3}
          maxLength={500}
          placeholder={COPY.noteHint}
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
          }}
        />
        <button
          type="button"
          className="btn"
          data-fb="ask-detail.note.send"
          disabled={send.isPending || note.trim() === ""}
          onClick={() => {
            send.mutate(
              { by, note: note.trim(), ...versionSeen(detail) },
              {
                onSuccess: () => {
                  setNote("");
                },
              },
            );
          }}
        >
          {send.isPending ? "남기는 중" : "메모 남기기"}
        </button>
      </div>
      {send.isError && (
        <div role="alert">
          <Notice tone="warn">{COPY.noteFail}</Notice>
        </div>
      )}
      {detail.feedback.length > 0 && (
        <div className="card">
          {detail.feedback.map((f) => (
            <div className="list-row" key={f.id}>
              <span>
                <span className="meta">
                  {f.by} · {whenKo(f.createdAt)}
                </span>
                <br />
                <span className="ask-note">{f.note}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
