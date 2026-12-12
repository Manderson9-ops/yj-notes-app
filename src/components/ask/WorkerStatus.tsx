// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { POLL_MS, type AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { agoKo, durationKo, lastSeenLine } from "../../lib/ask/format";
import { useNow } from "../../lib/useNow";
import { Notice } from "../Notice";

/**
 * 진행 상황 아래의 집 PC 상태(T-WS1): 켜짐·꺼짐, 기다린 시간, 작업 경과, 화면이 살아 있다는 표시.
 * 숫자는 전부 API 시각으로 계산한다. 끝난 질문(done·failed)에는 부모가 그리지 않는다(1초 시계가 돌지 않게). aria-live 는 쓰지 않는다(1초 단위 변화가 읽히지 않게 — 읽는 줄은 위의 진행 줄 하나).
 */
export function WorkerStatus({
  detail,
  medianTotalMs,
  checkedAt,
  nowMs,
}: {
  detail: AskDetail;
  /** /overview 의 최근 7일 걸린 시간 중앙값(ms). 없으면 「보통」 줄을 그리지 않는다. */
  medianTotalMs: number | null;
  /** 상세를 마지막으로 받은 시각(TanStack dataUpdatedAt, ms). */
  checkedAt: number;
  /** 시각을 이 값에 고정한다(S91 미리보기가 같은 화면을 보이게). 없으면 실제 시각이 1초마다 흐른다. */
  nowMs?: number;
}) {
  const tick = useNow(1000);
  const now = nowMs ?? tick;
  const { workerOnline: online } = detail;
  const waiting = detail.status === "pending";
  const wait = agoKo(detail.waitSince, now);
  const started = agoKo(detail.claimedAt, now);
  const progressed = agoKo(detail.progressAt, now);
  // 꺼진 대기의 「기다린 시간」은 경고 상자 안에 들어간다
  const rows: string[] = [];
  if (waiting && online && wait) rows.push(`기다린 시간 ${wait}`);
  if (!waiting && started) rows.push(`작성 시작 ${started} 전`);
  if (!waiting && medianTotalMs !== null) {
    rows.push(`보통 약 ${String(Math.max(1, Math.round(medianTotalMs / 60_000)))}분 걸려요`);
  }
  if (!waiting && progressed) rows.push(`집 PC 마지막 응답 ${progressed} 전`);

  return (
    <div className="ask-ws" data-fb="ask-detail.worker" data-testid="ask-worker-status">
      {waiting && !online && (
        <Notice tone="warn">
          {COPY.wsOff}
          <br />
          {lastSeenLine(detail.workerSeenAt, now)}
          <br />
          {COPY.wsKeep}
          {wait && (
            <>
              <br />
              기다린 시간 {wait}
            </>
          )}
        </Notice>
      )}
      {waiting && online && <p className="ask-ws-lead">{COPY.wsOn}</p>}
      {!waiting && !online && (
        <Notice tone="warn">
          {COPY.wsCut}
          <br />
          {lastSeenLine(detail.workerSeenAt, now)}
        </Notice>
      )}
      {rows.length > 0 && (
        <ul className="ask-ws-list">
          {rows.map((s, i) => (
            <li key={String(i)}>{s}</li>
          ))}
        </ul>
      )}
      {checkedAt > 0 && (
        <p className="meta" data-testid="ask-checked" data-volatile="1">
          {durationKo(now - checkedAt)} 전 확인 · {POLL_MS / 1000}초마다 새로 봐요
        </p>
      )}
    </div>
  );
}
