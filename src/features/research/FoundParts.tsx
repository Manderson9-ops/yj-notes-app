// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 찾은 자료 한 항목 그리기와 결정(근거로 넣기·버리기) 호출: 설정 「찾은 자료」와 질문 상세의 검토 시트가 같이 쓴다.
// 인용·요약은 글자로만 그린다.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { EvidenceState } from "../../../shared/research-consts";
import type { AdminFound } from "../../../shared/research-view.ts";
import { Notice } from "../../components/Notice";
import { api, errorLine } from "../../lib/api";

/** 같은 출처 서버의 응답이라 모양 검사는 하지 않고 형만 붙인다(번들 한도). */
export const foundParse = { parse: (x: unknown) => x as AdminFound };

export type FoundRow = AdminFound["items"][number];
export type Decision = "confirm" | "discard";

/** 근거로 넣기·버리기·주소 넣기. 성공하든 실패하든 설정의 목록을 다시 본다. */
export function useFoundPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; body: unknown }) => api("POST", v.path, { body: v.body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["research", "found"] });
    },
  });
}

/** 한 항목의 결정 요청(경로와 본문). */
export const decisionRequest = (id: number, decision: Decision) => ({
  path: `/evidence-found/${String(id)}/decision`,
  body: { decision },
});

const LABEL = { confirm: "근거로 넣기", discard: "버리기" } as const;

/** 지금 상태가 이 결정의 결과와 같으면 그 결정 단추는 그리지 않는다. */
const sameState = (status: EvidenceState, d: Decision): boolean =>
  status === (d === "confirm" ? "confirmed" : "discarded");

export function FoundItem({
  item,
  status,
  pending,
  error,
  onDecide,
  note,
  done,
}: {
  item: FoundRow;
  /** 지금 상태(시트는 결정한 뒤의 상태를 따로 기억한다). */
  status: EvidenceState;
  pending: boolean;
  error: unknown;
  onDecide: (d: Decision) => void;
  /** 결정할 수 없는 항목(이미 답에 쓰임)에 붙일 안내. */
  note?: string;
  /** 방금 한 결정을 알리는 줄. */
  done?: string;
}) {
  const movable = item.movedAt === null;
  return (
    <li>
      <span className="meta">
        #{item.id} · {item.domainLabel} · {item.gapKind}
      </span>
      <br />
      {item.org} · {item.title}{" "}
      <a
        href={item.url}
        target="_blank"
        className="ask-open"
        rel="noopener noreferrer"
        aria-label={`${item.title} 열기`}
        data-fb="common.found.open"
      >
        열기
      </a>
      <span className="meta">
        {" "}
        ({item.host}) · 받아온 날 {item.fetchedAt.slice(0, 10)}
      </span>
      {item.quotes.map((q, i) => (
        <blockquote key={`${String(item.id)}-${String(i)}`}>{q}</blockquote>
      ))}
      {item.summary !== null && <p className="meta">{item.summary}</p>}
      {item.hold !== undefined && <p className="meta">{item.hold}</p>}
      {error !== null && error !== undefined && movable && (
        <Notice tone="warn">{errorLine(error)}</Notice>
      )}
      {status === "unconfirmed" && item.quotes.length === 0 && (
        <p className="meta">링크만 두는 자료라 확인 표시를 못 해요.</p>
      )}
      {!movable && note !== undefined && <p className="meta">{note}</p>}
      {done !== undefined && (
        <p className="ask-ok-line" role="status">
          {done}
        </p>
      )}
      {movable && (
        <p className="ask-decide">
          {(["confirm", "discard"] as const).map((d) =>
            sameState(status, d) || (d === "confirm" && item.quotes.length === 0) ? null : (
              <button
                key={d}
                type="button"
                className="btn ask-bodyfont"
                data-fb="common.found.decide"
                disabled={pending}
                onClick={() => {
                  onDecide(d);
                }}
              >
                {LABEL[d]}
              </button>
            ),
          )}
        </p>
      )}
    </li>
  );
}
