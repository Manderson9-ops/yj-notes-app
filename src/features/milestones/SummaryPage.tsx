// S45 검진 때 가져갈 한 장: 고른 목록의 글만 네 묶음으로(개수·판정 없음). 「물어볼 것」은 저장·전송하지 않는다.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Screen } from "../../components/Screen";
import { Skeleton } from "../../components/motion";
import { formatYmdKo, seoulDateOf } from "../../lib/dateFormat";
import { ANSWERS } from "../../lib/milestoneSchemas";
import { LoadError } from "../library/LoadError";
import { selectedAge } from "./age";
import { useMilestones } from "./api";
import { ANSWER_LABEL, COPY, PLAIN } from "./copy";
import "./milestones.css";

export default function SummaryPage() {
  const q = useMilestones();
  const [params] = useSearchParams();
  const [memo, setMemo] = useState("");
  const [today] = useState(() => seoulDateOf(Date.now()));
  const data = q.data;
  const age = data ? selectedAge(data, params.get("age")) : null;
  const items = data?.items.filter((i) => i.ageMonth === age) ?? [];
  const groups = [
    ...ANSWERS.map((a) => ({
      title: ANSWER_LABEL[a],
      items: items.filter((i) => i.check?.answer === a),
    })),
    { title: COPY.unanswered, items: items.filter((i) => i.check === null) },
  ];
  const sources = [...new Set(items.map((i) => i.source.url ?? i.source.name))];
  const names = [...new Set(items.map((i) => i.source.name))];

  return (
    <Screen fb="milestones-summary">
      <div className="ms-summary">
        <Link
          to={age === null ? "/milestones" : `/milestones?age=${String(age)}`}
          className="link no-print"
          data-fb="milestones-summary.back"
        >
          {COPY.backList}
        </Link>
        <h1 className="ms-bodyfont">{PLAIN.summaryTitle}</h1>
        {q.isPending ? (
          <Skeleton card />
        ) : !data ? (
          <LoadError error={q.error} onRetry={() => void q.refetch()} />
        ) : age === null ? (
          <p className="muted" data-fb="milestones-summary.list">
            {COPY.empty}
          </p>
        ) : (
          <>
            <p className="meta">
              {age}
              {COPY.months} · {COPY.madeOn} {formatYmdKo(today)}
            </p>
            <div data-fb="milestones-summary.list">
              {groups.map((g) => (
                <section key={g.title}>
                  <h2>{g.title}</h2>
                  {g.items.length === 0 ? (
                    <p className="meta">{COPY.none}</p>
                  ) : (
                    <ul>
                      {g.items.map((i) => (
                        <li key={i.id}>{i.text}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
            <section>
              <h2>{COPY.askDoctor}</h2>
              <textarea
                className="field ms-memo no-print"
                aria-label={COPY.askDoctor}
                rows={4}
                value={memo}
                data-fb="milestones-summary.memo"
                onChange={(e) => {
                  setMemo(e.target.value);
                }}
              />
              <p className="meta no-print">
                {COPY.memoHint1} {COPY.memoHint2}
              </p>
              {/* 입력칸은 보이는 만큼만 인쇄돼 인쇄용 글을 따로 둔다 */}
              <p className="ms-print-only ms-print-memo">{memo}</p>
            </section>
            <p className="meta">
              {COPY.source}: {names.join(", ")}
              {sources
                .filter((s) => s.startsWith("https://"))
                .map((url) => (
                  <span key={url} className="ms-url">
                    <a
                      className="link"
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-fb="milestones-summary.source"
                    >
                      {url}
                    </a>
                  </span>
                ))}
            </p>
            <p className="meta">{COPY.familyWrote}</p>
            <button
              type="button"
              className="btn btn-lg no-print ms-bodyfont"
              data-fb="milestones-summary.print"
              onClick={() => {
                window.print();
              }}
            >
              {PLAIN.print}
            </button>
          </>
        )}
      </div>
    </Screen>
  );
}
