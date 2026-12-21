// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)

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

/** 후속 답 본문을 빈 줄 기준 문단으로 나눈다. 빈 줄이 없는 옛 답은 한 문단. */
export function replyParagraphs(reply: string): string[] {
  const parts = reply
    .split(/\r?\n[ \t]*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
  return parts.length > 0 ? parts : [reply];
}
