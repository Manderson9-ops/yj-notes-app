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
  where,
  onRepin,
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
  /** 짚은 곳 한 줄(없으면 안 그린다). 「다른 곳 짚기」는 onRepin 이 있을 때만 */
  where?: string;
  onRepin?: () => void;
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
      {where !== undefined && (
        <p className="fb-where" data-testid="fb-where">
          {where}
        </p>
      )}
      {onRepin && (
        <button type="button" className="btn" data-fb="common.fbform.repin" onClick={onRepin}>
          {COPY.pinAgain}
        </button>
      )}
      <p className="ask-field-label" id={`${idPrefix}-kind`}>
        {COPY.kindLegend}
      </p>
      <ChipRadioGroup
        options={KIND_OPTIONS}
        value={kind}
        onChange={onKind}
        labelledBy={`${idPrefix}-kind`}
        fb="common.fbform.kind"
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
          data-fb="common.fbform.text"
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
            fb="common.fbform.who"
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
        <button
          type="submit"
          className="btn-primary btn-lg"
          data-fb="common.fbform.send"
          disabled={!canSend}
        >
          {sending ? LABELS.sending : LABELS.send}
        </button>
        <button type="button" className="btn" data-fb="common.fbform.close" onClick={onClose}>
          {LABELS.close}
        </button>
      </div>
    </form>
  );
}
