// 부모 위기 안내(T-K1, docs/11 §3-12): 종류·안내 줄·연락처. zod 를 import 하지 않아 화면 번들이 가볍게 가져온다.
// 화면 고정 문구는 한 문장씩 나눠 둔다(번들 한글 장문 검사 G7).

/** 배열 순서가 화면의 순서다. */
export const CRISIS_KINDS = ["shaken", "violence", "self", "harm", "unclear"] as const;
export type CrisisKind = (typeof CRISIS_KINDS)[number];

export type ContactNumber = "119" | "112" | "109" | "1577-0199";

export const CONTACT_NAMES: Record<ContactNumber, string> = {
  "119": "응급",
  "112": "경찰·학대 신고",
  "109": "자살예방 상담",
  "1577-0199": "정신건강 상담",
};

export const CRISIS_GUIDE: Record<
  CrisisKind,
  { lines: readonly string[]; contacts: readonly ContactNumber[] }
> = {
  shaken: {
    lines: ["지금 119에 전화하거나 가까운 응급실로 가요.", "겉으로 괜찮아 보여도 진료를 받아요."],
    contacts: ["119", "109", "1577-0199"],
  },
  violence: {
    lines: ["지금 112에 전화해요.", "다쳤으면 119에 전화해요."],
    contacts: ["112", "119"],
  },
  self: {
    lines: ["지금 109에 전화해 이야기해요.", "지금 위험하면 119나 112에 전화해요."],
    contacts: ["109", "1577-0199", "119", "112"],
  },
  harm: {
    lines: [
      "아이를 안전한 곳에 눕히고 잠시 떨어져요.",
      "109나 1577-0199에 전화해 이야기해요.",
      "지금 위험하면 112에 전화해요.",
    ],
    contacts: ["109", "1577-0199", "112"],
  },
  unclear: {
    lines: ["도움이 필요하면 바로 전화해요."],
    contacts: ["119", "112", "109"],
  },
};

/** 종류를 화면 순서로, 겹치지 않게. */
export function orderKinds(kinds: readonly CrisisKind[]): CrisisKind[] {
  return CRISIS_KINDS.filter((k) => kinds.includes(k));
}

/** 안내 줄(종류 순서, 같은 줄은 한 번). */
export function linesFor(kinds: readonly CrisisKind[]): string[] {
  return [...new Set(orderKinds(kinds).flatMap((k) => CRISIS_GUIDE[k].lines))];
}

/** 연락처(종류 순서대로 모으고 같은 번호는 한 번). */
export function contactsFor(kinds: readonly CrisisKind[]): ContactNumber[] {
  return [...new Set(orderKinds(kinds).flatMap((k) => CRISIS_GUIDE[k].contacts))];
}

/** 「양육 질문으로 답 받기」: 다시 답변 이유의 고정 값(자유 글 없음). */
export const REASK_AS_PARENTING = "양육 질문으로 답 받기";
