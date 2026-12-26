import { useState } from "react";
import { Link } from "react-router-dom";
import { Notice } from "../components/Notice";
import { Skeleton, markSeen, useSeen } from "../components/motion";
import { NoteRow } from "../components/NoteRow";
import { QueryError } from "../components/QueryError";
import { Screen } from "../components/Screen";
import { ThemeDecor } from "../components/decor/ThemeDecor";
import { daysSince, formatDateKo, formatYmdKo, seoulDateOf } from "../lib/dateFormat";
import TodayCards from "../features/milestones/TodayCards";
import { FEEDBACK_SECTION_ID } from "../features/feedback/FeedbackSettings";
import { COPY } from "../lib/ask/copy";
import { COPY as FB_COPY } from "../lib/feedback/copy";
import { useOverview } from "../lib/notesApi";
import {
  syncHead,
  syncLastNote,
  syncNeedsNotice,
  syncNextLine,
  syncReason,
  syncWhoLine,
} from "../lib/syncText";
import "../styles/notes.css";

// S10 홈. 맨 위는 가장 최근 알림장(조부모의 첫 질문 「오늘 뭐 했나」), 그 바로 아래 「오늘 기록하기」(채운 단추는 이것 하나), 이어서 지난 알림장,
// 「오늘 하나만」·「작년 오늘」 카드(따로 불러온다),
// 맨 아래는 사실 숫자만: 판정 문구 없음(P1).
// 14일 넘게 동기화가 없으면 주의색 안내(docs/06 §4).
const STALE_DAYS = 14;

const num = (n: number): string => n.toLocaleString("ko-KR");

function RecordButton() {
  return (
    <div className="home-actions">
      <Link to="/logs/new" className="btn-primary btn-lg" data-fb="home.record">
        오늘 기록하기
      </Link>
    </div>
  );
}

export default function HomePage() {
  const overview = useOverview();

  return (
    <Screen fb="home">
      <h1 className="sr-only">홈</h1>
      <div className="home-ask">
        <Link to="/ask" className="btn btn-lg" data-fb="home.ask">
          물어보기
        </Link>
      </div>
      {overview.isPending ? (
        <>
          <Skeleton card />
          <RecordButton />
        </>
      ) : overview.isError ? (
        <>
          <QueryError
            error={overview.error}
            onRetry={() => {
              void overview.refetch();
            }}
          />
          <RecordButton />
        </>
      ) : (
        <HomeBody data={overview.data} />
      )}
    </Screen>
  );
}

