// 저장이 끝나기 전에 새로 고치면 다시 연 화면이 옛 값을 읽는다. 이 페이지를 열기 직전에 누른 것이 있으면
// (features/milestones/api.ts 의 yj.pressed-at, 실제 누른 시각) 잠깐 몇 초마다 다시 읽는다. 누르기 전에 한 번만 본다.
const WINDOW_MS = 20_000;

function pressedBefore(): number {
  try {
    return Number(localStorage.getItem("yj.pressed-at")) || 0;
  } catch {
    return 0;
  }
}

const until =
  Math.abs(Date.now() - pressedBefore()) < WINDOW_MS ? performance.now() + WINDOW_MS : 0;

/** react-query 의 `refetchInterval` */
export const reloadPoll = () => (performance.now() < until ? 3_000 : false);
