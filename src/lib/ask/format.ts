// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { formatShortKo, seoulDateOf, timeKo } from "../dateFormat";
import type { AskStatusValue } from "./api";
import { compareCards, type ThreadCard } from "./thread";

export const STATUS_LABEL: Record<AskStatusValue, string> = {
  pending: "접수",
  claimed: "작성 중",
  answering: "작성 중",
  reviewing: "검토 중",
  done: "완료",
  failed: "답변 실패",
};

/** 진행 단계 표시(접수 → 작성 중 → 검토 중 → 완료). 현재 위치는 0~3. */
export const STEPS = ["접수", "작성 중", "검토 중", "완료"] as const;

export function stepIndex(status: AskStatusValue): number {
  switch (status) {
    case "pending":
      return 0;
    case "claimed":
    case "answering":
      return 1;
    case "reviewing":
      return 2;
    case "done":
      return 3;
    case "failed":
      return 0;
  }
}

/** 지금 상태를 한 줄로(aria-live 로 읽힌다). */
export const STATUS_LINE: Record<AskStatusValue, string> = {
  pending: "질문을 받았어요.",
  claimed: "집 PC가 질문을 받았어요.",
  answering: "답을 쓰는 중이에요.",
  reviewing: "쓴 답을 검토하는 중이에요.",
  done: "답이 나왔어요.",
  failed: "답을 만들지 못했어요.",
};

/** ISO(UTC) -> 「3월 2일 (월) 오후 4:10」 (한국 시간). */
export function whenKo(iso: string): string {
  const date = seoulDateOf(iso);
  const t = new Date(iso);
  const hm = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  }).format(t);
  return `${formatShortKo(date)} ${timeKo(hm)}`;
}

/** 지난 시간을 「45초」「12분」「3시간 5분」「2일 4시간」로(내림). 음수(시계 차이)는 0초. */
export function durationKo(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  const [x, xu, y, yu] = d
    ? [d, "일", h % 24, "시간"]
    : h
      ? [h, "시간", m % 60, "분"]
      : m
        ? [m, "분", 0, ""]
        : [s, "초", 0, ""];
  return `${String(x)}${xu}${y ? ` ${String(y)}${yu}` : ""}`;
}

/** ISO 시각이 nowMs 보다 얼마나 전인지 「12분」 꼴로. 없거나 읽을 수 없는 시각이면 null. */
export function agoKo(iso: string | null, nowMs: number): string | null {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? null : durationKo(nowMs - t);
}

/** 「마지막 신호: 12월 10일 (목) 오후 11:45 (12시간 전)」, 신호가 없으면 「아직 신호가 없어요」 */
export function lastSeenLine(seenAt: string | null, nowMs: number): string {
  const ago = agoKo(seenAt, nowMs);
  return seenAt && ago ? `마지막 신호: ${whenKo(seenAt)} (${ago} 전)` : "아직 신호가 없어요";
}

/** 받침이 있으면 이, 없으면 가(이름 뒤 주격 조사). 한글이 아니면 「가」. */
export function subjectParticle(name: string): "이" | "가" {
  const last = name.trim().at(-1);
  if (last === undefined) return "가";
  const code = last.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return "가";
  return (code - 0xac00) % 28 === 0 ? "가" : "이";
}

/** 「아빠가 다시 요청했어요: 이미 해 봤어요」 (이유 선택지만, 자유 글은 보이지 않는다). */
export function reaskByLine(by: string, choice: string): string {
  const name = by.trim() === "" ? "가족" : by.trim();
  return `${name}${subjectParticle(name)} 다시 요청했어요: ${choice}`;
}

/** 「다시 답변을 2번 더 받을 수 있어요.」 */
export function reaskLeftLine(left: number): string {
  return `다시 답변을 ${String(left)}번 더 받을 수 있어요.`;
}

/** 이전 답변 줄: 「1번째 답 · 1월 15일」 (한국 시간 날짜). */
export function oldAnswerLine(version: number, iso: string): string {
  const [, m = "0", d = "0"] = seoulDateOf(iso).split("-");
  return `${String(version)}번째 답 · ${String(Number(m))}월 ${String(Number(d))}일`;
}

/** 「이어서 묻기 3/10」: 위급이 아닌 턴 수(API 값)와 한도. */
export function turnCountLine(used: number, max: number): string {
  return `이어서 묻기 ${String(used)}/${String(max)}`;
}

/** 「카드가 새로 정리됐어요 (할 일의 크기 5 → 7)」. 같으면 「할 일의 크기 5 그대로」, 단계가 없는 카드면 숫자 없이. */
export function cardChangeLine(change: { from: number | null; to: number | null }): string {
  const head = "카드가 새로 정리됐어요";
  const { from, to } = change;
  if (from === null || to === null) return head;
  if (from === to) return `${head} (할 일의 크기 ${String(to)} 그대로)`;
  return `${head} (할 일의 크기 ${String(from)} → ${String(to)})`;
}

/** 「2번째 답」(답 카드 이름). */
export const answerName = (no: number): string => `${String(no)}번째 답`;

/** 「2번째 답 · 1월 15일 (수) 오후 2:10」(한국 시간). */
export const answerHeadLine = (no: number, iso: string): string =>
  Number.isNaN(Date.parse(iso)) ? answerName(no) : `${answerName(no)} · ${whenKo(iso)}`;

/** 새 답 맨 위 한 줄: 「바뀐 점: 할 일의 크기 5 → 7 · 해 볼 것 새 줄 1개」. 비교할 수 없으면 「바뀐 점: 새로 정리된 답이에요」. */
export function changeLine(prev: ThreadCard | null, cur: ThreadCard): string {
  const cmp = prev ? compareCards(prev, cur) : null;
  if (!cmp) return "바뀐 점: 새로 정리된 답이에요";
  const parts = [
    cmp.from === cmp.to
      ? `할 일의 크기 ${String(cmp.to)} 그대로`
      : `할 일의 크기 ${String(cmp.from)} → ${String(cmp.to)}`,
  ];
  const fresh = cmp.after.filter((a) => a.isNew).length;
  if (fresh > 0) parts.push(`해 볼 것 새 줄 ${String(fresh)}개`);
  return `바뀐 점: ${parts.join(" · ")}`;
}
