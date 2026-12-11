// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { Fragment } from "react";
import { POLL_MS, type AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import {
  checkedLine,
  elapsedMs,
  lastSeenLine,
  progressLine,
  startedLine,
  usualLine,
  waitedLine,
} from "../../lib/ask/format";
import { useNow } from "../../lib/useNow";
import { Notice } from "../Notice";

function Lines({ items }: { items: string[] }) {
  return (
    <>
      {items.map((s, i) => (
        <Fragment key={String(i)}>
          {i > 0 && <br />}
          <span>{s}</span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * 진행 상황 아래의 집 PC 상태(T-WS1): 켜짐·꺼짐, 기다린 시간, 작업 경과, 화면이 살아 있다는 표시.
 * 숫자는 전부 API 시각으로 계산한다. aria-live 는 쓰지 않는다(1초 단위 변화가 읽히지 않게 — 읽는 줄은 위의 진행 줄 하나).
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
  const { status, workerOnline: online } = detail;
  if (status === "done" || status === "failed") return null;

  const waited = elapsedMs(detail.waitSince, now);
  const started = elapsedMs(detail.claimedAt, now);
  const progressed = elapsedMs(detail.progressAt, now);
  const waitLine = waited === null ? [] : [waitedLine(waited)];
  const offWait = status === "pending" && !online;

  // 꺼진 대기의 「기다린 시간」은 아래 경고 상자 안에 들어간다
  const rows =
    status === "pending"
      ? offWait
        ? []
        : waitLine
      : [
          ...(started === null ? [] : [startedLine(started)]),
          ...(medianTotalMs === null ? [] : [usualLine(medianTotalMs)]),
          ...(progressed === null ? [] : [progressLine(progressed)]),
        ];

  return (
    <div className="ask-ws" data-fb="ask-detail.worker" data-testid="ask-worker-status">
      {offWait && (
        <Notice tone="warn">
          <Lines
            items={[
              COPY.wsOffTitle,
              lastSeenLine(detail.workerSeenAt, now),
              COPY.wsOffKeep1,
              COPY.wsOffKeep2,
              ...waitLine,
            ]}
          />
        </Notice>
      )}
      {status === "pending" && online && (
        <p className="ask-ws-lead">
          <span>{COPY.wsOn1}</span> <span>{COPY.wsOn2}</span>
        </p>
      )}
      {status !== "pending" && !online && (
        <Notice tone="warn">
          <span>{COPY.wsCut1}</span> · <span>{COPY.wsCut2}</span>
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
          {checkedLine(now - checkedAt, POLL_MS / 1000)}
        </p>
      )}
    </div>
  );
}
