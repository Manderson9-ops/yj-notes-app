"""합성 DATA_DIR + ingest export 픽스처 생성기 (테스트·드라이런 전용).

실제 자료를 담지 않는다: 아이 "테스트아이", 날짜는 2020년 합성 값뿐.
실제 DATA_DIR 와 같은 형식(알림장 md, guide md, 근거 sqlite, ingest INSERT sql + manifest)을 흉내 낸다.
사용: python fixture_builder.py <빈 출력 폴더>   → 출력 {"dataDir": ..., "ingestRoot": ...}
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path

RUN_ID = "20200301-000000-synth001"

QUERY_BEHAVIOR = """SYNONYM_MAP = {"밥": ["식사", "먹", "편식"], "안먹": ["편식", "거부"], "잠": ["수면", "낮잠"]}


def tokenize(query):
    toks = [t for t in (query or "").lower().split() if t]
    keys = set(toks)
    for t in toks:
        for k, syns in SYNONYM_MAP.items():
            if t in k or k in t:
                keys.update(syns)
    return list(keys)
"""

NOTES = {
    "2020-03-02": "오늘 점심에 밥을 반만 먹었어요. 반찬은 잘 먹었어요.",
    "2020-03-03": "낮잠을 1시간 잤어요. 친구와 블록 놀이를 했어요.",
    "2020-03-04": "점심 편식이 조금 있었지만 간식은 잘 먹었어요.",
    "2020-03-05": "산책을 다녀왔어요. 노래를 따라 불렀어요.",
}

GUIDE_FEEDING = """# 식사 가이드

## 1. 개요

식사 개요예요.

## 3. 가족 식사 계획

저녁은 가족이 함께 앉아 20분 안에 마쳐요. 간식은 식사 두 시간 전에 끝내요.

### 3-1. 저녁 식사 기록

가족은 2020-03-02부터 2주 동안 저녁 기록(records/식사기록)을 남겨요.

## 4. 다른 절

다른 내용이에요.
"""

GUIDE_SKILL = """# 퇴행 가이드

## 1. 하던 것을 잃을 때

하던 말이나 행동을 잃으면 며칠 안에 소아과와 상의해요.
"""

GUIDE = """# 합성 가이드

## 식사 시간 지켜보기

밥을 잘 안 먹을 때는 식사 시간을 정하고 간식을 줄여 보세요. 편식은 흔한 과정이에요.

## 낮잠 정하기

낮잠 시간이 일정하면 밤잠에 도움이 돼요.
"""

SCHEMA = """
CREATE TABLE ref_behavior_domains (domain_id TEXT PRIMARY KEY, domain_ko TEXT NOT NULL, description_ko TEXT NOT NULL);
CREATE TABLE behavior_norms (norm_id TEXT PRIMARY KEY, domain_id TEXT, age_min_months INTEGER, age_max_months INTEGER,
  typical_behavior_ko TEXT, warning_sign_ko TEXT, rationale_ko TEXT, source_id TEXT, evidence_quote_en TEXT, label TEXT);
CREATE TABLE evidence_sources (source_id TEXT PRIMARY KEY, title TEXT, doi TEXT, url TEXT,
  publisher_or_journal TEXT, origin TEXT);
INSERT INTO evidence_sources VALUES ('S1', '합성 안내문', NULL, 'https://example.org/demo', '예시 보건 기관', 'behavior_sources');
CREATE TABLE behavior_interventions (intervention_id TEXT PRIMARY KEY, domain_id TEXT, target_behavior TEXT, source_id TEXT,
  action_type TEXT, protocol_ko TEXT, rationale_ko TEXT, effect_size TEXT, grade TEXT, not_licensed_limits_ko TEXT,
  contraindications_ko TEXT, evidence_quote_en TEXT, label TEXT);
CREATE TABLE claims (claim_id TEXT PRIMARY KEY, paper_id TEXT, domain TEXT, claim_ko TEXT, effect_size TEXT, design TEXT,
  evidence_grade TEXT, observable_in_teacher_notes TEXT, not_licensed_ko TEXT, label TEXT);
