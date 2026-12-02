import { ChipRadioGroup } from "../../components/ChipRadioGroup";
import { Chip } from "../../components/Chip";
import { Notice } from "../../components/Notice";
import { COPY, KIND_WORD } from "../../lib/feedback/copy";
import { LABELS } from "../../lib/feedback/labels";
import { RECORDERS } from "../../lib/logs/ids";
import { FEEDBACK_BODY_MAX } from "./api";
import { FEEDBACK_KINDS, type FeedbackKind } from "../../../shared/feedback-schema";

export type SendState = "idle" | "sending" | "sent" | "too_many" | "failed";

const KIND_OPTIONS = FEEDBACK_KINDS.map((k) => ({ value: k, label: KIND_WORD[k] }));
const SHOW_LEFT_FROM = 200;

/** 시트 안 입력 틀(상태는 부모가 쥔다). 미리보기(S91)도 같은 틀을 쓴다. */
export function FeedbackForm({
  kind,
  text,
  by,
  state,
  idPrefix = "fb",
  onKind,
  onText,
  onBy,
  onSend,
  onClose,
}: {
  kind: FeedbackKind | null;
  text: string;
  by: string;
  state: SendState;
  idPrefix?: string;
  onKind: (k: FeedbackKind) => void;
  onText: (t: string) => void;
  onBy: (r: string) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const sending = state === "sending";
  const canSend = kind !== null && by !== "" && text.trim() !== "" && !sending;
  const left = FEEDBACK_BODY_MAX - text.length;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
    >
      <p className="muted">
        <span>{COPY.guide1}</span> <span>{COPY.guide2}</span>
      </p>
      <p className="ask-field-label" id={`${idPrefix}-kind`}>
        {COPY.kindLegend}
      </p>
      <ChipRadioGroup
        options={KIND_OPTIONS}
        value={kind}
        onChange={onKind}
        labelledBy={`${idPrefix}-kind`}
      />
      <div className="field-row">
        <label htmlFor={`${idPrefix}-text`} className="ask-field-label">
          {COPY.textLabel}
        </label>
        <input
          id={`${idPrefix}-text`}
          type="text"
          className="field"
          maxLength={FEEDBACK_BODY_MAX}
          placeholder={COPY.textHint}
          value={text}
          autoComplete="off"
          onChange={(e) => {
            onText(e.target.value);
          }}
        />
        {text.length > SHOW_LEFT_FROM && (
          <p className="meta" data-testid="fb-left">
            {COPY.left} {String(left)}
          </p>
        )}
      </div>
      <p className="ask-field-label" id={`${idPrefix}-who`}>
        {COPY.whoLegend}
      </p>
      <div className="chip-row" role="group" aria-labelledby={`${idPrefix}-who`}>
        {RECORDERS.map((r) => (
          <Chip
            key={r}
            pressed={by === r}
            onPress={() => {
              onBy(r);
            }}
          >
            {r}
          </Chip>
        ))}
      </div>
      <div role="status" className="fb-live" data-testid="fb-live">
        {state === "sent" && (
          <Notice tone="ok">
            <span>{COPY.sent1}</span> <span>{COPY.sent2}</span>
          </Notice>
        )}
      </div>
      {state === "too_many" && (
        <div role="alert">
          <Notice tone="warn">
            <span>{COPY.many1}</span> <span>{COPY.many2}</span>
          </Notice>
        </div>
      )}
      {state === "failed" && (
        <div role="alert">
          <Notice tone="warn">
            <span>{COPY.fail1}</span> <span>{COPY.fail2}</span>
          </Notice>
        </div>
      )}
      {by === "" && <p className="meta">{COPY.pickWho}</p>}
      <div className="actions">
        <button type="submit" className="btn-primary btn-lg" disabled={!canSend}>
          {sending ? LABELS.sending : LABELS.send}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          {LABELS.close}
        </button>
      </div>
    </form>
  );
}
