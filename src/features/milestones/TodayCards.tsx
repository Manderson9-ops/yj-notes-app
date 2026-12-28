// 홈의 「오늘 하나만」·「N년 전 오늘」 카드. 따로 불러오고 실패하면 조용히 숨긴다(홈의 나머지를 막지 않는다).
import { useRef } from "react";
import { Link } from "react-router-dom";
import { formatShortKo } from "../../lib/dateFormat";
import { ANSWERS } from "../../lib/milestoneSchemas";
import { useCheckSaver, useHomeToday } from "./api";
import { ANSWER_LABEL, COPY } from "./copy";
import { LABELS } from "./labels";
import { RecorderChips, useRecorder } from "./RecorderPick";
import { UnsavedNotice } from "./UnsavedNotice";
import "./milestones.css";

export default function TodayCards() {
  const q = useHomeToday();
  const { recorder, choose, wasUnset } = useRecorder();
  const { state, save } = useCheckSaver();
  const pickRef = useRef<HTMLDivElement>(null);
  const data = q.data;
  if (!data) return <UnsavedNotice />;
  const item = data.milestone;
  // 지우는 중(answer: null)은 답한 것이 아니다.
  const answered = data.answeredToday || (item !== null && state[item.id]?.draft?.answer != null);
  const error = item && !answered ? state[item.id]?.error : undefined;
  const day = data.onThisDay;
  return (
    <div className="card-stack ms-today">
      <UnsavedNotice except={error === undefined ? undefined : item?.id} />
      {(answered || item) && (
        <section className="card" aria-labelledby="home-today" data-fb="home.today">
          <h2 id="home-today">{LABELS.today}</h2>
          {answered || !item ? (
            <p role="status">{data.answeredToday || !item ? COPY.answered : COPY.saving}</p>
          ) : (
            <>
              <p className="ms-text" id="home-today-text">
                {item.text}
              </p>
              {wasUnset && (
                <div ref={pickRef}>
                  <p className="meta">{COPY.pickRecorder}</p>
                  <RecorderChips value={recorder} onChange={choose} fb="home.today.who" />
                </div>
              )}
              <div className="chip-row" role="group" aria-labelledby="home-today-text">
                {ANSWERS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className="chip"
                    data-fb="home.today.answer"
                    onClick={(e) => {
                      if (!recorder) {
                        pickRef.current?.querySelector("button")?.focus();
                        return;
                      }
                      // 카드가 줄면 두 번째 누름이 아래 링크를 연다: 높이를 잡아 둔다.
                      const card = e.currentTarget.closest("section");
                      if (card)
                        card.style.minHeight = `${String(card.getBoundingClientRect().height)}px`;
                      save(item.id, a, recorder);
                    }}
                  >
                    {ANSWER_LABEL[a]}
                  </button>
                ))}
              </div>
              {error && (
                <p className="ms-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
          <Link to="/milestones" className="link" data-fb="home.today.all">
            {COPY.allLink}
          </Link>
        </section>
      )}
      {day && (
        <Link to={`/notes/${day.date}`} className="card ms-day" data-fb="home.onthisday">
          <strong className="ms-day-label">{day.label}</strong>
          <span className="meta">{formatShortKo(day.date)}</span>
          <span className="ms-day-line">{day.firstLine}</span>
        </Link>
      )}
    </div>
  );
}
