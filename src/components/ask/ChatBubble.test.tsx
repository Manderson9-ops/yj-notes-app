import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AskTurn } from "../../lib/ask/api";
import { TurnBubble } from "./ChatBubble";

const REFS = [
  "checkup:SYN-01",
  "note:2020-01-02",
  "guide:SYN-05",
  "예시기관 · 예시 안내문",
  "CDC-24M-XX-01",
  "INT-SLEEP-01",
  "Doe2020-C1",
  "FAMILY-Q7",
];

const turn = (reply: string, evidence: { ref: string; point: string }[] = []): AskTurn => ({
  id: 1,
  seq: 1,
  kind: "followup",
  askedBy: "엄마",
  body: "합성 질문이에요",
  reaskReason: null,
  redFlag: false,
  status: "done",
  reviewScore: 9.6,
  cardStatus: "none",
  cardNote: null,
  cardVersion: null,
  createdAt: "2020-01-15T05:00:00.000Z",
  repliedAt: "2020-01-15T05:01:00.000Z",
  reply: {
    reply,
    fromRecords: [
      {
        date: "2020-01-14",
        what: "합성 기록이에요",
        link: "합성 이음 줄이에요",
        source: "알림장",
      },
    ],
    evidence,
    cardUpdate: { needed: false, reason: "" },
  },
});

const replyParas = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('[data-role="reply"] > p.ask-bubble-text'));

describe("TurnBubble 후속 답(T-CX2)", () => {
  it("A1: 빈 줄로 나눈 3문단은 p 3개, 첫 문단만 굵다", () => {
    const { container } = render(
      <TurnBubble turn={turn("결론이에요\n\n첫째, 이유예요\n\n둘째, 이유예요")} change={null} />,
    );
    const ps = replyParas(container);
    expect(ps).toHaveLength(3);
    expect(ps[0]?.querySelector("strong")?.textContent).toBe("결론이에요");
    expect(ps[1]?.querySelector("strong")).toBeNull();
    expect(ps[2]?.querySelector("strong")).toBeNull();
  });

  it("A1: 빈 줄 없는 옛 답은 p 1개", () => {
    const { container } = render(<TurnBubble turn={turn("한 덩어리 옛 답이에요")} change={null} />);
    expect(replyParas(container)).toHaveLength(1);
    expect(screen.getByText("한 덩어리 옛 답이에요")).toBeInTheDocument();
  });

  it("A2: 근거는 종류만 보이고 ref 원문은 0번", () => {
    const evidence = REFS.map((ref, i) => ({ ref, point: `합성 근거 ${String(i)}` }));
    const { container } = render(<TurnBubble turn={turn("결론이에요", evidence)} change={null} />);
    const text = container.textContent;
    for (const ref of REFS) expect(text).not.toContain(ref);
    expect(text).toContain("검진 기록");
    expect(text).toContain("알림장 기록");
    expect(text).toContain("가이드");
    expect(text).toContain("예시기관");
    expect(text).toContain("발달 관찰 기록");
    expect(text).toContain("연구 근거");
    expect(text).not.toContain("관리자가 확인하지 않은 자료");
  });

  it("저장된 앞머리는 지금 말로 바꿔 보인다(겹친 것은 맨 앞 것 하나)", () => {
    const evidence = [
      { ref: "guide:SYN-05", point: "확인 전 자료: 확인된 자료: 합성 겹침" },
      { ref: "guide:SYN-06", point: "확인된 자료: 합성 확인" },
    ];
    const { container } = render(<TurnBubble turn={turn("결론이에요", evidence)} change={null} />);
    expect(container).toHaveTextContent("답할 때 관리자가 확인하지 않은 자료: 합성 겹침");
    expect(container).toHaveTextContent("답할 때 관리자가 읽고 확인한 자료: 합성 확인");
    expect(container.textContent).not.toMatch(/확인 전 자료|확인된 자료/);
    expect(screen.getAllByTestId("ask-unread-note")).toHaveLength(1);
  });

  it("A3: 기록에 link 가 보인다", () => {
    render(<TurnBubble turn={turn("결론이에요")} change={null} />);
    expect(screen.getByText("합성 이음 줄이에요")).toHaveClass("ask-link");
  });
});
