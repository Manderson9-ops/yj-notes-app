// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { formatShortKo, seoulDateOf, timeKo } from "../dateFormat";
import type { AskStatusValue } from "./api";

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
  if (s < 60) return `${String(s)}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${String(m)}분`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 === 0 ? `${String(h)}시간` : `${String(h)}시간 ${String(m % 60)}분`;
  const d = Math.floor(h / 24);
  return h % 24 === 0 ? `${String(d)}일` : `${String(d)}일 ${String(h % 24)}시간`;
}

/** ISO 시각이 nowMs 보다 얼마나 전인지(밀리초). 읽을 수 없는 시각이면 null. */
export function elapsedMs(iso: string | null, nowMs: number): number | null {
  if (iso === null) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : nowMs - t;
}

/** 「기다린 시간 12분」 */
export const waitedLine = (ms: number): string => `기다린 시간 ${durationKo(ms)}`;
/** 「작성 시작 3분 전」 */
export const startedLine = (ms: number): string => `작성 시작 ${durationKo(ms)} 전`;
/** 「보통 약 3분 걸려요」(API 중앙값을 분으로 반올림, 1분 아래는 1분) */
export const usualLine = (medianMs: number): string =>
  `보통 약 ${String(Math.max(1, Math.round(medianMs / 60_000)))}분 걸려요`;
/** 「마지막 진행 신호 20초 전」 */
export const progressLine = (ms: number): string => `마지막 진행 신호 ${durationKo(ms)} 전`;
/** 「마지막 신호: 12월 10일 (목) 오후 11:45 (12시간 전)」, 신호가 없으면 「아직 신호가 없어요」 */
export function lastSeenLine(seenAt: string | null, nowMs: number): string {
  const ms = elapsedMs(seenAt, nowMs);
  if (seenAt === null || ms === null) return "아직 신호가 없어요";
  return `마지막 신호: ${whenKo(seenAt)} (${durationKo(ms)} 전)`;
}
/** 「5초 전 확인 · 5초마다 새로 봐요」 */
export const checkedLine = (ms: number, everySec: number): string =>
  `${durationKo(ms)} 전 확인 · ${String(everySec)}초마다 새로 봐요`;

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

/** 「카드가 새로 정리됐어요 (단계 5 → 7)」. 단계가 같으면 「단계 5 그대로」, 단계가 없는 카드면 숫자 없이. */
export function cardChangeLine(change: { from: number | null; to: number | null }): string {
  const head = "카드가 새로 정리됐어요";
  const { from, to } = change;
  if (from === null || to === null) return head;
  if (from === to) return `${head} (단계 ${String(to)} 그대로)`;
  return `${head} (단계 ${String(from)} → ${String(to)})`;
}
