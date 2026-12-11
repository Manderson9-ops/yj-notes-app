import { useEffect, useState } from "react";

/** 상대 시각이 흐르도록 everyMs 마다 지금 시각(ms)을 다시 읽는다. 이 훅을 쓴 컴포넌트만 다시 그려진다. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(t);
    };
  }, [everyMs]);
  return now;
}
