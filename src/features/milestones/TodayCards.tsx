// 홈의 「오늘 하나만」·「N년 전 오늘」 카드. 따로 불러오고 실패하면 조용히 숨긴다(홈의 나머지를 막지 않는다).
import { Link } from "react-router-dom";
import { formatShortKo } from "../../lib/dateFormat";
import { ANSWERS } from "../../lib/milestoneSchemas";
import { useCheckSaver, useHomeToday } from "./api";
import { ANSWER_LABEL, COPY } from "./copy";
import { LABELS } from "./labels";
import { RecorderChips, useRecorder } from "./RecorderPick";
import "./milestones.css";

export default function TodayCards() {
  const q = useHomeToday();
  const { recorder, choose, wasUnset } = useRecorder();
  const { drafts, errors, save } = useCheckSaver();
  const data = q.data;
  if (!data) return null;
  const item = data.milestone;
  const answered = data.answeredToday || (item !== null && drafts[item.id] !== undefined);
  const day = data.onThisDay;
  return (
    <div className="card-stack ms-today">
      {(answered || item) && (
        <section className="card" aria-labelledby="home-today" data-fb="home.today">
          <h2 id="home-today">{LABELS.today}</h2>
          {answered || !item ? (
            <p role="status">{COPY.answered}</p>
          ) : (
            <>
              <p className="ms-text" id="home-today-text">
                {item.text}
              </p>
              {wasUnset && (
                <>
                  <p className="meta">{COPY.pickRecorder}</p>
                  <RecorderChips value={recorder} onChange={choose} fb="home.today.who" />
                </>
              )}
              <div className="chip-row" role="group" aria-labelledby="home-today-text">
                {ANSWERS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    className="chip"
                    data-fb="home.today.answer"
                    disabled={recorder === null}
                    onClick={() => {
                      if (recorder) save(item.id, a, recorder);
                    }}
                  >
                    {ANSWER_LABEL[a]}
                  </button>
                ))}
              </div>
              {errors[item.id] && (
                <p className="ms-error" role="alert">
                  {errors[item.id]}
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