CREATE VIEW v_behavior_guide AS SELECT i.intervention_id, d.domain_ko, i.target_behavior, i.action_type, i.protocol_ko,
  i.rationale_ko, i.grade, i.not_licensed_limits_ko AS limitations, i.contraindications_ko AS contraindications
  FROM behavior_interventions i JOIN ref_behavior_domains d ON i.domain_id = d.domain_id;
CREATE VIEW v_age_norms AS SELECT n.norm_id, d.domain_ko, n.age_min_months, n.age_max_months, n.typical_behavior_ko,
  n.warning_sign_ko FROM behavior_norms n JOIN ref_behavior_domains d ON n.domain_id = d.domain_id;
INSERT INTO ref_behavior_domains VALUES ('FEEDING', '식사', '합성');
INSERT INTO ref_behavior_domains VALUES ('SLEEP', '수면', '합성');
INSERT INTO ref_behavior_domains VALUES ('FLUENCY', '말 더듬', '합성');
INSERT INTO ref_behavior_domains VALUES ('FEAR', '무서움', '합성');
INSERT INTO behavior_interventions VALUES ('INT-FEED-01', 'FEEDING', '식사 거부', 'S1', 'DO',
  '정해진 자리에서 짧게 먹고 치워요', '합성 근거', 'n/a', 'MODERATE', '합성 한계 넷', '억지로 먹이지 않아요', 'q', 'CONFIRMED');
INSERT INTO behavior_interventions VALUES ('INT-FLUENCY-01', 'FLUENCY', '말이 막힘', 'S1', 'DO',
  '말을 끊지 않고 기다려 줘요', '합성 근거', 'n/a', 'WEAK', '합성 한계 다섯', '3개월 넘게 이어지면 언어재활사 상담', 'q', 'CONFIRMED');
INSERT INTO behavior_interventions VALUES ('INT-FEAR-01', 'FEAR', '무서워함', 'S1', 'DO',
  '안아 주고 천천히 다가가요', '합성 근거', 'n/a', 'WEAK', '합성 한계 여섯', '억지로 노출하지 않아요', 'q', 'CONFIRMED');
INSERT INTO behavior_norms VALUES ('NORM-FEED-01', 'FEEDING', 18, 36, '밥을 가려 먹는 모습이 흔해요', '체중이 줄면 상담', 'r', 'S1', 'q', 'CONFIRMED');
INSERT INTO behavior_norms VALUES ('NORM-FEED-02', 'FEEDING', 36, 60, '식사 거부가 줄어드는 시기예요', '식사 거부가 한 달 넘게 이어지면 상담', 'r', 'S1', 'q', 'CONFIRMED');
INSERT INTO behavior_interventions VALUES ('SYN-IV-02', 'FEEDING', '밥 안 먹음', 'S1', 'AVOID',
  '밥을 억지로 먹이지 않아요', '합성 근거', 'n/a', 'WEAK', '합성 한계 둘', '강요하면 거부가 늘 수 있어요', 'q', 'CONFIRMED');
INSERT INTO behavior_interventions VALUES ('SYN-IV-03', 'SLEEP', '밥 먹다 졸음', 'S1', 'DO',
  '식사 뒤 조용히 쉬어요', '합성 근거', 'n/a', 'WEAK', '합성 한계 셋', '없음', 'q', 'CONFIRMED');
INSERT INTO behavior_interventions VALUES ('SYN-IV-01', 'FEEDING', '밥 안 먹음', 'S1', 'DO',
  '식사 시간을 일정하게 하고 간식 간격을 늘려요', '합성 근거', 'n/a', 'MODERATE', '합성 한계', '강요 금지', 'q', 'CONFIRMED');
INSERT INTO behavior_norms VALUES ('SYN-NM-01', 'FEEDING', 24, 48, '편식이 흔하게 나타나요', '체중이 계속 줄면 상담', 'r', 'S1', 'q', 'CONFIRMED');
INSERT INTO claims VALUES ('SYN-CL-01', 'S1', 'FEEDING', '식사 시간 구조화는 편식 완화와 관련 있어요', 'n/a', 'RCT', 'B', 'Y',
  '개별 아이의 원인은 말할 수 없어요', 'CONFIRMED');
