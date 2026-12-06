// 앱 의견의 테마 목록(shared)이 화면 테마 목록과 같은지 묶는다 (ADR-0013: ADR-0007 「테마 id 를 아는 곳」의 좁은 예외).
import { FEEDBACK_THEMES } from "../../shared/feedback-enums";
import { THEMES } from "./theme";

describe("FEEDBACK_THEMES", () => {
  it("src/lib/theme.ts 의 THEMES id 와 같다(순서까지)", () => {
    expect([...FEEDBACK_THEMES]).toEqual(THEMES.map((t) => t.id));
  });

  it("표의 theme 칸 길이 한도(16자) 안이다", () => {
    for (const t of FEEDBACK_THEMES) expect(t.length).toBeLessThanOrEqual(16);
  });
});
