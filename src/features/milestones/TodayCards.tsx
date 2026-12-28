// 홈의 「오늘 하나만」·「N년 전 오늘」 카드. 따로 불러오고 실패하면 조용히 숨긴다(홈의 나머지를 막지 않는다).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { formatShortKo, seoulDateOf } from "../../lib/dateFormat";
import { ANSWERS, type Answer } from "../../lib/milestoneSchemas";
import { useCheckSaver, useHomeToday } from "./api";
import { ANSWER_LABEL, COPY } from "./copy";
import { LABELS } from "./labels";
import { RecorderChips, RecorderLine, useRecorder } from "./RecorderPick";
import { UnsavedNotice } from "./UnsavedNotice";
import "./milestones.css";

export default function TodayCards() {
  const q = useHomeToday();
  const { recorder, choose, wasUnset } = useRecorder();
  const { state, save } = useCheckSaver();
  const pickRef = useRef<HTMLDivElement>(null);
  /** 이 화면에서 방금 답한 것: 무엇을 골랐는지 보이고 고칠 수 있게 */
  const [mine, setMine] = useState<{
    id: string;
    text: string;
    answer: Answer;
    /** 누른 날 */
    day: string;
  } | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const mineRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mineRef.current?.focus({ preventScroll: true });
  }, [mine]);
  const saving = mine !== null && state[mine.id]?.draft !== undefined;
  const answeredRef = useRef<HTMLParagraphElement>(null);
  const refocus = useRef(false);
  // 창으로 돌아오면 「방금 고른 답」을 거둔다: 그사이 다른 가족이 바꿨을 수 있다.
  useEffect(() => {
    if (!mine || saving) return;
    const back = () => {
      if (document.visibilityState !== "visible") return;
      refocus.current = !!cardRef.current?.contains(document.activeElement);
      setMine(null);
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [mine, saving]);
  useEffect(() => {
    if (mine || !refocus.current) return;
    refocus.current = false;
    answeredRef.current?.focus({ preventScroll: true });
  }, [mine]);
  const data = q.data;
  // 켜 둔 채 다음 날이 되어 다시 읽으면 어제 답은 거두고 오늘 것을 보인다.
  // 저장에 실패하면 단추를 되돌린다.
  const done =
    mine &&
    state[mine.id]?.error === undefined &&
    (state[mine.id]?.draft || (data?.answeredToday && seoulDateOf(q.dataUpdatedAt) === mine.day))
      ? mine
      : null;
  // 잡아 둔 높이는 답 단추가 다시 나올 때 푼다(「오늘은 답했어요」로 바뀔 때는 링크가 올라오지 않게 둔다).
  const asking =
    !done &&
    !!data?.milestone &&
    !data.answeredToday &&
    state[data.milestone.id]?.draft?.answer == null;
  useLayoutEffect(() => {
    if (asking && cardRef.current) cardRef.current.style.minHeight = "";
  }, [asking]);
  if (!data) return <UnsavedNotice />;
  const item = data.milestone;
  // 지우는 중(answer: null)은 답한 것이 아니다.
  const answered = data.answeredToday || (item !== null && state[item.id]?.draft?.answer != null);
  const error = item && !answered ? state[item.id]?.error : undefined;
  const day = data.onThisDay;
  return (
    <div className="card-stack ms-today">
      <UnsavedNotice except={error === undefined ? undefined : item?.id} />
      {(done !== null || answered || item) && (
        <section ref={cardRef} className="card" aria-labelledby="home-today" data-fb="home.today">
          <h2 id="home-today">{LABELS.today}</h2>
          {done ? (
            <div ref={mineRef} tabIndex={-1}>
              <p className="ms-text">{done.text}</p>
              <p role="status">
                {state[done.id]?.draft
                  ? COPY.saving
                  : `「${ANSWER_LABEL[done.answer]}」로 적었어요`}
              </p>
            </div>
          ) : answered || !item ? (
            <p ref={answeredRef} tabIndex={-1} role="status">
              {data.answeredToday || !item ? COPY.answered : COPY.saving}
            </p>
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
              {!wasUnset && (
                <RecorderLine
                  recorder={recorder}
                  onChange={choose}
                  fb="home.today.who"
                  change={{ fb: "home.today.who.change" }}
                />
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
                      setMine({
                        id: item.id,
                        text: item.text,
                        answer: a,
                        day: seoulDateOf(Date.now()),
                      });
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
          {/* 「답 고치기」는 아래 줄에 둔다: 방금 누른 답 단추 자리에 오지 않는다. */}
          <div className="ms-today-links">
            <Link to="/milestones" className="link" data-fb="home.today.all">
              {COPY.allLink}
            </Link>
            {done && (
              <Link
                to={`/milestones#${encodeURIComponent(done.id)}`}
                className="link"
                data-fb="home.today.edit"
              >
                {COPY.fixAnswer}
              </Link>
            )}
          </div>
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