"""

NOTE_ITEMS = [
    (101, "2020-03-02", "교사", "to_home", "점심에 밥을 반만 먹었어요. 동생들과 함께 앉아서 먹었어요."),
    (102, "2020-03-03", "교사", "to_home", "낮잠을 1시간 잤어요. 친구와 블록 놀이를 했어요."),
    (103, "2020-03-04", "교사", "to_home", "점심 편식이 조금 있었지만 간식은 잘 먹었어요."),
    (104, "2020-03-04", "부모", "to_center", "어젯밤 새벽에 깨서 한참 울었어요. 집에서는 우유를 찾았어요."),
]
NOTE_COMMENTS = [
    (1011, 101, "parent", "2020-03-02 20:10", "집에서는 저녁에 밥을 한 그릇 먹었어요."),
    (1012, 101, "teacher", "2020-03-02 20:30", "내일도 밥을 천천히 먹여 볼게요."),
]

EXPORT_SQL = {
    "20_note_item.001.sql": "\n".join(
        f"INSERT INTO note_item (report_id, date, author_role, direction, weather, posted_at, body) "
        f"VALUES ({r}, '{d}', '{role}', '{dr}', NULL, '{d} 15:00', '{b}');"
        for r, d, role, dr, b in NOTE_ITEMS
    ),
    "30_note_comment.001.sql": "\n".join(
        f"INSERT INTO note_comment (id, report_id, who, posted_at, body) VALUES ({i}, {r}, '{w}', '{p}', '{b}');"
        for i, r, w, p, b in NOTE_COMMENTS
    ),
    "10_note_day.001.sql": "\n".join(
        f"INSERT INTO note_day (date, class_name, age_months, n_reports, n_images, n_comments, first_line) "
        f"VALUES ('{d}', '합성반', 30, 1, 0, 0, '{t[:20]}');"
        for d, t in NOTES.items()
    ),
    "70_checkup.001.sql": "INSERT INTO checkup (id, round_label, exam_date, age_months, overall, remarks, dev_result, source_image_key) "
    "VALUES (1, '합성 검진', '2020-02-20', 29, '양호', '합성 메모', '양호', NULL);",
    "80_measurement.001.sql": "INSERT INTO measurement (id, checkup_id, measured_on, measure, value, sheet_percentile, read_status, condition_note) "
    "VALUES (1, 1, '2020-02-20', 'height_cm', 90.5, 50, 'CONFIRMED', NULL);",
    "40_milestone.001.sql": "INSERT INTO milestone (evidence_id, domain_ko, age_month, milestone_ko, source_id) "
    "VALUES ('SYN-MS-01', '언어', 30, '두 낱말을 이어 말한다', 'CDC');",
    "50_observation.001.sql": "INSERT INTO observation (id, evidence_id, date, age_months, section, confidence, subject_near, snippet) "
    "VALUES (1, 'SYN-MS-01', '2020-03-05', 30, '본문', 'MED', 1, '노래를 따라 불렀어요');",
}


# 지식 보기(`v_knowledge`)가 있는 근거 DB(합성): 13칸은 실제 보기와 같고 값은 모두 지어낸 것이다.
KNOWLEDGE_DOMAINS = {
    "TANTRUM": "떼쓰기",
    "AGGRESSION": "공격 행동",
    "TOILETING": "배변",
    "PARENTING": "훈육",
    "EMOTION": "감정 이해",
}
DOMAIN_TOPICS = {
    "FEEDING": "feeding",
    "SLEEP": "sleep",
    "FLUENCY": "fluency",
    "FEAR": "fear",
    "TANTRUM": "tantrum",
    "AGGRESSION": "aggression",
    "TOILETING": "toileting",
    "PARENTING": "discipline",
    "EMOTION": "emotion",
}
KNOWLEDGE_INTERVENTIONS = [
    ("INT-TANTRUM-01", "TANTRUM", "떼를 부림", "떼를 부릴 때는 조용히 곁에 있어요"),
    ("INT-TANTRUM-02", "TANTRUM", "화가 남", "화가 난 마음을 말로 읽어 줘요"),
    (
        "INT-AGGR-01",
        "AGGRESSION",
        "친구를 때림",
        "친구를 때리면 손을 잡고 친구와 하던 놀이를 잠깐 멈춰요 동생을 다치게 하지 않게 말이 되어 나오게 도와요",
    ),
    ("INT-AGGR-02", "AGGRESSION", "물건 던지기", "장난감을 던지면 안 되는 것과 던져도 되는 것을 말해요"),
    ("SYN-IV-DISC", "PARENTING", "훈육", "친구 앞에서 혼내지 않고 따로 이야기해요"),
]
KNOWLEDGE_NORMS = [
    ("NORM-TANTRUM-18-36", "TANTRUM", 18, 36),
    ("NORM-TANTRUM-36-72", "TANTRUM", 36, 72),
    ("NORM-AGGRESSION-12-48", "AGGRESSION", 12, 48),
    ("NORM-AGGRESSION-17-42", "AGGRESSION", 17, 42),
    ("NORM-EMOTION-18-36", "EMOTION", 18, 36),
    ("NORM-EMOTION-36-72", "EMOTION", 36, 72),
    ("NORM-TOILETING-54-72", "TOILETING", 54, 72),
]
KNOWLEDGE_CLAIMS = [
    ("SYN-CL-PEER1", "peer", "또래와 노는 방식은 나이에 따라 달라져요"),
    ("SYN-CL-PEER2", "peer", "친구에게 다가가는 말은 어른이 보여 주면 배워요"),
    ("SYN-CL-AGGR", "aggression", "친구를 미는 행동은 말이 늘면서 줄어요"),
    ("SYN-CL-TALK", "language", "그림책을 함께 보면 말이 늘어요"),
    ("SYN-CL-HAND", "fine_motor", "가위질은 손에 힘이 생기며 늘어요"),
]
# (월령, 영역 기호, 주제, 번호들)
KNOWLEDGE_MILESTONES = [
    (9, "LC", "language", ("01",)),
    (36, "LC", "language", ("01",)),
    (36, "SE", "separation", ("01",)),
    (36, "SE", "peer", ("02",)),
    (48, "LC", "language", ("01", "02", "03", "04")),
    (48, "SE", "peer", ("01", "02", "03", "05", "06")),
    (48, "CG", "fine_motor", ("03",)),
    (48, "MP", "fine_motor", ("03", "04")),
    (60, "LC", "language", ("01",)),
    (60, "CG", "letters_numbers", ("01", "02")),
]
MILESTONE_SAY = {"CDC-48M-MP-03": "단추를 몇 개 푼다", "CDC-48M-MP-04": "크레용을 손가락으로 쥔다"}


def add_knowledge(conn: sqlite3.Connection) -> None:
    for domain, ko in KNOWLEDGE_DOMAINS.items():
        conn.execute("INSERT INTO ref_behavior_domains VALUES (?, ?, '합성')", (domain, ko))
    for iid, domain, target, proto in KNOWLEDGE_INTERVENTIONS:
        conn.execute(
            "INSERT INTO behavior_interventions VALUES (?, ?, ?, 'S1', 'DO', ?, '합성 근거', 'n/a', 'WEAK', "
            "'합성 한계', '없음', 'q', 'CONFIRMED')",
            (iid, domain, target, proto),
        )
    for nid, domain, amin, amax in KNOWLEDGE_NORMS:
        conn.execute(
            "INSERT INTO behavior_norms VALUES (?, ?, ?, ?, '합성 흔한 모습', '합성 상담 신호', 'r', 'S1', 'q', "
            "'CONFIRMED')",
            (nid, domain, amin, amax),
        )
    for cid, topic, claim in KNOWLEDGE_CLAIMS:
        conn.execute(
            "INSERT INTO claims VALUES (?, 'S1', ?, ?, 'n/a', 'RCT', 'B', 'Y', '합성 한계', 'CONFIRMED')",
            (cid, topic.upper(), claim),
        )
    conn.execute(
        "CREATE TABLE v_knowledge (item_id TEXT, source_id TEXT, kind TEXT, topic TEXT, age_min INTEGER, "
        "age_max INTEGER, say TEXT, do_not_say TEXT, direction TEXT, caution TEXT, quote TEXT, "
        "quote_lang TEXT, status TEXT)"
    )

    def add(item: str, source: str, kind: str, topic: str, age: int | None, say: str) -> None:
        conn.execute(
            "INSERT INTO v_knowledge VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, '정식 DB')",
            (item, source, kind, topic, age, age, say),
        )

    for iid, domain in conn.execute(
        "SELECT intervention_id, domain_id FROM behavior_interventions"
    ).fetchall():
        add(iid, "S1", "대처 방법", DOMAIN_TOPICS[domain], None, "합성")
    for nid, domain in conn.execute("SELECT norm_id, domain_id FROM behavior_norms").fetchall():
        add(f"{nid}#흔한 모습", "S1", "흔한 모습", DOMAIN_TOPICS[domain], None, "합성")
    add("SYN-CL-01", "S1", "흔한 모습", "feeding", None, "합성")
    for cid, topic, claim in KNOWLEDGE_CLAIMS:
        add(cid, "S1", "흔한 모습", topic, None, claim)
    for month, area, topic, numbers in KNOWLEDGE_MILESTONES:
        for no in numbers:
            item = f"CDC-{month:02d}M-{area}-{no}"
            add(item, "CDC", "이정표", topic, month, MILESTONE_SAY.get(item, f"합성 이정표 {item[-5:]}"))
    add("WHO-09M-GM-01", "WHO", "이정표", "gross_motor", 9, "합성 WHO 이정표")
    # 출처 찾기(T-K6)가 읽는 이정표 표
    conn.execute("CREATE TABLE milestones (evidence_id TEXT PRIMARY KEY, source_id TEXT, milestone_en TEXT)")
    conn.execute(
        "INSERT INTO milestones SELECT item_id, source_id, 'Synthetic milestone line.' FROM v_knowledge "
        "WHERE kind = '이정표'"
    )


def build(root: Path, run_id: str = RUN_ID, knowledge: bool = False) -> dict[str, str]:
    data = root / "data"
    (data / "alrimjang" / "2020-03").mkdir(parents=True)
    (data / "guide").mkdir()
    (data / "evidence").mkdir()
    for d, text in NOTES.items():
        front = (
            f"---\ndate: {d}\nchild: 테스트아이\nage: 2년 6개월\n---\n\n# {d}\n\n### 본문\n\n{text}\n\n---\n"
        )
        (data / "alrimjang" / "2020-03" / f"{d}.md").write_text(front, "utf-8")
    (data / "guide" / "01-합성.md").write_text(GUIDE, "utf-8")
    (data / "guide" / "05-식사.md").write_text(GUIDE_FEEDING, "utf-8")
    (data / "guide" / "04-퇴행.md").write_text(GUIDE_SKILL, "utf-8")
    (data / "guide" / "INDEX.md").write_text("# 색인\n\n## 밥 색인\n", "utf-8")
    (data / "evidence" / "query_behavior.py").write_text(QUERY_BEHAVIOR, "utf-8")
    db = data / "evidence" / "ops_master_evidence.db"
    conn = sqlite3.connect(db)
    conn.executescript(SCHEMA)
    if knowledge:
        add_knowledge(conn)
    conn.commit()
    conn.close()
    ingest = root / "ingest"
    run = ingest / run_id
    run.mkdir(parents=True)
    (run / "manifest.json").write_text(json.dumps({"format": 1}), "utf-8")
    for name, sql in EXPORT_SQL.items():
        (run / name).write_text(sql + "\n", "utf-8")
    return {"dataDir": str(data), "ingestRoot": str(ingest)}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    print(json.dumps(build(Path(sys.argv[1])), ensure_ascii=False))
