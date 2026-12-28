// 새로 고친 직후의 다시 읽기(B7): 이 페이지를 열기 직전에 누른 것이 있을 때만 잠깐 돈다.
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async (pressedAgo: number | null) => {
  vi.resetModules();
  localStorage.clear();
  if (pressedAgo !== null) localStorage.setItem("yj.pressed-at", String(Date.now() - pressedAgo));
  return (await import("./reloadPoll")).reloadPoll;
};

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("reloadPoll", () => {
  it("누른 적이 없거나 오래됐으면 돌지 않는다", async () => {
    expect((await load(null))()).toBe(false);
    expect((await load(60_000))()).toBe(false);
  });

  it("직전에 눌렀으면 20초 동안만 돈다", async () => {
    const poll = await load(1_000);
    expect(poll()).toBe(3_000);
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now + 20_001);
    expect(poll()).toBe(false);
  });

  it("순서용 값이 앞선 때에 머물러 있어도 실제 누른 시각으로 돈다", async () => {
    vi.resetModules();
    localStorage.setItem("yj.pressed", String(Date.now() + 86_400_000));
    localStorage.setItem("yj.pressed-at", String(Date.now()));
    expect((await import("./reloadPoll")).reloadPoll()).toBe(3_000);
  });

  it("연 뒤에 누른 것 때문에는 돌지 않는다", async () => {
    const poll = await load(null);
    localStorage.setItem("yj.pressed-at", String(Date.now()));
    expect(poll()).toBe(false);
  });
});
