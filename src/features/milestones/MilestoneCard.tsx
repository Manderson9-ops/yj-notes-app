// 이정표 한 항목: 글·출처·알림장 후보·가족의 답. 상태는 부모가 준다(미리보기에서도 쓴다).
import { useRef } from "react";
import { Link } from "react-router-dom";
import { ChipRadioGroup } from "../../components/ChipRadioGroup";
import { formatShortKo, formatYmdKo, seoulDateOf } from "../../lib/dateFormat";
import { ANSWERS, type Answer, type MilestoneItem } from "../../lib/milestoneSchemas";
import { ANSWER_LABEL, COPY } from "./copy";
import { LABELS } from "./labels";
import "./milestones.css";

/** 올해가 아니면 연도를 붙인다 */
const dayLabel = (date: string) =>
  date.startsWith(seoulDateOf(Date.now()).slice(0, 4)) ? formatShortKo(date) : formatYmdKo(date);

const OPTIONS = ANSWERS.map((value) => ({ value, label: ANSWER_LABEL[value] }));

export function MilestoneCard({
  item,
  draft,
  error,
  onAnswer,
}: {
  item: MilestoneItem;
  /** 저장 중인 값(있으면 그것을 먼저 보인다) */
  draft?: { answer: Answer | null } | undefined;
  error?: string | undefined;
  onAnswer: (answer: Answer | null) => void;
}) {
  const answer = draft ? draft.answer : (item.check?.answer ?? null);
  const textId = `ms-text-${item.id}`;
  const hold = useRef<number>(undefined);
  return (
    <article
      className="card ms-item"
      id={item.id}
      tabIndex={-1}
      aria-labelledby={textId}
      data-fb="milestones.item"
    >
      <p className="ms-text" id={textId}>
        {item.text}
      </p>
      <p className="meta">
        {COPY.source}:{" "}
        {item.source.url ? (
          <a
            className="link"
            href={item.source.url}
            target="_blank"
            rel="noopener noreferrer"
            data-fb="milestones.source"
          >
            {item.source.name}
          </a>
        ) : (
          item.source.name
        )}
      </p>
      {item.candidates.length > 0 && (
        <div className="chip-row">
          {item.candidates.map((d) => (
            <Link key={d} to={`/notes/${d}`} className="ms-chip" data-fb="milestones.candidate">
              {COPY.candidate} · {dayLabel(d)}
            </Link>
          ))}
        </div>
      )}
      <ChipRadioGroup
        options={OPTIONS}
        value={answer}
        onChange={onAnswer}
        labelledBy={textId}
        fb="milestones.answer"
      />
      {(draft !== undefined || answer !== null) && (
        <div className="row-center">
          {answer !== null && (
            <button
              type="button"
              className="btn"
              data-fb="milestones.clear"
              onClick={(e) => {
                // 줄이 사라져 카드가 줄면 두 번째 누름이 아래 링크를 연다: 1초 동안 높이를 지킨다.
                const card = e.currentTarget.closest("article");
                if (card) {
                  card.style.minHeight = `${String(card.getBoundingClientRect().height)}px`;
                  window.clearTimeout(hold.current);
                  hold.current = window.setTimeout(() => (card.style.minHeight = ""), 1_000);
                }
                onAnswer(null);
              }}
            >
              {LABELS.clear}
            </button>
          )}
          {draft ? (
            <span className="meta" role="status">
              {COPY.saving}
            </span>
          ) : (
            item.check && (
              <span className="meta" data-testid="ms-who">
                {item.check.recorder} · {dayLabel(seoulDateOf(item.check.updatedAt))}
              </span>
            )
          )}
        </div>
      )}
      {(answer === "not_yet" || answer === "unsure") && (
        <p className="ms-watch">
          {COPY.watch1} {COPY.watch2}{" "}
          <Link
            to="/ask"
            state={{ draft: `「${item.text}」 항목은 ${ANSWER_LABEL[answer]}. ${COPY.askHow}` }}
            className="link"
            data-fb="milestones.ask"
          >
            {COPY.askLink}
          </Link>
        </p>
      )}
      {error && (
        <p className="ms-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
