// 회귀(T-WS1): 시험이 진짜 집의 .yj-ask 에 fatal 줄을 쓴 적이 있다(진입 파일을 실제 홈으로 실행). 시험 중 집은 늘 임시 폴더다.
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { askHome } from "./ask-worker/config.ts";

describe("시험은 진짜 집을 쓰지 않는다", () => {
  it("USERPROFILE·HOME·askHome() 이 모두 임시 폴더 안", () => {
    const tmp = tmpdir();
    expect(process.env.USERPROFILE?.startsWith(tmp)).toBe(true);
    expect(process.env.HOME?.startsWith(tmp)).toBe(true);
    expect(homedir().startsWith(tmp)).toBe(true);
    expect(askHome().startsWith(join(tmp, "yj-test-home-"))).toBe(true);
  });
});
