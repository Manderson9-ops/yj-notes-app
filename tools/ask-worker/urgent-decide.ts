// 「이 글이 위급한가」를 한 곳에서 정한다(docs/11 §3-2).
import { detectRedFlag } from "../../server/ask/redflags.ts";

/** 위급을 확정하지는 않는 애매한 낱말 규칙 번호(규칙 쪽에 `hints` 가 없으면 빈 목록). */
export const hintRules = (text: string): number[] =>
  (detectRedFlag(text) as { hints?: number[] }).hints ?? [];

export const HINT_LINE = "# 위급일 수 있는 말이 질문 글에 있어요. urgent 를 특히 잘 판단해요.";

export interface UrgentSigns {
  redFlag: boolean;
  /** 낱말 규칙의 hints 만 걸린 글. 검토를 못 받으면 위급이다. */
  hint: boolean;
  /** 첫 초안이 10단계였는가(짧은 답에는 단계가 없다). */
  firstTen: boolean;
  /** 받은 검토의 urgent 를 순서대로. */
  reviews: readonly boolean[];
  /** 질문만 주고 다시 물은 답(안 물었으면 undefined). */
  asked?: boolean | undefined;
}

/**
 * 참·거짓이면 확정, "ask" 면 질문만 주고 한 번 더 묻는다.
 * 검토가 엇갈리거나, 10단계 초안을 검토 한 번만으로 낮추게 될 때 묻는다. 카드가 10단계라는 것은 보지 않는다.
 */
export function decideUrgent(s: UrgentSigns): boolean | "ask" {
  if (s.redFlag) return true;
  if (s.asked !== undefined) return s.asked;
  if (s.reviews.length === 0) return s.hint ? true : s.firstTen ? "ask" : false;
  if (s.reviews.every(Boolean)) return true;
  if (s.reviews.some(Boolean)) return "ask";
  return s.firstTen && s.reviews.length === 1 ? "ask" : false;
}
