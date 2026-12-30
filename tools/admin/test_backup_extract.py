"""backup-extract.py 테스트: 합성 자료만 쓴다."""

import importlib.util
import sqlite3
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "backup_extract", Path(__file__).with_name("backup-extract.py")
)
assert _spec and _spec.loader
backup_extract = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(backup_extract)

SCHEMA = """
CREATE TABLE family_log (id TEXT PRIMARY KEY, note TEXT);
CREATE TABLE family_log_history (id TEXT PRIMARY KEY, log_id TEXT);
CREATE TABLE app_setting (key TEXT PRIMARY KEY, value TEXT);
INSERT INTO family_log VALUES ('l1', 'it''s synthetic');
INSERT INTO app_setting VALUES ('child_sex', 'x');
INSERT INTO app_setting VALUES ('session_epoch', '7');
INSERT INTO app_setting VALUES ('last_global_lock_at', '2030-01-01T00:00:00.000Z');
INSERT INTO app_setting VALUES ('ask_worker_seen_at', '2030-01-01T00:00:00.000Z');
INSERT INTO app_setting VALUES ('ask_worker_locked_until', '2030-01-01T00:15:00.000Z');
CREATE TABLE ask_question (id INTEGER PRIMARY KEY, body TEXT);
CREATE TABLE ask_answer (question_id INTEGER PRIMARY KEY REFERENCES ask_question(id), answer_json TEXT);
CREATE TABLE ask_feedback (id INTEGER PRIMARY KEY, question_id INTEGER, note TEXT);
CREATE TABLE ask_vote (question_id INTEGER, by TEXT, helpful INTEGER, reason TEXT, updated_at TEXT, PRIMARY KEY (question_id, by));
CREATE TABLE ask_answer_history (question_id INTEGER, version INTEGER, answer_json TEXT, PRIMARY KEY (question_id, version));
CREATE TABLE ask_turn (id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL REFERENCES ask_question(id), seq INTEGER, body TEXT);
CREATE TABLE app_feedback (id INTEGER PRIMARY KEY, by TEXT, body TEXT);
CREATE TABLE app_feedback_context (feedback_id INTEGER PRIMARY KEY REFERENCES app_feedback(id), anchor_id TEXT);
CREATE TABLE ask_research (id INTEGER PRIMARY KEY, source TEXT, status TEXT);
CREATE TABLE evidence_found (id INTEGER PRIMARY KEY, research_id INTEGER, url TEXT);
CREATE TABLE ask_need (question_id INTEGER, domain TEXT, gap_kind TEXT, status TEXT, PRIMARY KEY (question_id, domain, gap_kind));
CREATE TABLE research_audit (id INTEGER PRIMARY KEY, action TEXT, target_id INTEGER);
CREATE TABLE ask_find (id INTEGER PRIMARY KEY, question_id INTEGER, status TEXT);
CREATE TABLE ask_find_link (find_id INTEGER, seq INTEGER, url TEXT, PRIMARY KEY (find_id, seq));
CREATE TABLE ask_opinion_version (question_id INTEGER, kind TEXT, by TEXT, note_id INTEGER, version INTEGER);
CREATE TABLE ask_revise (id INTEGER PRIMARY KEY, find_id INTEGER, change TEXT, sources TEXT);
CREATE TABLE evidence_hold (evidence_id INTEGER PRIMARY KEY, code TEXT);
CREATE TABLE worker_auth_fail (at TEXT);
CREATE TABLE sync_run (id INTEGER PRIMARY KEY, started_at TEXT, status TEXT);
CREATE TABLE milestone_check (evidence_id TEXT PRIMARY KEY, answer TEXT);
CREATE TABLE note_reaction (date TEXT, recorder TEXT, note TEXT, PRIMARY KEY (date, recorder));
INSERT INTO milestone_check VALUES ('SYN-1', 'seen');
INSERT INTO note_reaction VALUES ('2030-01-01', 'a', NULL);
INSERT INTO ask_question VALUES (1, 'synthetic q');
INSERT INTO ask_answer VALUES (1, '{}');
INSERT INTO ask_feedback VALUES (1, 1, 'ok');
INSERT INTO ask_vote VALUES (1, 'a', 0, 'synthetic reason', '2030-01-01T00:00:00.000Z');
INSERT INTO ask_answer_history VALUES (1, 1, '{}');
INSERT INTO ask_turn VALUES (1, 1, 1, 'synthetic follow-up');
INSERT INTO app_feedback VALUES (1, 'a', 'synthetic feedback');
INSERT INTO app_feedback_context VALUES (1, 'home');
INSERT INTO ask_research VALUES (1, 'family', 'done');
INSERT INTO evidence_found VALUES (1, 1, 'https://example.test/a');
INSERT INTO ask_need VALUES (1, 'feeding', '이 나이에 흔한가', 'secured');
INSERT INTO research_audit VALUES (1, 'confirm', 1);
INSERT INTO ask_find VALUES (1, 1, 'found');
INSERT INTO ask_find_link VALUES (1, 1, 'https://example.test/a');
INSERT INTO ask_opinion_version VALUES (1, 'vote', 'a', 0, 1);
INSERT INTO ask_revise VALUES (1, 1, 'action', '[]');
INSERT INTO evidence_hold VALUES (1, 'conflict');
INSERT INTO worker_auth_fail VALUES ('2030-01-01T00:00:00.000Z');
INSERT INTO sync_run VALUES (1, '2030-01-01T11:00:00.000Z', 'failed');
"""


