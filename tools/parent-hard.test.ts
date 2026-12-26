import { describe, expect, it } from "vitest";
import { parentHard } from "../shared/parent-hard.ts";

describe("parentHard(A10)", () => {
  it.each([
    "너무 힘들어요",
    "지쳐요",
    "눈물이 나요",
    "아이가 떼를 써서 힘들어요",
    "아이가 밥을 안 먹어서 너무 힘들어요",
    "아이가 말을 안 들어서 속상해요",
    "아이가 밤마다 깨서 지쳐요",
    "아이가 힘들어해서 저도 지쳐요",
    "아이가 너무 힘들게 해요",
    "너무 힘들어 하루도 못 쉬어요",
    "육아가 힘듭니다",
    "너무 힘드네요",
    "힘든 하루였어요",
    "지친다",
  ])("부모의 힘듦: %s", (body) => {
    expect(parentHard(body)).toBe(true);
  });

  it.each([
    "아이가 힘들어해요",
    "등원 준비를 힘들어해요",
    "아이가 새 반에 적응을 못 해서 요즘 많이 힘들어해요",
    "아이가 힘들어 보여요",
    "밥을 안 먹어요",
    "아이가 친구 때문에 속상했대요",
    "남편이 힘들대요",
    "아이가 계단 오르기를 힘들다고 해요",
  ])("아이의 말이거나 힘들다는 말이 없음: %s", (body) => {
    expect(parentHard(body)).toBe(false);
  });
});
