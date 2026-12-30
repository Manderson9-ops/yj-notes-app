// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { RESEARCH_COPY } from "../../../shared/research-consts";

/**
 * 후속 답 근거 목록에 보이는 짧은 종류 표시(T-CX2). ref 원문(근거 DB id·접두 번호)은 가족에게 보이지 않는다.
 * 판별 순서: 위에서 처음 맞는 것(docs/11-ask.md §3-8).
 */
const MILESTONE = /^(CDC|WHO)-\d+M-[A-Z]+-\d+$/;
const RESEARCH = /^(INT-|NORM-)|^[A-Z][a-z]+\d{4}[a-z]?-C\d+$/;
const SEP = " · ";

export const EVIDENCE_LABEL = {
  checkup: "검진 기록",
  note: "알림장 기록",
  guide: "가이드",
  milestone: "발달 관찰 기록",
  research: "연구 근거",
  other: "근거",
} as const;

export function evidenceLabel(ref: string): string {
  const r = ref.trim();
  if (r.startsWith("checkup:")) return EVIDENCE_LABEL.checkup;
  if (r.startsWith("note:")) return EVIDENCE_LABEL.note;
  if (r.startsWith("guide:")) return EVIDENCE_LABEL.guide;
  const at = r.indexOf(SEP);
  if (at >= 0) {
    // 새로 찾은 자료: 「기관 이름 · 제목」 — 기관 이름만. 확인 표시는 point 앞머리에 이미 있다.
    const org = r.slice(0, at).trim();
    return org === "" ? EVIDENCE_LABEL.other : org;
  }
  if (MILESTONE.test(r)) return EVIDENCE_LABEL.milestone;
  if (RESEARCH.test(r)) return EVIDENCE_LABEL.research;
  return EVIDENCE_LABEL.other;
}

// 집 PC 워커가 point 앞에 붙여 저장한 자료 표시(tools/ask-worker/checks.ts). 겹쳐 붙은 것도 있다.
const MARKS = /^\s*(?:(?:확인 전|확인된) 자료\s*[:：]\s*)+/;

/**
 * 화면·공유 글에 보일 근거 문장. 저장값은 그대로 둔다.
 * tagged(같은 줄에 상태 꼬리표가 보임)면 앞머리를 떼고, 아니면 답할 때의 상태를 밝힌 말로 바꾼다(맨 앞 표시가 가장 나중에 붙은 것).
 */
export function pointText(point: string, tagged = false): string {
  const mark = MARKS.exec(point)?.[0];
  if (mark === undefined) return point;
  const rest = point.slice(mark.length);
  if (tagged) return rest;
  return `${RESEARCH_COPY[unreadPoint(point) ? "unconfirmedThen" : "confirmedThen"]}: ${rest}`;
}

/** 저장된 근거 문장이 확인 전 자료의 것인가. */
export const unreadPoint = (point: string) => /^\s*확인 전 자료\s*[:：]/.test(point);

/** 후속 답 본문을 빈 줄 기준 문단으로 나눈다. 빈 줄이 없는 옛 답은 한 문단. */
export function replyParagraphs(reply: string): string[] {
  const parts = reply
    .split(/\r?\n[ \t]*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
  return parts.length > 0 ? parts : [reply];
}
