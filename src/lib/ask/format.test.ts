import { describe, expect, it } from "vitest";
import {
  checkedLine,
  durationKo,
  elapsedMs,
  lastSeenLine,
  oldAnswerLine,
  progressLine,
  reaskByLine,
  reaskLeftLine,
  startedLine,
  subjectParticle,
  usualLine,
  waitedLine,
} from "./format";

describe("지난 시간 문구(T-WS1)", () => {
  const S = 1000;
  const M = 60 * S;
  const H = 60 * M;
  it("durationKo: 초·분·시간·일, 내림, 음수는 0초", () => {
    expect(durationKo(0)).toBe("0초");
    expect(durationKo(59_999)).toBe("59초");
    expect(durationKo(60 * S)).toBe("1분");
    expect(durationKo(59 * M + 59 * S)).toBe("59분");
    expect(durationKo(H)).toBe("1시간");
    expect(durationKo(12 * H + 5 * M)).toBe("12시간 5분");
    expect(durationKo(24 * H)).toBe("1일");
    expect(durationKo(49 * H + 30 * M)).toBe("2일 1시간");
    expect(durationKo(-5 * S)).toBe("0초");
  });
  it("elapsedMs: 읽을 수 없거나 없으면 null", () => {
    expect(elapsedMs(null, 1)).toBeNull();
    expect(elapsedMs("x", 1)).toBeNull();
    expect(elapsedMs("2020-01-01T00:00:10.000Z", Date.parse("2020-01-01T00:01:00.000Z"))).toBe(
      50 * S,
    );
  });
  it("줄 문구는 API 시각에서 계산한다", () => {
    expect(waitedLine(12 * M)).toBe("기다린 시간 12분");
    expect(startedLine(3 * M)).toBe("작성 시작 3분 전");
    expect(progressLine(20 * S)).toBe("마지막 진행 신호 20초 전");
    expect(usualLine(150_000)).toBe("보통 약 3분 걸려요");
    expect(usualLine(10_000)).toBe("보통 약 1분 걸려요");
    expect(checkedLine(5 * S, 5)).toBe("5초 전 확인 · 5초마다 새로 봐요");
  });
  it("lastSeenLine: 한국 시간 날짜·시각과 몇 시간 전, 없으면 신호 없음", () => {
    const seen = "2020-12-10T14:45:00.000Z"; // 한국 12월 10일 23:45
    expect(lastSeenLine(seen, Date.parse(seen) + 12 * H)).toBe(
      "마지막 신호: 12월 10일 (목) 오후 11:45 (12시간 전)",
    );
    expect(lastSeenLine(null, 0)).toBe("아직 신호가 없어요");
    expect(lastSeenLine("x", 0)).toBe("아직 신호가 없어요");
  });
});

describe("주격 조사 가/이", () => {
  it("받침 없으면 가, 있으면 이", () => {
    for (const n of ["엄마", "아빠", "할머니", "이모"]) expect(subjectParticle(n), n).toBe("가");
    for (const n of ["동생", "영진", "삼촌"]) expect(subjectParticle(n), n).toBe("이");
    expect(subjectParticle("A")).toBe("가");
    expect(subjectParticle("")).toBe("가");
  });
  it("다시 요청 줄", () => {
    expect(reaskByLine("아빠", "이미 해 봤어요")).toBe("아빠가 다시 요청했어요: 이미 해 봤어요");
    expect(reaskByLine("삼촌", "너무 일반적이에요")).toBe(
      "삼촌이 다시 요청했어요: 너무 일반적이에요",
    );
    expect(reaskByLine("", "x")).toBe("가족이 다시 요청했어요: x");
  });
  it("남은 횟수·이전 답 줄", () => {
    expect(reaskLeftLine(2)).toBe("다시 답변을 2번 더 받을 수 있어요.");
    expect(oldAnswerLine(1, "2020-01-15T03:00:00.000Z")).toBe("1번째 답 · 1월 15일");
    expect(oldAnswerLine(2, "2020-01-15T20:00:00.000Z")).toBe("2번째 답 · 1월 16일"); // 한국 시간
  });
});