function HomeBody({ data }: { data: NonNullable<ReturnType<typeof useOverview>["data"]> }) {
  const [now] = useState(() => Date.now());
  const staleDays = data.lastIngest ? daysSince(data.lastIngest.at, now) : null;
  const syncDate = data.lastIngest ? seoulDateOf(data.lastIngest.at) : undefined;
  // T-S1: 자동 업데이트가 안 됐으면 경고 하나로 알린다. 적재 실패 안내와 겹치면 이 배너 하나만 보인다.
  const syncNotice = syncNeedsNotice(data.sync);
  const lastNote = syncLastNote(data.sync, data.range?.to ?? null);
  // 이 기기에서 아직 열지 않은 새 알림장이면 첫 카드에 점(표시가 없는 기기는 점 없음: src/components/motion.tsx 의 markSeen)
  const seen = useSeen();
  const newest = data.recentNotes[0]?.date;
  const unread = seen !== null && newest !== undefined && newest > seen;

  return (
    <div className="reveal">
      {data.ask.redUnhandled > 0 && (
        <div role="status" data-testid="home-red-unhandled" data-fb="home.red">
          <Notice tone="alert">
            <span>
              {COPY.homeRed} {num(data.ask.redUnhandled)}건.
            </span>{" "}
            <Link to="/ask" className="link" data-fb="home.red.link">
              {COPY.homeRedGo}
            </Link>
          </Notice>
        </div>
      )}
      {data.ingestState === "running" && !syncNotice && (
        <Notice tone="info">
          {/* 문장 단위로 나눈다: 번들 한글 장문 검사(G7)에 걸리지 않게(문구는 한 줄로 읽힌다) */}
          <span>자료를 갱신하는 중이에요.</span> <span>잠시 뒤 다시 확인해 주세요.</span>
        </Notice>
      )}
      {syncNotice && (
        <div data-testid="sync-notice" className="sync-notice" role="status" data-fb="home.sync">
          <Notice tone="warn">
            <span className="sr-only">주의: </span>
            <strong data-testid="sync-head">{syncHead(data.sync, now)}</strong>
            <br />
            <span data-testid="sync-reason">{syncReason(data.sync)}.</span>
            {lastNote && (
              <>
                <br />
                <span>
                  {lastNote.label} <span className="nowrap">{lastNote.date}</span>
                </span>
              </>
            )}
            <br />
            <span>{whoParts(syncWhoLine(data.sync))}</span>
            <br />
            <span>{syncNextLine(data.sync, now)}</span>
          </Notice>
        </div>
      )}
      {data.ingestState === "failed" && !syncNotice && (
        <Notice tone="warn">
          마지막 갱신이 실패했어요. <span>관리자에게 알려 주세요.</span>
        </Notice>
      )}
      <section aria-labelledby="home-notes">
        <h2 id="home-notes">최근 알림장</h2>
        {data.recentNotes.length === 0 ? (
          <>
            <div className="empty" data-fb="home.empty">
              <ThemeDecor slot="empty" variant="home" />
              <p>아직 알림장이 없어요.</p>
            </div>
            <RecordButton />
          </>
        ) : (
          <>
            <div className="card-stack">
              {data.recentNotes.slice(0, 1).map((n) => (
                <div className="card" key={n.date}>
                  <NoteRow
                    item={n}
                    unread={unread}
                    onOpen={() => {
                      markSeen(n.date);
                    }}
                  />
                </div>
              ))}
            </div>
            <RecordButton />
            <div className="card-stack">
              {data.recentNotes.slice(1).map((n) => (
                <div className="card" key={n.date}>
                  <NoteRow item={n} />
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      <TodayCards />

      <section aria-labelledby="home-sync" className="home-facts">
        <h2 id="home-sync">자료 현황</h2>
        {staleDays !== null && staleDays > STALE_DAYS && !syncNotice && (
          <Notice tone="warn">마지막 동기화가 {String(staleDays)}일 전이에요.</Notice>
        )}
        <div className="card" data-fb="home.facts">
          <dl className="kv">
            <dt>마지막 동기화</dt>
            <dd>
              {data.lastIngest && syncDate
                ? `${formatDateKo(syncDate)} · ${staleDays === 0 ? "오늘" : `${String(staleDays)}일 전`}`
                : "아직 없어요"}
            </dd>
            <dt>알림장</dt>
            <dd>{num(data.noteDays)}일</dd>
            <dt>보고서</dt>
            <dd>{num(data.reports)}건</dd>
            <dt>댓글</dt>
            <dd>{num(data.comments)}개</dd>
            {data.range && (
              <>
                <dt>기간</dt>
                <dd>
                  {formatYmdKo(data.range.from)} ~ {formatYmdKo(data.range.to)}
                </dd>
              </>
            )}
          </dl>
        </div>
        {data.feedback.broken > 0 && (
          <p className="home-feedback" data-testid="home-feedback">
            {FB_COPY.homeLine} {num(data.feedback.broken)}건{" "}
            <Link
              to={`/settings#${FEEDBACK_SECTION_ID}`}
              className="link"
              data-fb="home.feedback.link"
            >
              {FB_COPY.homeLineGo}
            </Link>
          </p>
        )}
      </section>

      {data.recentLogs.length > 0 && (
        <section aria-labelledby="home-logs">
          <h2 id="home-logs">최근 가족 기록</h2>
          <div className="card" data-fb="home.logs">
            {data.recentLogs.map((l) => (
              <div className="list-row" key={l.id}>
                <span>
                  {l.typeLabel} · {l.recorder}
                </span>
                <span className="meta">{l.occurredOn}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** 「(가족은 하실 일 없어요)」 같은 괄호 덩어리가 줄 중간에서 끊기지 않게 한 덩어리로 묶는다. */
function whoParts(line: string) {
  const i = line.indexOf("(");
  if (i < 0) return line;
  return (
    <>
      {line.slice(0, i)}
      <span className="nowrap">{line.slice(i)}</span>
    </>
  );
}
