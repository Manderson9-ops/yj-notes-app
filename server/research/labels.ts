// 화면에 그대로 보일 정해진 문구를 만든다(docs/11 §3-11). 화면도 쓰는 글은 shared/research-consts.ts 에 있다.
import {
  DOMAIN_LABELS,
  NEED_LABELS,
  RESEARCH_COPY,
  TOPIC_DOMAINS,
  type GapKind,
  type NeedStatus,
  type ResearchCode,
  type ResearchStatus,
  type TopicDomain,
} from "../../shared/research-consts.ts";

/** 찾기 요청의 상태 줄·한도 글(서버만 쓴다). */
export const REQUEST_COPY = {
  waiting: "찾아보는 중이에요. 집 PC 가 켜져 있을 때 찾아요",
  found: "찾았어요",
  recent: "최근에 찾아 둔 자료가 있어요",
  none: "이번엔 찾지 못했어요",
  paused: "오늘은 더 찾을 수 없어요",
  limit: "오늘은 더 찾아볼 수 없어요",
} as const;

export function requestLine(status: ResearchStatus, code: ResearchCode | null): string {
  if (status === "waiting" || status === "working") return REQUEST_COPY.waiting;
  if (status === "done") return code === "recent" ? REQUEST_COPY.recent : REQUEST_COPY.found;
  return code === "paused" ? REQUEST_COPY.paused : REQUEST_COPY.none;
}

export function needLabel(domain: TopicDomain, gapKind: GapKind, status: NeedStatus): string {
  return `확보할 자료: ${DOMAIN_LABELS[domain]} · ${gapKind} — ${NEED_LABELS[status]}`;
}

/** 찾은 자료로 고친 답(T-K5)의 정해진 문구. */
export const REVISE_COPY = {
  action: "할 일이 바뀌었어요",
  fill: "빈 부분을 채웠어요",
  card: "카드를 고쳤어요",
  note: "답을 고쳤어요",
  confirmed: RESEARCH_COPY.confirmed,
  unconfirmed: RESEARCH_COPY.unconfirmed,
  removed: RESEARCH_COPY.removed,
  held: {
    earlier_consult: "보류: 더 이른 상담 신호예요",
    conflict: "보류: 정식 자료와 달라요",
  },
} as const;

export function foundTag(state: "unconfirmed" | "confirmed"): string {
  return state === "confirmed" ? RESEARCH_COPY.confirmed : RESEARCH_COPY.unconfirmed;
}

export function domainChoices(): [string, string][] {
  return TOPIC_DOMAINS.map((d) => [d, DOMAIN_LABELS[d]]);
}

/** 동시에 찾기(T-K4)의 정해진 문구. 화면 코드에 넣지 않고 서버가 만들어 보낸다. */
export const FIND_COPY = {
  searching: "아는 것부터 답하고, 없는 자료는 찾고 있어요",
  revising: "자료를 찾아 답을 고치고 있어요",
  found: "자료를 찾았어요",
  none: "이 기관들에서 찾았지만 바로 쓸 자료가 없었어요",
  deferred: "오늘은 더 찾지 못해요. 적어 두었다가 찾으면 알려 드릴게요",
  failed: "자료를 찾다가 멈췄어요",
  missing: "부족했던 내용: ",
  places: "찾아본 곳: ",
  ask: "영유아 검진을 받는 소아청소년과나 가까운 육아종합지원센터에 물어봐요",
  seen: "열어 본 글",
} as const;
