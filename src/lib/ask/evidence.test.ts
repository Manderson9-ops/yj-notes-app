import { describe, expect, it } from "vitest";
import { evidenceLabel, replyParagraphs, pointText } from "./evidence";

describe("evidenceLabel(T-CX2)", () => {
  const cases: [string, string][] = [
    ["checkup:SYN-01", "검진 기록"],
    ["note:2020-01-02", "알림장 기록"],
    ["guide:SYN-05", "가이드"],
    ["예시기관 · 예시 안내문", "예시기관"],
    ["CDC-24M-XX-01", "발달 관찰 기록"],
    ["WHO-30M-ABC-12", "발달 관찰 기록"],
    ["INT-SLEEP-01", "연구 근거"],
    ["NORM-MEDIA-02", "연구 근거"],
    ["Doe2020-C1", "연구 근거"],
    ["Doe2020a-C12", "연구 근거"],
    [" · 제목만", "근거"],
    ["· 제목만", "근거"],
    ["·제목만", "근거"],
    ["기관 ·", "근거"],
    ["FAMILY-Q7", "근거"],
    ["EMERG-KDCA-2025", "근거"],
  ];
  it.each(cases)("%s → %s", (ref, label) => {
    expect(evidenceLabel(ref)).toBe(label);
  });
  it("접두가 기관 이름 판별보다 먼저다(제목에 ' · ' 가 있어도)", () => {
    expect(evidenceLabel("guide:SYN · x")).toBe("가이드");
  });
  it("기관 이름만 나오고 상태 꼬리표는 붙지 않는다", () => {
    expect(evidenceLabel("예시기관 · 예시 안내문")).not.toContain(
      "관리자가 아직 확인하지 않은 자료",
    );
  });
});

describe("replyParagraphs", () => {
  it("빈 줄로 나눈다", () => {
    expect(replyParagraphs("가\n\n나\n\n다")).toEqual(["가", "나", "다"]);
  });
  it("CRLF 줄바꿈도 빈 줄로 나눈다", () => {
    expect(replyParagraphs("가\r\n\r\n나\r\n \r\n다")).toEqual(["가", "나", "다"]);
  });
  it("공백만 있는 줄도 빈 줄, 앞뒤 공백 제거", () => {
    expect(replyParagraphs(" 가 \n  \n나 ")).toEqual(["가", "나"]);
  });
  it("빈 줄이 없으면 한 문단(줄바꿈 하나는 유지)", () => {
    expect(replyParagraphs("가\n나")).toEqual(["가\n나"]);
  });
});

describe("pointText", () => {
  it.each([
    ["확인 전 자료: 가", false, "답할 때 관리자가 확인하지 않은 자료: 가"],
    ["확인 전 자료 ： 가", false, "답할 때 관리자가 확인하지 않은 자료: 가"],
    ["확인된 자료: 가", false, "관리자가 읽고 확인한 자료: 가"],
    ["확인 전 자료: 확인 전 자료:가", false, "답할 때 관리자가 확인하지 않은 자료: 가"],
    ["확인 전 자료: 확인된 자료: 가", true, "가"],
    ["앞머리 없는 확인 전 자료: 가", false, "앞머리 없는 확인 전 자료: 가"],
  ])("%s (tagged=%s)", (point, tagged, out) => {
    expect(pointText(point, tagged)).toBe(out);
  });
});
