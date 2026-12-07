import { Chip } from "../../components/Chip";
import { formatYmdKo, seoulDateOf } from "../../lib/dateFormat";
import { nameOf } from "../../lib/feedback/anchorNames";
import { COPY, KIND_WORD, WONT_REASON_WORD, statusWord } from "../../lib/feedback/copy";
import { LABELS } from "../../lib/feedback/labels";
import type { FeedbackItem } from "./api";

/** 의견 목록(설정 절·미리보기가 같이 쓴다). 상태는 낱말로 읽힌다(색에만 기대지 않는다). */
export function FeedbackRows({
  items,
  busy = false,
  busyId,
  onConfirm,
}: {
  items: readonly FeedbackItem[];
  busy?: boolean;
  /** 보내는 중인 의견 번호(있으면 그 줄의 단추만 글자가 바뀐다) */
  busyId?: number | undefined;
  onConfirm: (id: number, confirm: "ok" | "still") => void;
}) {
  return (
    <ul className="fb-list" data-testid="feedback-list">
      {items.map((it) => {
        const where = it.anchorId ? nameOf(it.anchorId) : undefined;
        return (
          <li key={it.id} className="fb-row" data-status={it.status} data-fb="common.fbrow">
            <p className="fb-meta meta">
              <span>{KIND_WORD[it.kind]}</span> ·{" "}
              <span>{formatYmdKo(seoulDateOf(it.createdAt))}</span>
            </p>
            <p className="fb-body">{it.body}</p>
            {where !== undefined && (
              <p className="meta" data-testid="feedback-where">
                {COPY.pinAt} {where}
              </p>
            )}
            <p className="fb-status" data-testid="feedback-status">
              <strong>{statusWord(it.status)}</strong>
              {it.status === "wont" && it.wontReason !== null && (
                <>
                  {" "}
                  <span>{WONT_REASON_WORD[it.wontReason]}</span>
                </>
              )}
            </p>
            {it.status === "done" && (
              <div className="chip-row">
                <Chip
                  fb="common.fbrow.ok"
                  pressed={it.confirm === "ok"}
                  onPress={() => {
                    if (!busy) onConfirm(it.id, "ok");
                  }}
                >
                  {LABELS.works}
                </Chip>
                <button
                  type="button"
                  className="btn"
                  data-fb="common.fbrow.still"
                  disabled={busy}
                  onClick={() => {
                    onConfirm(it.id, "still");
                  }}
                >
                  {busy && (busyId === undefined || busyId === it.id)
                    ? LABELS.stillBrokenBusy
                    : LABELS.stillBroken}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
