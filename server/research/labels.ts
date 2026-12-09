// 화면에 그대로 보일 정해진 문구를 만든다(docs/11 §3-11). 글은 shared/research-consts.ts 의 목록에서만 가져온다.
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

export function requestLine(status: ResearchStatus, code: ResearchCode | null): string {
  if (status === "waiting" || status === "working") return RESEARCH_COPY.waiting;
  if (status === "done") return code === "recent" ? RESEARCH_COPY.recent : RESEARCH_COPY.found;
  return code === "paused" ? RESEARCH_COPY.paused : RESEARCH_COPY.none;
}

export function needLabel(domain: TopicDomain, gapKind: GapKind, status: NeedStatus): string {
  return `확보할 자료: ${DOMAIN_LABELS[domain]} · ${gapKind} — ${NEED_LABELS[status]}`;
}

export function foundTag(state: "unconfirmed" | "confirmed"): string {
  return state === "confirmed" ? RESEARCH_COPY.confirmed : RESEARCH_COPY.unconfirmed;
}

export function domainChoices(): [string, string][] {
  return TOPIC_DOMAINS.map((d) => [d, DOMAIN_LABELS[d]]);
}
