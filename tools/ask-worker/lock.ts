// 단일 인스턴스 잠금 파일(pid). 살아 있는 pid 가 있고 생존 신호(파일 mtime)가 최근이면 시작하지 않는다.
import { mkdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** 잠금을 쥔 동안 잠금 파일 mtime 을 갱신하는 간격. */
export const LOCK_BEAT_MS = 30_000;
/** mtime 이 이보다 오래된 잠금은 pid 가 살아 있어도 낡은 것으로 본다(pid 재사용 대비). 갱신 간격의 4배. */
export const LOCK_STALE_MS = 120_000;

/** 이미 다른 워커가 잠금을 쥐고 있어 시작하지 않고 끝낼 때의 종료 코드. 런처는 이 코드면 끝내지 않고 60초 뒤 다시 시도한다(대기 감시자). */
export const EXIT_ALREADY_RUNNING = 3;

export interface Lock {
  release(): void;
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 잠금 파일에 내 pid 가 들어 있을 때만 지운다. */
export function releaseIfOwn(path: string, pid: number = process.pid): void {
  try {
    if (readFileSync(path, "utf8").trim() === String(pid)) unlinkSync(path);
  } catch {
    // 이미 없음
  }
}

/** 잠금을 지금 쥐고 있는 pid: pid 가 살아 있고 mtime 이 LOCK_STALE_MS 안일 때만. 없거나 낡았으면 null. */
export function lockOwner(
  path: string,
  alive: (p: number) => boolean = pidAlive,
  nowMs: number = Date.now(),
): number | null {
  try {
    const pid = Number(readFileSync(path, "utf8").trim());
    if (!Number.isInteger(pid) || !alive(pid)) return null;
    return nowMs - statSync(path).mtimeMs <= LOCK_STALE_MS ? pid : null;
  } catch {
    return null;
  }
}

export function acquireLock(
  path: string,
  pid: number = process.pid,
  alive: (p: number) => boolean = pidAlive,
  nowMs: () => number = Date.now,
  beatMs: number = LOCK_BEAT_MS,
): Lock | null {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, String(pid), { flag: "wx" });
      // 생존 신호: 처리 중에도 돌도록 타이머로 mtime 을 갱신한다(프로세스 종료를 막지 않게 unref)
      const beat = setInterval(() => {
        try {
          if (readFileSync(path, "utf8").trim() === String(pid)) {
            const t = new Date();
            utimesSync(path, t, t);
          }
        } catch {
          // 잠금이 사라졌거나 쓸 수 없음: 다음 주기에 다시
        }
      }, beatMs);
      beat.unref();
      return {
        release() {
          clearInterval(beat);
          releaseIfOwn(path, pid);
        },
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const other = Number(readFileSync(path, "utf8").trim());
      if (Number.isInteger(other) && other !== pid && lockOwner(path, alive, nowMs()) !== null) {
        return null;
      }
      try {
        unlinkSync(path); // 죽은 프로세스, 또는 pid 만 살아 있는 낡은 잠금
      } catch {
        // 경쟁: 다시 시도
      }
    }
  }
  return null;
}
