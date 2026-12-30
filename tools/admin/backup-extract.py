"""D1 백업(.sql)에서 '앱에만 있는' 표의 INSERT 만 뽑는다 (관리자 PC 전용, docs/09 R-04·O-06).

배경(2026-10-05 복구 연습): `wrangler d1 export` 는 report_doc 본문을 한 문장으로 써서
`wrangler d1 execute --file` 로 되넣으면 SQLITE_TOOBIG(문장 100KB 초과)으로 실패한다.
그러나 알림장·관측·문서·검진 표는 DATA_DIR 에서 `ingest upload` 로 언제든 다시 만들 수 있다.
되살려야 하는 것은 앱에서만 생기는 표(가족 기록·이력·설정)뿐이고, 그 행은 작다.

사용:
  python tools/admin/backup-extract.py <백업.sql> <출력.sql>
  -> 출력 파일을 `npx wrangler d1 execute DB --local|--remote --file <출력.sql>` 로 적용.
출력은 S1(가족 기록)을 담으므로 저장소 밖(DATA_DIR/backups 등)에 둔다. 내용은 화면에 출력하지 않는다.
"""

import sqlite3
import sys

# 앱에서만 생기는 표. ask_* 는 물어보기(질문·답·메모·표·이전 답 이력·대화 턴, 외래키 순서대로). worker_auth_fail(워커 토큰 실패 기록)은
# 일시적 보안 상태라 일부러 넣지 않는다(복구하면 지난 잠금 근거를 되살린다).
# app_feedback(앱 의견, T-FB1)은 가족이 쓴 글이라 앱에만 있다(외래키 없음).
# app_feedback_context(짚은 곳·화면 상태, T-FB2)는 app_feedback 을 가리키는 외래키라 바로 뒤에 둔다.
# ask_research·evidence_found·ask_need·research_audit(앱 안 자료 찾기, T-G2)는 앱에서만 생기고 외래키가 없어 순서 제약이 없다.
# ask_find·ask_find_link·ask_opinion_version(동시에 찾기, T-K4)도 앱에만 있고 외래키가 없다.
# ask_revise·evidence_hold(찾은 자료로 답 고치기, T-K5)도 앱에만 있고 외래키가 없다.
# milestone_check·note_reaction(이정표 답·알림장 반응, T-U1)도 앱에만 있고 외래키가 없다.
# sync_run(알림장 자동 업데이트 실행 기록, T-S1)도 넣지 않는다: 다시 만들 수 있는 로그이고, 복원하면 지난 실행이 오늘 상태를 오도한다.
APP_TABLES = (
    "family_log",
    "family_log_history",
    "ask_question",
    "ask_answer",
    "ask_feedback",
    "ask_vote",
    "ask_answer_history",
    "ask_turn",
    "app_feedback",
    "app_feedback_context",
    "ask_research",
    "evidence_found",
    "ask_need",
    "research_audit",
    "ask_find",
    "ask_find_link",
    "ask_opinion_version",
    "ask_revise",
    "evidence_hold",
    "milestone_check",
    "note_reaction",
    "app_setting",
)
MAX_STMT = 90_000  # D1 문장 한도(100KB)보다 작게
# 복구하면 안 되는 app_setting 키: 옛 session_epoch 를 되살리면 폐기된 세션이 다시 유효해지고,
# last_global_lock_at 은 지난 잠금 기록이라 현재 상태를 오도한다. ask_worker_seen_at(워커 생존 표시)과
# ask_worker_locked_until(워커 토큰 잠금)도 일시 상태이므로 되살리지 않는다.
SKIP_SETTING_KEYS = (
    "session_epoch",
    "last_global_lock_at",
    "ask_worker_seen_at",
    "ask_worker_locked_until",
)


def quote(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def main(src: str, out: str) -> int:
    con = sqlite3.connect(":memory:")
    with open(src, encoding="utf-8") as f:
        con.executescript(f.read())
    lines = []
    counts = {}
    skipped = []
    for t in APP_TABLES:
        cols = [r[1] for r in con.execute(f"PRAGMA table_info({t})")]
        if not cols:
            counts[t] = "없음"
            continue
        rows = con.execute(f"SELECT {', '.join(cols)} FROM {t}").fetchall()
        if t == "app_setting":
            key_i = cols.index("key")
            kept = [r for r in rows if r[key_i] not in SKIP_SETTING_KEYS]
            skipped = [r[key_i] for r in rows if r[key_i] in SKIP_SETTING_KEYS]
            rows = kept
        counts[t] = len(rows)
        for r in rows:
            stmt = (
                f"INSERT OR REPLACE INTO {t} ({', '.join(cols)}) VALUES ({', '.join(quote(v) for v in r)});"
            )
            if len(stmt.encode("utf-8")) > MAX_STMT:
                print(f"오류: {t} 한 행이 문장 한도를 넘는다(내용은 출력하지 않음)", file=sys.stderr)
                return 2
            lines.append(stmt)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + ("\n" if lines else ""))
    print("추출 건수:", counts)
    if skipped:
        print("복구에서 제외한 설정 키:", ", ".join(sorted(skipped)))
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(1)
    sys.exit(main(sys.argv[1], sys.argv[2]))
