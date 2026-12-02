// 기록자 목록. 화면(src/lib/logs/ids.ts 가 다시 내보낸다)과 서버가 같은 값을 쓴다.
export const RECORDERS = ["엄마", "아빠", "할머니", "할아버지", "이모"] as const;
export type Recorder = (typeof RECORDERS)[number];
