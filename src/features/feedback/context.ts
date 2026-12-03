// 짚은 곳·화면 상태(T-FB2): 화면이 보내는 `context` 를 만든다. 서버 범위(docs/05)를 넘는 값은 보내기 전에 맞춘다.
import {
  FEEDBACK_ITEM_INDEX_MAX,
  FEEDBACK_TRAIL_MAX,
  FEEDBACK_VIEWPORT_H_MAX,
  FEEDBACK_VIEWPORT_H_MIN,
  isAnchorIdFormat,
  type FeedbackScheme,
  type FeedbackTheme,
} from "../../../shared/feedback-enums";
import type { FeedbackContextInput } from "../../../shared/feedback-schema";
import { nameOf } from "../../lib/feedback/anchorNames";
import { COPY } from "../../lib/feedback/copy";

export interface Picked {
  /** 짚은 요소의 `data-fb` 아이디 */
  id: string;
  /** 짚은 요소를 뺀 조상 아이디(바깥 → 안쪽) */
  trail: readonly string[];
  /** 같은 아이디가 여럿일 때 화면 뿌리 안 문서 순서(0부터). 하나뿐이면 null */
  index: number | null;
  /** 짚은 요소(실선 강조용). 보내지 않는다 */
  el?: Element | undefined;
}

export interface ScreenState {
  theme: FeedbackTheme;
  scheme: FeedbackScheme;
  contrast: boolean;
  largeText: boolean;
  viewportH: number;
}

/** 가장 가까운 조상 4개(바깥 → 안쪽)만 남긴다. */
const nearest = (trail: readonly string[]): string[] => trail.slice(-FEEDBACK_TRAIL_MAX);

/** 화면 쪽 자르기: trail 4개, itemIndex 999 초과면 빼기, viewportH 1~10000. `null` 은 「화면 전체」. */
export function contextOf(p: Picked | null, s: ScreenState): FeedbackContextInput {
  const ok = p !== null && isAnchorIdFormat(p.id);
  return {
    ...(ok ? { anchorId: p.id } : {}),
    trail: ok ? nearest(p.trail).filter(isAnchorIdFormat) : [],
    ...(ok && p.index !== null && p.index <= FEEDBACK_ITEM_INDEX_MAX ? { itemIndex: p.index } : {}),
    theme: s.theme,
    scheme: s.scheme,
    contrast: s.contrast,
    largeText: s.largeText,
    viewportH: Math.min(
      FEEDBACK_VIEWPORT_H_MAX,
      Math.max(FEEDBACK_VIEWPORT_H_MIN, Math.round(s.viewportH)),
    ),
  };
}

/** 시트 머리 한 줄: 「짚은 곳: 홈 › 최근 알림장 › 알림장 카드 (3번째)」. 등록표 이름만 쓴다(화면 글자는 읽지 않는다). */
export function pinLine(p: Picked | null): string {
  const names = p
    ? [...nearest(p.trail), p.id].flatMap((id) => {
        const n = nameOf(id);
        return n === undefined ? [] : [n];
      })
    : [];
  if (p === null || names.length === 0) return COPY.pinWholeLine;
  const nth = p.index === null ? "" : ` (${String(p.index + 1)}${COPY.pinNth})`;
  return `${COPY.pinAt} ${names.join(" › ")}${nth}`;
}

/** 짚은 요소에서 아이디·조상·순번을 읽는다. 화면 글자·주소 값은 읽지 않는다. */
export function pickOf(t: Element | null): Picked | null {
  if (t === null) return null;
  const id = t.getAttribute("data-fb") ?? "";
  const up: string[] = [];
  for (
    let a = t.parentElement?.closest("[data-fb]");
    a;
    a = a.parentElement?.closest("[data-fb]")
  ) {
    up.unshift(a.getAttribute("data-fb") ?? "");
  }
  const same = [...(t.closest("main") ?? document).querySelectorAll("[data-fb]")].filter(
    (e) => e.getAttribute("data-fb") === id,
  );
  return { id, trail: up, index: same.length > 1 ? same.indexOf(t) : null, el: t };
}
