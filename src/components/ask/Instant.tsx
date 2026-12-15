// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { useId } from "react";
import { Link } from "react-router-dom";
import { errorLine } from "../../lib/api";
import { useInstant } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { formatShortKo } from "../../lib/dateFormat";

/** 비슷한 알림장·자료 목록. 기다리는 말풍선(제목 있음)과 메뉴 시트(제목은 시트가 단다)가 같이 쓴다. */
export function Instant({ id, heading = true }: { id: number; heading?: boolean }) {
  const q = useInstant(id);
  const hid = useId();
  // 오프라인이면 조회는 실패가 아니라 멈춤(isPaused)으로 남는다
  if (q.isError || (q.isPending && q.isPaused)) {
    // 시트 안에서는 빈 화면 대신 이유를 보인다(기다리는 말풍선의 목록은 조용히 비운다)
    return heading ? null : (
      <p className="meta" role="alert" data-testid="ask-instant-error">
        {q.isError ? (errorLine(q.error) ?? COPY.loadFail) : COPY.netCheck}
      </p>
    );
  }
  if (q.isPending) return null;
  const { notes, docs } = q.data;
  return (
    <section aria-labelledby={heading ? hid : undefined} data-testid="ask-instant">
      {heading && <h3 id={hid}>비슷한 알림장·자료</h3>}
      {notes.length === 0 && docs.length === 0 ? (
        <p className="meta">{COPY.noInstant}</p>
      ) : (
        <div className="card">
          {notes.map((n) => (
            <Link
              key={n.id}
              to={`/notes/${n.date}`}
              className="list-row ask-hit"
              data-fb="ask-detail.hit"
            >
              <span>
                <span className="meta">{formatShortKo(n.date)}</span>
                <br />
                {n.snippet}
              </span>
            </Link>
          ))}
          {docs.map((d) => (
            <Link
              key={d.slug}
              to={`/library/doc/${d.slug}`}
              className="list-row ask-hit"
              data-fb="ask-detail.hit"
            >
              <span>
                <span className="meta">자료</span>
                <br />
                {d.title}
              </span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
