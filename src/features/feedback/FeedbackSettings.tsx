import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Chip } from "../../components/Chip";
import { Notice } from "../../components/Notice";
import { Skeleton } from "../../components/motion";
import { COPY } from "../../lib/feedback/copy";
import { LABELS } from "../../lib/feedback/labels";
import { RECORDERS, getDefaultRecorder } from "../../lib/logs/ids";
import { useOverview } from "../../lib/notesApi";
import { useConfirmFeedback, useFeedbackList } from "./api";
import { FeedbackRows } from "./FeedbackRows";

export const FEEDBACK_SECTION_ID = "set-feedback";

/** 설정 「앱 의견」 절: 동기화 상태와 상관없이 늘 그린다. */
export function FeedbackSettings() {
  const overview = useOverview();
  const counts = overview.data?.feedback;
  const [by, setBy] = useState(() => getDefaultRecorder() ?? "");
  const list = useFeedbackList(by);
  const confirm = useConfirmFeedback();
  const [again, setAgain] = useState(false);
  const { hash } = useLocation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash === `#${FEEDBACK_SECTION_ID}`) ref.current?.scrollIntoView();
  }, [hash]);

  return (
    <section
      ref={ref}
      className="settings-section"
      id={FEEDBACK_SECTION_ID}
      aria-labelledby="set-feedback-h"
      data-testid="feedback-section"
      data-fb="settings.fb"
    >
      <h2 id="set-feedback-h">{LABELS.sectionTitle}</h2>
      {counts && (
        <p data-testid="feedback-counts">
          {COPY.countNew} {String(counts.new)} · {COPY.countBroken} {String(counts.broken)}
        </p>
      )}
      <p className="muted">{COPY.visibleToAll}</p>
      <p className="ask-field-label" id="set-feedback-who">
        {COPY.listWho}
      </p>
      <div className="chip-row" role="group" aria-labelledby="set-feedback-who">
        {RECORDERS.map((r) => (
          <Chip
            key={r}
            fb="settings.fb.who"
            pressed={by === r}
            onPress={() => {
              setBy(r);
              setAgain(false);
            }}
          >
            {r}
          </Chip>
        ))}
      </div>
      {by === "" ? (
        <p className="meta">{COPY.listPickWho}</p>
      ) : list.isPending ? (
        <Skeleton />
      ) : list.isError ? (
        <p className="meta">{COPY.listFail}</p>
      ) : list.data.length === 0 ? (
        <p className="meta">{COPY.empty}</p>
      ) : (
        <div className="reveal">
          <FeedbackRows
            items={list.data}
            busy={confirm.isPending}
            stillId={
              confirm.isPending && confirm.variables.confirm === "still"
                ? confirm.variables.id
                : undefined
            }
            onConfirm={(id, c) => {
              setAgain(false);
              confirm.mutate(
                { id, confirm: c },
                {
                  onSuccess: () => {
                    if (c === "still") setAgain(true);
                  },
                },
              );
            }}
          />
        </div>
      )}
      <div role="status" data-testid="feedback-again">
        {again && (
          <Notice tone="ok">
            <span>{COPY.again1}</span> <span>{COPY.again2}</span>
          </Notice>
        )}
      </div>
      {confirm.isError && (
        <div role="alert">
          <Notice tone="warn">{COPY.saveFail}</Notice>
        </div>
      )}
    </section>
  );
}