def run(tmp_path, capsys, schema=SCHEMA):
    src = tmp_path / "b.sql"
    out = tmp_path / "o.sql"
    src.write_text(schema, encoding="utf-8")
    code = backup_extract.main(str(src), str(out))
    return code, out.read_text(encoding="utf-8"), capsys.readouterr().out


def test_skips_session_epoch_and_last_lock(tmp_path, capsys):
    code, sql, printed = run(tmp_path, capsys)
    assert code == 0
    assert "session_epoch" not in sql
    assert "last_global_lock_at" not in sql
    assert "ask_worker_seen_at" not in sql
    assert "ask_worker_locked_until" not in sql
    assert "child_sex" in sql
    assert "session_epoch" in printed and "last_global_lock_at" in printed
    assert "ask_worker_seen_at" in printed and "ask_worker_locked_until" in printed


def test_includes_ask_tables_but_not_worker_auth_fail(tmp_path, capsys):
    _, sql, printed = run(tmp_path, capsys)
    for t in (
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
    ):
        assert f"INSERT OR REPLACE INTO {t} " in sql
    assert sql.index("INTO ask_question") < sql.index("INTO ask_answer")
    # 외래키: 표·이력은 질문 뒤
    assert sql.index("INTO ask_question") < sql.index("INTO ask_vote")
    assert sql.index("INTO ask_question") < sql.index("INTO ask_answer_history")
    assert sql.index("INTO ask_question") < sql.index("INTO ask_turn")
    # 외래키: 짚은 곳 행은 의견 행 뒤
    assert sql.index("INTO app_feedback ") < sql.index("INTO app_feedback_context ")
    assert "worker_auth_fail" not in sql and "worker_auth_fail" not in printed
    # 자동 업데이트 기록은 복원 대상이 아니다(T-S1)
    assert "sync_run" not in sql and "sync_run" not in printed


def test_output_is_valid_and_quotes_survive(tmp_path, capsys):
    _, sql, _ = run(tmp_path, capsys)
    con = sqlite3.connect(":memory:")
    con.executescript("\n".join(ln for ln in SCHEMA.splitlines() if ln.startswith("CREATE")))
    con.executescript(sql)
    assert con.execute("SELECT note FROM family_log").fetchone() == ("it's synthetic",)
    assert con.execute("SELECT COUNT(*) FROM app_setting").fetchone() == (1,)


def test_no_skip_message_when_nothing_skipped(tmp_path, capsys):
    schema = SCHEMA.split("INSERT INTO app_setting")[0] + "INSERT INTO app_setting VALUES ('a','b');"
    code, sql, printed = run(tmp_path, capsys, schema)
    assert code == 0
    assert "제외" not in printed
    assert "'a'" in sql


def test_oversized_row_fails(tmp_path, capsys):
    big = "x" * (backup_extract.MAX_STMT + 10)
    schema = SCHEMA + f"INSERT INTO family_log VALUES ('big', '{big}');"
    src = tmp_path / "b.sql"
    src.write_text(schema, encoding="utf-8")
    assert backup_extract.main(str(src), str(tmp_path / "o.sql")) == 2
