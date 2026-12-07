import { useEffect } from "react";
import { useOverview } from "../lib/notesApi";
import * as MC from "../lib/motionCopy";
import { ChangeNum, markSeen, useSeen } from "./motion";

/**
 * 홈 요약(/overview)이 주는 최근 알림장 수. 서버 `server/routes/overview.ts` 의 recentNotes 쿼리 LIMIT 과 같은 값이어야 한다
 * (응답에 전체 건수가 없어 자료로는 알 수 없다 — 서버 파일은 이 카드에서 고치지 않는다. 어긋나면 NotesBadge.test.tsx 가 알려 준다).
 * 이만큼 모두 새것이면 「더 있을 수 있다」는 뜻으로 + 를 붙인다.
 */
const OVERVIEW_NOTES = 3;

/**
 * 아래 탭 「알림장」의 새 알림장 수 배지(T-MO1, M36-10). 이 기기에서 연 가장 새 날짜(src/components/motion.tsx 의 markSeen)보다 새 날짜의 알림장을 센다.
 * 처음 쓰는 기기는 표시가 없으므로 첫 자료의 가장 새 날짜로 표시를 시작하고 배지는 없다. 새로 받는 자료는 홈이 이미 가져오는 /overview 를 재사용한다.
 * 초기 번들에 zod 를 끌고 오지 않게 AppShell 이 필요할 때 내려받는다.
 */
export default function NotesBadge() {
  const { data } = useOverview();
  const seen = useSeen();
  const latest = data?.recentNotes[0]?.date ?? null;
  useEffect(() => {
    if (seen === null && latest !== null) markSeen(latest);
  }, [seen, latest]);
  if (!data || seen === null) return null;
  const n = data.recentNotes.filter((r) => r.date > seen).length;
  if (n === 0) return null;
  const more = n >= OVERVIEW_NOTES;
  return (
    <>
      <span className="tab-badge" aria-hidden="true">
        <ChangeNum value={more ? `${String(n)}+` : String(n)} />
      </span>
      <span className="sr-only">
        {" "}
        {MC.newNote} {String(n)}
        {more ? MC.newNotesMore : MC.newNotesUnit}
      </span>
    </>
  );
}
