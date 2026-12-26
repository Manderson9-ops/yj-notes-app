"""context.py·context_search.py 테스트 — 합성 픽스처(테스트아이/2020)만 사용."""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
from datetime import date
from pathlib import Path

import context
import context_search as cs
import fixture_builder
import pytest

HERE = Path(__file__).parent
TODAY = date(2020, 3, 6)  # 합성 픽스처의 가장 최근 알림장(2020-03-05) 바로 다음 날


@pytest.fixture
def env(tmp_path: Path) -> dict[str, Path]:
    paths = fixture_builder.build(tmp_path)
    return {"data": Path(paths["dataDir"]), "ingest": Path(paths["ingestRoot"]), "cache": tmp_path / "cache"}


def pack(env: dict[str, Path], q: str = "테스트아이가 밥을 안 먹어요", **kw):
    kw.setdefault("today", TODAY)
    return context.build_pack(env["data"], env["ingest"], env["cache"], q, **kw)


def test_pack_has_all_sections_and_refs(env):
    out = pack(env)
    text = out["pack"]
    for head in ("## A. 아이 요약", "## B-1. 키워드 전수 검색", "## B-2.", "## B-3."):
        assert head in text
    assert "현재 월령: 30개월" in text
    for ref in ("note:2020-03-02", "SYN-IV-01", "SYN-CL-01", "checkup:1", "SYN-MS-01"):
        assert ref in out["refs"]
        assert f"[ref: {ref}]" in text
    assert any(r.startswith("guide:01-합성#") for r in out["refs"])
    assert "말할 수 없는 것" in text
    assert out["runId"] == fixture_builder.RUN_ID


def test_refs_match_tags_in_pack(env):
    out = pack(env)
    assert set(context.REF_TAG.findall(out["pack"])) == set(out["refs"])


def test_budget_trims_from_the_tail(env):
    big = pack(env)
    assert big["tokens"] <= context.MAX_TOKENS
    small = pack(env, max_tokens=900)
    assert small["pack"].count("[ref:") < big["pack"].count("[ref:")


def test_caches_keyed_by_run(env):
    first = pack(env)
    assert first["cacheHit"] is False
    assert (env["cache"] / f"child-{fixture_builder.RUN_ID}.json").exists()
    assert (env["cache"] / f"texts-{fixture_builder.RUN_ID}.json").exists()
    assert pack(env)["cacheHit"] is True
    new_run = env["ingest"] / "20200401-000000-synth002"
    new_run.mkdir()
    (new_run / "manifest.json").write_text("{}", "utf-8")
    for f in (env["ingest"] / fixture_builder.RUN_ID).glob("*.sql"):
        (new_run / f.name).write_text(f.read_text("utf-8"), "utf-8")
    again = pack(env)
    assert again["cacheHit"] is False and again["runId"] == "20200401-000000-synth002"
    assert [p.name for p in env["cache"].glob("child-*.json")] == ["child-20200401-000000-synth002.json"]
    assert [p.name for p in env["cache"].glob("texts-*.json")] == ["texts-20200401-000000-synth002.json"]


def test_no_export_raises(tmp_path: Path):
    paths = fixture_builder.build(tmp_path)
    with pytest.raises(LookupError):
        context.build_pack(Path(paths["dataDir"]), tmp_path / "none", tmp_path / "c", "밥")


def test_read_only_no_writes_in_data_dir(env):
    before = sorted(p.relative_to(env["data"]) for p in env["data"].rglob("*"))
    pack(env)
    after = sorted(p.relative_to(env["data"]) for p in env["data"].rglob("*"))
    assert before == after


def test_unrelated_question_still_has_summary_and_zero_hits(env):
    out = pack(env, "zzzz qqqq")
    assert "## A. 아이 요약" in out["pack"]
    assert out["search"]["total"] == 0
    assert "걸린 낱말 없음" in out["pack"]
    assert not out["search"]["ints"]


def test_synonym_expansion_finds_note(env):
    out = pack(env, "편식이 걱정이에요")
    assert "note:2020-03-04" in out["refs"]


def test_fallback_without_query_behavior(env):
    (env["data"] / "evidence" / "query_behavior.py").unlink()
    assert "note:2020-03-02" in pack(env)["refs"]


def test_est_tokens_monotonic():
    assert context.est_tokens("가나다") > context.est_tokens("abc")
    assert context.est_tokens("") == 0


def test_cli_stdout_json_and_errors(env):
    base = [
        sys.executable,
        str(HERE / "context.py"),
        "--data-dir",
        str(env["data"]),
        "--ingest-root",
        str(env["ingest"]),
        "--cache-dir",
        str(env["cache"]),
        "--today",
        "2020-03-06",
    ]
    req = {
        "question": "밥을 안 먹어요",
        "expansion": {"keywords": ["밥"], "synonyms": ["점심"], "domains": ["feeding"]},
    }
    ok = subprocess.run(
        base, input=json.dumps(req), capture_output=True, text=True, encoding="utf-8", check=False
    )
    assert ok.returncode == 0
    out = json.loads(ok.stdout)
    assert out["refs"] and out["search"]["total"] >= 1 and out["topics"] == ["feeding"]
    bad = subprocess.run(
        base,
        input=json.dumps({"question": ""}),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=False,
    )
    assert bad.returncode == 2 and json.loads(bad.stdout) == {"error": "bad_input"}


# ───────────── 나이·월령 ─────────────


def test_months_between_and_age_sources():
    assert context.months_between(date(2017, 9, 1), date(2020, 3, 1)) == 30
    assert context.months_between(date(2017, 9, 2), date(2020, 3, 1)) == 29
    assert context.months_between(date(2020, 3, 1), date(2020, 1, 1)) == 0
    summary = {"ageMonths": 30, "latestNote": "2020-03-05"}
    assert context.current_age(summary, date(2020, 3, 6))[0] == 30
    assert context.current_age(summary, date(2020, 6, 5))[0] == 33
    assert context.current_age(summary, date(2020, 6, 5), date(2017, 9, 1))[0] == 33
    assert context.current_age({}, date(2020, 3, 6)) == (None, "")


def test_section_a_states_current_age_with_birth_date_or_notes(env):
    assert "현재 월령: 30개월" in pack(env)["pack"]
    out = pack(env, birth=date(2017, 12, 1))
    assert "현재 월령: 27개월" in out["pack"] and "생년월일로 계산" in out["pack"]
    assert "2017" not in out["pack"]


def test_cached_summary_does_not_freeze_age(env):
    pack(env)
    later = pack(env, today=date(2020, 6, 5))
    assert later["cacheHit"] is True
    assert "현재 월령: 33개월" in later["pack"]


def test_age_line_always_present(env):
    assert "현재 월령:" in pack(env, today=date(2030, 1, 1))["pack"]


def test_norm_band_rules():
    # 상한 이후에는 다음 연령대만: 36개월이면 18~36 은 쓰지 않는다
    assert context.norm_band(36, 18, 36, has_next=True) is None
    assert context.norm_band(36, 36, 60, has_next=False) == "in"
    assert context.norm_band(35, 18, 36, has_next=True) == "in"
    # 다음 연령대 시작 2개월 전(34~35개월)부터 이웃도 함께
    assert context.norm_band(34, 36, 60, has_next=False) == "upcoming"
    assert context.norm_band(35, 36, 60, has_next=False) == "upcoming"
    assert context.norm_band(33, 36, 60, has_next=False) is None
    # 마지막 연령대는 상한을 포함, 그 위는 쓰지 않는다
    assert context.norm_band(60, 36, 60, has_next=False) == "in"
    assert context.norm_band(61, 36, 60, has_next=False) is None
    assert context.norm_band(12, 18, 36, has_next=True) is None
    assert context.norm_band(None, 18, 36, has_next=True) == "in"


def test_age_brackets_use_only_the_band_containing_the_child(env):
    at36 = pack(env, age_hint=36)
    assert "NORM-FEED-02" in at36["refs"] and "NORM-FEED-01" not in at36["refs"]  # 36+ 는 36~60 만
    assert "[내부 규칙" not in at36["pack"]
    at40 = pack(env, age_hint=40)
    assert "NORM-FEED-02" in at40["refs"] and "NORM-FEED-01" not in at40["refs"]
    at30 = pack(env, age_hint=30)
    assert "NORM-FEED-01" in at30["refs"] and "NORM-FEED-02" not in at30["refs"]
    assert "[내부 규칙" not in at30["pack"]
    at33 = pack(env, age_hint=33)
    assert "NORM-FEED-02" not in at33["refs"]


def test_internal_rule_only_when_two_bands_are_really_included(env):
    for age in (34, 35):  # 36개월 직전 2개월: 두 규준이 함께 들어가고 내부 규칙이 붙는다
        out = pack(env, age_hint=age)
        assert {"NORM-FEED-01", "NORM-FEED-02"} <= set(out["refs"])
        assert out["pack"].count("[내부 규칙") == 1
        assert "더 보수적인" in out["pack"]
        assert "limits" in out["pack"]  # 적지 말라는 안내에서만 나온다
    assert "더 보수적인" not in pack(env, age_hint=36)["pack"]
    assert "더 보수적인" not in pack(env, age_hint=20)["pack"]


def test_severity_section_from_expansion(env):
    exp = {
        "keywords": ["밥"],
        "frequency": "하루 세 번",
        "duration": "일주일째",
        "impact": None,
        "aggression": "",
    }
    out = pack(env, expansion=exp)
    assert "## A-2. 질문에 나온 빈도·지속·영향" in out["pack"]
    assert "- 빈도: 하루 세 번" in out["pack"] and "- 지속: 일주일째" in out["pack"]
    assert "영향:" not in out["pack"]
    none = pack(env, expansion={"keywords": ["밥"]})
    assert "따로 적혀 있지 않아요" in none["pack"]
    assert "## A-2." not in pack(env)["pack"]  # 확장이 없으면 구역 자체가 없다


# ───────────── 근거 DB ─────────────


def test_interventions_first_same_domain_and_at_least_two(env):
    out = pack(env)
    text = out["pack"]
    iv = [r for r in out["refs"] if r.startswith(("SYN-IV-", "INT-"))]
    assert len(iv) >= 2
    assert {"SYN-IV-01", "SYN-IV-02", "INT-FEED-01"} <= set(iv)
    assert text.index("[ref: SYN-IV-01]") < text.index("[ref: SYN-IV-03]")
    assert text.index("[ref: SYN-IV-02]") < text.index("[ref: SYN-NM-01]")
    assert "실천(AVOID" in text and "금기" in text and "한계" in text
    assert out["search"]["ints"]


def test_topic_domains_pull_protocols_with_specialist_in_contraindication(env):
    out = pack(
        env, "말이 자꾸 막혀요", expansion={"keywords": ["막혀"], "synonyms": [], "domains": ["fluency"]}
    )
    assert "INT-FLUENCY-01" in out["refs"]
    assert "언어재활사" in out["pack"]
    fear = pack(env, "자꾸 무서워해요", expansion={"keywords": [], "synonyms": [], "domains": ["fear"]})
    assert "INT-FEAR-01" in fear["refs"]


def test_evidence_capped_at_eight(env):
    out = pack(
        env,
        "밥 식사 편식 수면 낮잠",
        expansion={"keywords": [], "synonyms": [], "domains": ["feeding", "sleep"]},
    )
    ev_refs = [r for r in out["refs"] if r.startswith(("SYN-IV", "INT-", "SYN-NM", "NORM-", "SYN-CL"))]
    assert len(ev_refs) <= 8


def test_top_claim_keeps_a_slot_when_practices_and_norms_fill_eight(env):
    db = env["data"] / "evidence" / "ops_master_evidence.db"
    conn = sqlite3.connect(db)
    for n in range(1, 7):  # 낱말이 맞는 실천 6개(상위 5개만 쓰인다)
        conn.execute(
            "INSERT INTO behavior_interventions VALUES (?, 'FEEDING', ?, 'S1', 'DO', 'p', 'r', 'n/a', 'WEAK', 'l', 'c', 'q', 'CONFIRMED')",
            (f"T-IV-{n}", f"쿼카 토끼 거부 {n}"),
        )
    for n in range(1, 4):  # 낱말이 맞는 규준 3개(같은 점수라 번호 순)
        conn.execute(
            "INSERT INTO behavior_norms VALUES (?, 'FEEDING', 24, 48, '쿼카 토끼 모습', 'w', 'r', 'S1', 'q', 'CONFIRMED')",
            (f"T-NM-{n}",),
        )
    conn.execute(
        "INSERT INTO claims VALUES ('T-CL-1', 'S1', 'FEEDING', '쿼카 연구', 'n/a', 'RCT', 'B', 'Y', 'n', 'CONFIRMED')"
    )
    conn.execute(
        "INSERT INTO claims VALUES ('T-CL-2', 'S1', 'FEEDING', '쿼카 토끼 연구', 'n/a', 'RCT', 'B', 'Y', 'n', 'CONFIRMED')"
    )
    conn.commit()
    conn.close()
    rows, _ = context.search_evidence(env["data"], ["쿼카", "토끼"], 30)
    ids = [i for i, _ in rows]
    assert len(ids) == 8
    assert "T-CL-2" in ids and "T-CL-1" not in ids  # 점수가 가장 높은 연구 주장 1건
    assert [i for i in ids if i.startswith("T-NM-")] == ["T-NM-1", "T-NM-2"]  # 빠진 것은 규준의 마지막 순위
    assert sum(1 for i in ids if i.startswith("T-IV-")) == 5

    # 낱말이 하나만 맞은 연구 주장만 있으면 자리를 남기지 않는다: 결과는 변경 전과 같다(실천 5 + 규준 3)
    conn = sqlite3.connect(db)
    conn.execute("DELETE FROM claims WHERE claim_id = 'T-CL-2'")
    conn.commit()
    conn.close()
    rows, _ = context.search_evidence(env["data"], ["쿼카", "토끼"], 30)
    ids = [i for i, _ in rows]
    assert len(ids) == 8 and "T-CL-1" not in ids
    assert [i for i in ids if i.startswith("T-NM-")] == ["T-NM-1", "T-NM-2", "T-NM-3"]
    # 낱말이 맞는 연구 주장이 없어도 같다
    conn = sqlite3.connect(db)
    conn.execute("DELETE FROM claims WHERE claim_id = 'T-CL-1'")
    conn.commit()
    conn.close()
    rows, _ = context.search_evidence(env["data"], ["쿼카", "토끼"], 30)
    ids = [i for i, _ in rows]
    assert len(ids) == 8
    assert not any(i.endswith(("CL-1", "CL-2")) for i in ids)
    assert [i for i in ids if i.startswith("T-NM-")] == ["T-NM-1", "T-NM-2", "T-NM-3"]


def test_claim_slot_keeps_the_in_upcoming_norm_pair(env):
    db = env["data"] / "evidence" / "ops_master_evidence.db"
    conn = sqlite3.connect(db)
    for n in range(1, 7):
        conn.execute(
            "INSERT INTO behavior_interventions VALUES (?, 'FEEDING', ?, 'S1', 'DO', 'p', 'r', 'n/a', 'WEAK', 'l', 'c', 'q', 'CONFIRMED')",
            (f"P-IV-{n}", f"쿼카 토끼 거부 {n}"),
        )
    # 월령 22개월: 앞의 둘은 12~24개월(in), 마지막 순위는 24~48개월(upcoming)이라 빼면 짝이 깨진다
    for nid, lo, hi, txt in (
        ("P-NM-1", 12, 24, "쿼카 토끼 모습"),
        ("P-NM-2", 12, 24, "쿼카 토끼 모습"),
        ("P-NM-3", 24, 48, "쿼카 모습"),
    ):
        conn.execute(
            "INSERT INTO behavior_norms VALUES (?, 'FEEDING', ?, ?, ?, 'w', 'r', 'S1', 'q', 'CONFIRMED')",
            (nid, lo, hi, txt),
        )
    conn.execute(
        "INSERT INTO claims VALUES ('P-CL-1', 'S1', 'FEEDING', '쿼카 토끼 연구', 'n/a', 'RCT', 'B', 'Y', 'n', 'CONFIRMED')"
    )
    conn.commit()
    conn.close()
    rows, notes = context.search_evidence(env["data"], ["쿼카", "토끼"], 22)
    ids = [i for i, _ in rows]
    assert len(ids) == 8 and "P-CL-1" in ids
    assert [i for i in ids if i.startswith("P-NM-")] == ["P-NM-1", "P-NM-2", "P-NM-3"]  # 짝이 남는다
    assert sum(1 for i in ids if i.startswith("P-IV-")) == 4  # 실천의 마지막 순위 행(P-IV-5)이 빠진다
    assert "P-IV-5" not in ids
    assert context.INTERNAL_BRACKET_NOTE in notes


# ───────────── 주제 → 가이드 ─────────────


def test_feeding_topic_exposes_guide_05_sections_and_family_log_note(env):
    out = pack(env)
    assert "guide:05-식사#§3" in out["refs"] and "guide:05-식사#§3-1" in out["refs"]
    assert "저녁은 가족이 함께 앉아" in out["pack"]
    assert "records/식사기록" in out["pack"]
    assert "guide:05-식사#§4" not in out["refs"]  # 4절은 가져오지 않는다


def test_skill_loss_topic_exposes_guide_04_and_lost_skills_rule(env):
    out = pack(
        env,
        "예전엔 하던 말을 못 하게 됐어요",
        expansion={"keywords": ["못하게"], "synonyms": [], "domains": ["skill_loss"]},
    )
    assert any(r.startswith("guide:04-퇴행#") for r in out["refs"])
    assert "lost skills" in out["pack"]  # 주제 안내(CDC 규칙)
    assert out["topics"][0] == "skill_loss"


def test_topic_detection_from_question_words():
    assert cs.detect_topics("밥을 안 먹어요", [], []) == ["feeding"]
    assert cs.detect_topics("x", ["fluency", "bogus"], []) == ["fluency"]
    assert "media" in cs.detect_topics("유튜브를 너무 봐요", [], [])


def test_guide_section_number_matching(tmp_path: Path):
    g = tmp_path
    (g / "05-a.md").write_text(
        "# T\n\n## 3. 가\n본문 셋\n### 3-1. 나\n본문 셋하나\n## 30. 다\n서른\n## 4. 라\n넷\n", "utf-8"
    )
    got = dict(cs.guide_sections_by_number(g, "05", ["3", "3-1"]))
    assert "본문 셋하나" in got["guide:05-a#§3"] and "서른" not in got["guide:05-a#§3"]
    assert got["guide:05-a#§3-1"].startswith("### 3-1.")
    assert "guide:05-a#§30" not in got


# ───────────── 전수 검색 ─────────────


def test_texts_carry_author_place_kind_labels(env):
    out = pack(env)
    text = out["pack"]
    assert "[2020-03-02][작성자: 교사][장소: 어린이집][글 종류: 알림장 본문]" in text
    assert "[작성자: 부모][장소: 집][글 종류: 댓글]" in text  # 부모 댓글(집에서는 …)
    assert "[작성자: 교사][장소: 어린이집][글 종류: 댓글]" in text  # 교사 댓글
    assert (
        "[2020-03-04][작성자: 부모][장소: 집][글 종류: 알림장 본문]"
        in pack(env, "새벽에 깨서 울어요")["pack"]
    )


def test_classmate_flag_for_dongsaeng_in_daycare_context(env):
    text = pack(env, "동생들과 밥을 같이 먹어요")["pack"]
    line = next(x for x in text.splitlines() if "동생들과 함께 앉아서" in x)
    assert "(반 친구일 수 있음)" in line
    assert cs.classmate_flag("부모", "집", "동생이 울었어요") == ""


def test_place_and_author_heuristics():
    assert cs.author_of_item("원장", "to_home") == "교사"
    assert cs.author_of_item("엄마", "to_center") == "부모"
    assert cs.author_of_item("담임", "") == "교사"
    assert cs.place_of("교사", "집에서도 해 주세요") == "어린이집"  # 교사 글은 어린이집
    assert cs.place_of("부모", "밤에 깼어요") == "집"
    assert cs.place_of("부모", "하원 때 울었어요") == "어린이집"
    assert cs.place_of("부모", "그냥 그랬어요") == "모름"


def test_exhaustive_counts_all_hits_but_shows_at_most_25():
    texts = [
        [
            f"2020-01-{(i % 28) + 1:02d}",
            "부모" if i % 2 else "교사",
            "집",
            "댓글",
            f"테스트 단어 {i}번째 기록",
        ]
        for i in range(60)
    ]
    texts.append(["2020-02-01", "교사", "어린이집", "알림장 본문", "관련 없는 글"])
    res = cs.exhaustive_search(texts, ["단어"], [])
    assert res["total"] == 60  # 상위 N 이 아니라 전수 건수
    assert len(res["items"]) == cs.MAX_EXCERPTS == 25
    assert res["keywords"] == {"단어": 60}
    lines = cs.render_search_section(res)
    assert "서로 다른 60건" in lines[0][1] and "단어 60건" in lines[0][1]


def test_rare_core_keywords_outrank_common_ones():
    texts = [["2020-01-01", "교사", "어린이집", "댓글", "밥 밥 밥 오늘도 밥"] for _ in range(30)]
    texts.append(["2020-01-02", "교사", "어린이집", "댓글", "더듬는 말이 있었어요"])
    res = cs.exhaustive_search(texts, ["더듬", "밥"], [])
    assert res["items"][0]["excerpt"].startswith("더듬")


def test_all_dates_returned_for_checks(env):
    out = pack(env)
    assert "2020-03-02" in out["search"]["dates"]
    assert out["search"]["keywords"]
    assert out["search"]["shown"] >= 1


def test_exhaustive_search_day_stats_for_discriminative_checks():
    texts = []
    for d in range(1, 21):  # 흔한 낱말: 20일 모두
        texts.append([f"2020-01-{d:02d}", "교사", "어린이집", "알림장 본문", "오늘도 밥을 먹었어요"])
    texts.append(["2020-02-01", "부모", "집", "댓글", "손톱을 뜯고 피부를 자꾸 뜯어요"])
    texts.append(["2020-02-03", "교사", "어린이집", "알림장 본문", "손톱을 뜯어서 달랬어요"])
    texts.append(["2020-02-03", "교사", "어린이집", "댓글", "손톱 이야기"])
    res = cs.exhaustive_search(texts, ["밥", "손톱", "피부"], [])
    assert res["days"] == 22
    assert res["keywordDays"]["밥"] == 20  # 흔한 낱말(날짜 빈도 90%)
    assert res["keywordDays"]["손톱"] == 2  # 변별력 있는 낱말(날짜 빈도 약 9%)
    assert res["keywordDates"]["손톱"] == ["2020-02-03", "2020-02-01"]
    assert res["total"] == 23  # 건수는 그대로 센다(가족에게는 보이지 않는다)
    multi = {m["date"]: m["keywords"] for m in res["multi"]}
    assert set(multi["2020-02-01"]) == {"손톱", "피부"}  # 한 글에 서로 다른 낱말 둘
    assert "2020-02-03" not in multi


def test_search_summary_exposes_day_stats(env):
    out = pack(env)
    s = out["search"]
    assert s["days"] >= 3 and s["keywordDays"] and s["keywordDates"]
    assert all(len(v) <= 4 for v in s["keywordDates"].values())
    assert isinstance(s["multi"], list)


def test_dinner_log_fact_is_in_pack_with_start_date_from_guide(env):
    out = pack(env)
    assert "가족이 2020-03-02부터 2주 저녁 식사 기록표를 쓰고 있어요(가이드 05 §3-1)" in out["pack"]
    assert "## A-3. 가족 사실" in out["pack"]


def test_dinner_log_fact_reads_date_forms_and_is_absent_without_section():
    ref = "guide:05-식사#§3-1"
    assert cs.dinner_log_fact([(ref, "### 3-1. 기록 2026.9.29부터 2주")]) == (
        ref,
        "가족이 2026-09-29부터 2주 저녁 식사 기록표를 쓰고 있어요(가이드 05 §3-1)",
    )
    assert "2026-10-01부터" in cs.dinner_log_fact([(ref, "2026년 10월 1일에 시작")])[1]
    assert "부터" not in cs.dinner_log_fact([(ref, "날짜 없는 본문")])[1]  # 하드코딩 안 함
    assert cs.dinner_log_fact([("guide:05-식사#§3", "2026-09-29")]) is None
    assert cs.dinner_log_fact([("guide:04-x#§3-1", "2026-09-29")]) is None


# ───────────── 지식 보기 고르기(T-K2) ─────────────


@pytest.fixture
def kenv(tmp_path: Path) -> dict[str, Path]:
    paths = fixture_builder.build(tmp_path, knowledge=True)
    return {"data": Path(paths["dataDir"]), "ingest": Path(paths["ingestRoot"]), "cache": tmp_path / "cache"}


def section(out: dict, head: str) -> list[str]:
    lines = out["pack"].split("\n")
    start = next((i for i, line in enumerate(lines) if line.startswith(head)), None)
    if start is None:
        return []
    body: list[str] = []
    for line in lines[start + 1 :]:
        if line.startswith("## "):
            break
        body.append(line)
    return body


def refs_in(lines: list[str]) -> list[str]:
    return [r for line in lines for r in context.REF_TAG.findall(line)]


def aggression(refs: list[str]) -> list[str]:
    return [r for r in refs if r.startswith(("INT-AGGR", "NORM-AGGRESSION")) or r == "SYN-CL-AGGR"]


def milestones(refs: list[str], prefix: str) -> list[str]:
    return [r for r in refs if r.startswith(prefix)]


def test_detect_topics_skip_words_and_two_groups():
    assert "tantrum" not in cs.detect_topics("말이 늦고 목소리가 작아요", [], [])
    assert "tantrum" not in cs.detect_topics("말이 늦고,「목소리」가 작아요", [], [])
    assert "sleep" not in cs.detect_topics("말을 할 때 문장이 짧고 잠깐 멈춰요", [], [])
    assert "fear" not in cs.detect_topics("친구와 즐겁게 어울리지 못해요", [], [])
    assert cs.detect_topics("말이 늦고 목소리가 작아요", [], []) == ["language"]
    for question in ("말이 느린 것 같아요", "아직 말을 잘 안 해요"):
        assert cs.detect_topics(question, [], []) == ["language"]
    many = cs.detect_topics("밥 잠 떼 무서워 친구 가위 숫자 동생", [], [])
    assert many[:3] == ["feeding", "sleep", "tantrum"]
    assert many[3:] == ["fine_motor", "letters_numbers", "peer"]
    # 새 주제는 기존 주제를 밀어내지 않고, 확장이 준 영역이 먼저다
    assert cs.detect_topics("밥", ["lying", "other"], []) == ["feeding", "lying"]


def test_every_new_topic_is_strict_with_empty_prefixes():
    strict = [n for n, t in cs.TOPICS.items() if t.get("strict")]
    assert len(cs.TOPICS) == 25 and len(strict) == 15
    assert all(not (cs.TOPICS[n]["int"] or cs.TOPICS[n]["norm"] or cs.TOPICS[n]["guide"]) for n in strict)


def test_a2_milestones_for_language_peer_and_hands(kenv):
    talk = pack(kenv, "말이 늦어요", age_hint=50)
    assert len(milestones(refs_in(section(talk, "## B-4.")), "CDC-48M-LC")) == 4
    assert "## B-4. 이정표(48개월 점검표)" in talk["pack"]
    peer = pack(kenv, "친구를 어려워해요", age_hint=50)
    assert len(milestones(refs_in(section(peer, "## B-4.")), "CDC-48M-SE")) == 5
    hands = pack(kenv, "가위질과 단추가 어려워요", age_hint=50)
    got = refs_in(section(hands, "## B-4."))
    assert {"CDC-48M-MP-03", "CDC-48M-MP-04"} <= set(got)
    assert "손 쓰기와 그리기 · 단추를 몇 개 푼다" in hands["pack"]
    assert set(got) <= set(hands["refs"])
    assert not [r for r in got if r.startswith("WHO")]


def test_a3_topic_missing_from_the_checklist_is_one_line(kenv):
    out = pack(kenv, "숫자와 글자를 몰라요", age_hint=50)
    body = section(out, "## B-4.")
    assert "- 숫자와 글자: 48개월 점검표에는 없음(60개월 점검표에 있음)" in body
    assert not refs_in(body)
    assert not milestones(out["refs"], "CDC-60M")


def test_no_milestone_section_when_no_topic_has_one(kenv):
    assert "## B-4." not in pack(kenv, "손톱을 물어뜯어요", age_hint=50)["pack"]
    assert "## B-4." not in pack(kenv, "zzzz qqqq", age_hint=50)["pack"]


# 성공한 질문 풀기가 공격 행동을 말하지 않은 경우
QUIET = {"keywords": [], "synonyms": [], "domains": [], "aggression": None}


@pytest.mark.parametrize(
    "question",
    [
        "말이 서툴러 친구에게 다가갈 때 겁내요",
        "친구와 즐겁게 어울리지 못해요",
        "친구들이 하던 놀이에 끼지 못해요",
        "말이 늦어요",
    ],
)
def test_a4_no_aggression_material_for_talk_and_peer_questions(kenv, question):
    data = kenv["data"]
    kws, raw = context.keywords_for(data, question)
    topics = cs.detect_topics(question, [], raw)
    old = [t for t in topics if not cs.TOPICS[t].get("strict")]
    for age in range(18, 72):
        # 거르기 전에는 공격 행동 줄이 걸린다: 그래야 아래 0건이 거르기를 확인한 것이 된다
        unfiltered = [r for r, _ in context.search_evidence(data, kws, age, old)[0]]
        assert aggression(unfiltered), age
        out = pack(kenv, question, age_hint=age, expansion=QUIET)
        assert not aggression(refs_in(section(out, "## B-2."))), age


@pytest.mark.parametrize(
    ("question", "word"),
    [
        ("친구와 어울리지 못해요", "때려"),
        ("공놀이를 못해요", "던져"),
        ("친구와 하던 놀이에 끼지 못해요", "때렸"),
    ],
)
def test_a4_expansion_words_do_not_bring_aggression_back(kenv, question, word):
    expansion = {"keywords": [word], "synonyms": [word, "말이"], "domains": ["peer"]}
    for age in range(18, 72):
        out = pack(kenv, question, age_hint=age, expansion=expansion)
        assert not aggression(refs_in(section(out, "## B-2."))), age


@pytest.mark.parametrize(
    "question",
    [
        "친구를 때릴 때가 있어요",
        "친구를 때립니다",
        "친구를 물어요",
        "친구 팔을 자꾸 물었어요",
        "친구를 무는 버릇이 있어요",
        "친구를 물 때가 있어요",
        "친구를 물면 어떻게 해요",
        "친구를 물지 않게 하고 싶어요",
        "친구를 콱 물어요",
        "친구 손등을 물었어요",
        "친구를 또 물어 왔어요",
        "친구가 물렸어요",
        "친구를 꼬집어요",
        "화나면 친구를 할퀴어요",
        "친구를 발로 차요",
        "친구를 걷어차요",
        "친구를 주먹으로 쳐요",
        "친구 머리를 잡아당겨요",
        "친구 얼굴에 공을 던져요",
        "공을 던져서 친구를 맞혀요",
        "친구에게 공을 살살 던져요",
        "친구가 던져 준 공을 못 받아요",
        "동생을 무는데 어떻게 해요",
        "동생을 문 적이 있어요",
    ],
)
@pytest.mark.parametrize(
    "expansion",
    [
        None,
        {"domains": ["peer"], "aggression": "친구를 아프게 해요"},
        {"domains": ["aggression", "peer"], "aggression": None},
    ],
    ids=["failed", "aggression-field", "aggression-domain"],
)
def test_a5_nothing_is_dropped_when_expansion_fails_or_says_aggression(kenv, question, expansion):
    data = kenv["data"]
    kws, raw = context.keywords_for(data, question)
    topics = cs.detect_topics(question, (expansion or {}).get("domains", []), raw)
    old = [t for t in topics if not cs.TOPICS[t].get("strict")]
    seen = False
    for age in range(18, 72):
        before = [r for r, _ in context.search_evidence(data, kws, age, old)[0]]
        after = [r for r, _ in context.pick_evidence(data, kws, age, topics, expansion)[0]]
        assert after[: len(before)] == before, age
        seen = seen or bool(aggression(before))
    # 합성 주장의 낱말(「친구를」·「친구」)이 질문에 있으면 거를 대상이 실제로 있었는지도 본다
    assert seen or not {"친구", "친구를"} & set(raw)


@pytest.mark.parametrize("expansion", [None, QUIET], ids=["failed", "succeeded"])
def test_new_topic_rows_narrow_only_after_a_successful_expansion(kenv, expansion):
    data = kenv["data"]
    kws = ["친구", "밥"]
    before = [r for r, _ in context.search_evidence(data, kws, 40, [])[0]]
    assert aggression(before)
    rows = [r for r, _ in context.pick_evidence(data, kws, 40, ["peer"], expansion)[0]]
    if expansion is None:
        assert rows[: len(before)] == before and "SYN-CL-PEER1" in rows[len(before) :]
    else:
        assert sorted(rows) == ["SYN-CL-PEER1", "SYN-CL-PEER2"]


@pytest.mark.parametrize(
    ("question", "topic"),
    [
        ("양말을 못 신어요", "language"),
        ("주말을 못 견뎌해요", "language"),
        ("정말을 못 믿어요", "language"),
        ("창문 장난을 쳐요", "language"),
        ("선생님이 혼내요", "family"),
        ("아이 혼자 자요", "family"),
        ("아이 혼잣말을 해요", "family"),
        ("형이 혼자 놀아요", "family"),
        ("선생님께 혼났어요", "family"),
        ("별거 아닌 일에 울어요", "family"),
        ("혼자 매일 놀아요", "sibling"),
        ("벌을 무서워해요", "discipline"),
        ("집 중간에서 뛰어요", "cognition"),
        ("아이가 위험한 행동을 해요", "fine_motor"),
        ("아이가 위로 올라가요", "fine_motor"),
        ("엄마가 위로해 줘도 울어요", "fine_motor"),
        ("방문 장난을 쳐요", "language"),
        ("과자 매일 달라고 해요", "sibling"),
        ("인형 제일 좋아해요", "sibling"),
        ("싫어 울어요", "peer"),
        ("자꾸 떨어 울어요", "peer"),
        ("아기 분유를 거부해요", "emotion"),
        ("어린이집 중에 어디가 좋아요", "cognition"),
        ("선생님이 혼낸 뒤 울어요", "family"),
        ("아이 혼란스러워해요", "family"),
    ],
)
def test_words_across_a_word_boundary_do_not_pick_a_topic(question, topic):
    assert topic not in cs.detect_topics(question, [], [])


@pytest.mark.parametrize(
    ("question", "topic"),
    [
        ("낮잠 시간에 안 자요", "sleep"),
        ("잠 시간이 자꾸 늦어져요", "sleep"),
        ("밤잠 시간이 짧아요", "sleep"),
        ("잠시간이 짧아요", "sleep"),
        ("정말 소리를 질러요", "tantrum"),
        ("주말 소리 지르기가 심해요", "tantrum"),
        ("양말 소리지르며 벗어요", "tantrum"),
    ],
)
def test_skip_does_not_reach_across_a_word_boundary(question, topic):
    assert topic in cs.detect_topics(question, [], [])


def test_words_are_not_joined_across_punctuation():
    assert "aggression" not in cs.detect_topics("친구가 준 선물, 기뻐해요", [], [])
    assert "aggression" not in cs.detect_topics("기뻐해요", [], ["선물", "기분"])
    assert "aggression" in cs.detect_topics("친구를 물기도 해요", [], [])


def test_aggression_rows_stay_when_three_other_topics_push_it_out(kenv):
    data = kenv["data"]
    question = "밥도 안 먹고 잠도 안 자고 떼쓰면서 친구를 때리기도 해요"
    kws, raw = context.keywords_for(data, question)
    quiet = {**QUIET, "domains": ["peer"]}
    topics = cs.detect_topics(question, quiet["domains"], raw)
    assert "aggression" not in topics and "peer" in topics
    for age in range(18, 72):
        base = {r for r, _ in context.pick_evidence(data, kws, age, topics)[0]}
        kept = {r for r, _ in context.pick_evidence(data, kws, age, topics, quiet, [question, *raw])[0]}
        assert base <= kept


@pytest.mark.parametrize(
    "question",
    ["말이 늦고 동물 이름을 못 말해요", "말이 늦어서 물 달라는 말을 못 해요", "친구에게 선물을 못 줘요"],
)
def test_widened_synonyms_do_not_count_as_speaking_of_aggression(kenv, question):
    data = kenv["data"]
    kws, raw = context.keywords_for(data, question)
    widened = [*kws, "공격", "물기", "때리기"]  # 근거 DB 사전이 「물」을 넓힌 모양
    topics = cs.detect_topics(question, [], raw)
    for age in range(18, 72):
        rows = context.pick_evidence(data, widened, age, topics, QUIET, [question, *raw])[0]
        assert not aggression([r for r, _ in rows])


def test_skip_words_keep_the_real_ones():
    for question, topic in [
        ("말을 못 해요", "language"),
        ("긴 문장을 못 만들어요", "language"),
        ("부모가 이혼했어요", "family"),
        ("남매가 자주 싸워요", "sibling"),
        ("벌을 세워도 되나요", "discipline"),
        ("집중을 못 해요", "cognition"),
        ("말 을 못 해요", "language"),
        ("가위질이 어려워요", "fine_motor"),
        ("「친구」랑 놀기", "peer"),
        ("부모 이혼 자녀는 어떻게 도와요", "family"),
        ("부모가 이혼 날짜를 정했어요", "family"),
        ("이혼 내용을 어떻게 말해요", "family"),
        ("이혼 나쁜 영향", "family"),
        ("별거 아이에게 어떻게 말해요", "family"),
        ("이혼 자녀를 어떻게 훈육해요", "family"),
        ("여동생을 밀어요", "sibling"),
        ("남자친구와 놀아요", "peer"),
        ("색연필을 못 잡아요", "fine_motor"),
        ("세발자전거를 못 타요", "gross_motor"),
    ]:
        assert topic in cs.detect_topics(question, [], []), question


@pytest.mark.parametrize(
    ("age", "topics", "noted"),
    [
        (14, ["aggression"], False),
        (15, ["aggression"], True),
        (16, ["aggression"], True),
        (33, ["emotion"], False),
        (34, ["emotion"], True),
        (36, ["emotion"], False),
    ],
)
def test_upcoming_norm_added_by_topic_gets_the_bracket_note(kenv, age, topics, noted):
    rows, notes = context.pick_evidence(kenv["data"], ["zzzz"], age, topics)
    assert [r for r, _ in rows if r.startswith("NORM-")]
    assert notes == ([context.INTERNAL_BRACKET_NOTE] if noted else [])


def test_a5_question_words_keep_aggression_rows_when_a_quiet_expansion_misses_them(kenv):
    data = kenv["data"]
    question = "친구를 때리고 던져요"
    kws, raw = context.keywords_for(data, question)
    topics = cs.detect_topics(question, [], raw)
    assert {"aggression", "peer"} <= set(topics)
    before = [r for r, _ in context.search_evidence(data, kws, 40, ["aggression"])[0]]
    after = [r for r, _ in context.pick_evidence(data, kws, 40, topics, QUIET)[0]]
    assert aggression(before) and set(before) <= set(after)


def test_a4_drops_only_aggression_when_new_topic_joins_an_old_one(kenv):
    data = kenv["data"]
    kws = ["친구", "말", "놀이", "겁"]
    before, _ = context.search_evidence(data, kws, 40, ["fear"])
    assert aggression([r for r, _ in before])  # 지금 고르기는 낱말만 스쳐도 싣는다
    after, _ = context.pick_evidence(data, kws, 40, ["fear", "peer"], QUIET)
    kept = [r for r, _ in before if not aggression([r])]
    assert [r for r, _ in after][: len(kept)] == kept
    assert not aggression([r for r, _ in after])
    assert len(after) <= len(kept) + context.EXTRA_ROWS


@pytest.mark.parametrize(
    ("question", "new_topic"),
    [
        ("떼를 쓰며 드러누워요", False),
        ("밥을 안 먹고 편식해요", False),
        ("친구를 때려요", True),
        ("친구 얼굴을 때렸어요", True),
        ("장난감을 친구에게 던져요", True),
        ("화가 나면 친구를 때리고 물건을 던져요", True),
    ],
)
def test_a5_rows_picked_before_are_all_kept(kenv, question, new_topic):
    data = kenv["data"]
    kws, raw = context.keywords_for(data, question)
    topics = cs.detect_topics(question, [], raw)
    old = [t for t in topics if not cs.TOPICS[t].get("strict")]
    assert any(cs.TOPICS[t].get("strict") for t in topics) is new_topic
    for age in range(18, 72):
        before = [r for r, _ in context.search_evidence(data, kws, age, old)[0]]
        after = [r for r, _ in context.pick_evidence(data, kws, age, topics)[0]]
        assert before and set(before) <= set(after), age


def test_a5_aggression_gets_age_matched_norm_after_the_old_rows(kenv):
    rows = [r for r, _ in context.pick_evidence(kenv["data"], ["때리"], 30, ["aggression"])[0]]
    assert "NORM-AGGRESSION-12-48" in rows


def test_new_topic_only_uses_only_rows_of_that_topic(kenv):
    rows = [r for r, _ in context.pick_evidence(kenv["data"], ["친구", "밥"], 50, ["peer"], QUIET)[0]]
    assert sorted(rows) == ["SYN-CL-PEER1", "SYN-CL-PEER2"]
    assert context.pick_evidence(kenv["data"], ["밥"], 50, ["habit"], QUIET) == ([], [])


@pytest.mark.parametrize(
    ("age", "month"), [(8, 0), (9, 9), (47, 36), (48, 48), (59, 48), (60, 60), (71, 60), (72, 0)]
)
def test_a7_checklist_month_by_age(kenv, age, month):
    got, lines = context.milestone_lines(kenv["data"], age, ["language"])
    assert got == month and bool(lines) is bool(month)


def test_a9_without_the_view_the_rows_are_the_old_ones(env):
    kws, raw = context.keywords_for(env["data"], "밥을 안 먹고 친구를 때려요")
    topics = cs.detect_topics("밥을 안 먹고 친구를 때려요", [], raw)
    old = [t for t in topics if not cs.TOPICS[t].get("strict")]
    assert context.pick_evidence(env["data"], kws, 30, topics) == context.search_evidence(
        env["data"], kws, 30, old
    )
    assert "## B-4." not in pack(env, "말이 늦어요", age_hint=50)["pack"]


def test_a10_refs_match_and_milestones_survive_the_budget(kenv):
    full = pack(kenv, "친구와 말이 어려워요", age_hint=50)
    tight = pack(kenv, "친구와 말이 어려워요", age_hint=50, max_tokens=200)
    for out in (full, tight):
        assert set(context.REF_TAG.findall(out["pack"])) == set(out["refs"])
    assert section(tight, "## B-4.") == section(full, "## B-4.")
    assert len(refs_in(section(tight, "## B-2."))) < len(refs_in(section(full, "## B-2.")))


def test_a8_observation_of_others_is_left_out_and_old_cache_is_rebuilt(env):
    run = env["ingest"] / fixture_builder.RUN_ID
    (run / "50_observation.002.sql").write_text(
        "INSERT INTO observation (id, evidence_id, date, age_months, section, confidence, subject_near, snippet) "
        "VALUES (2, 'SYN-MS-OTHER', '2020-03-05', 30, '본문', 'MED', 0, '다른 아이 이야기');\n",
        "utf-8",
    )
    out = pack(env)
    assert "SYN-MS-01" in out["refs"] and "SYN-MS-OTHER" not in out["refs"]
    assert "SYN-MS-OTHER" not in out["pack"]
    cache = env["cache"] / f"child-{fixture_builder.RUN_ID}.json"
    cache.write_text(json.dumps({"text": "옛 캐시", "refs": []}), "utf-8")
    again = pack(env)
    assert again["cacheHit"] is False and "옛 캐시" not in again["pack"]
    assert json.loads(cache.read_text("utf-8"))["v"] == context.SUMMARY_VERSION
    assert pack(env)["cacheHit"] is True


def test_a11_parse_weeks_and_milestone_age():
    assert context.parse_weeks("32") == 32 and context.parse_weeks(" 42 ") == 42
    for bad in (None, "", "21", "43", "삼십", "32.5", "-32", "３２"):
        assert context.parse_weeks(bad) is None
    today = date(2020, 3, 6)
    assert context.milestone_age(50, today, None, 32) == 48
    assert context.milestone_age(50, today, None, 37) == 50
    assert context.milestone_age(50, today, None, None) == 50
    assert context.milestone_age(None, today, None, 32) is None
    assert context.milestone_age(1, today, None, 22) == 0
    # 생일이 있으면 8주 뒤를 생일로 본다
    assert context.milestone_age(30, today, date(2017, 9, 1), 32) == 28


def test_a11_weeks_change_only_the_milestones(kenv):
    q = "말이 늦고 떼를 써요"
    plain = pack(kenv, q, age_hint=49)
    early = pack(kenv, q, age_hint=49, gestation_weeks=32)
    assert "## B-4. 이정표(48개월 점검표)" in plain["pack"]
    assert "## B-4. 이정표(36개월 점검표)" in early["pack"]
    assert section(early, "## B-2.") == section(plain, "## B-2.")
    assert section(early, "## A.") == section(plain, "## A.")
    assert pack(kenv, q, age_hint=49, gestation_weeks=37)["pack"] == plain["pack"]


def test_a11_cli_reads_weeks_from_the_environment(kenv):
    args = [
        sys.executable,
        str(HERE / "context.py"),
        "--data-dir",
        str(kenv["data"]),
        "--ingest-root",
        str(kenv["ingest"]),
        "--cache-dir",
        str(kenv["cache"]),
        "--today",
        "2020-03-06",
    ]
    for value, month in (("32", 36), ("abc", 48), ("", 48)):
        done = subprocess.run(
            args,
            input=json.dumps({"question": "말이 늦어요", "ageMonths": 49}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
            env={**os.environ, "YJ_GESTATION_WEEKS": value},
        )
        assert f"## B-4. 이정표({month}개월 점검표)" in json.loads(done.stdout)["pack"]


def _knowledge(data: Path, topics: str) -> list[dict]:
    r = subprocess.run(
        [sys.executable, str(HERE / "context.py"), "--data-dir", str(data), "--knowledge", topics],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"},
        check=True,
    )
    return json.loads(r.stdout)["rows"]


def test_knowledge_rows_by_topic_without_a_question(tmp_path: Path):
    data = Path(fixture_builder.build(tmp_path, knowledge=True)["dataDir"])
    rows = _knowledge(data, "feeding")
    assert rows and {r["topic"] for r in rows} == {"feeding"}
    assert set(rows[0]) == {*context.KNOWLEDGE_COLUMNS, "use_class"}
    assert _knowledge(data, "") == []


def test_knowledge_without_the_view_is_an_error_with_no_rows(env):
    # 찾기는 0줄로 보고(rows), 고쳐 쓰기는 실패로 본다(error)
    assert _knowledge_out(env["data"]) == {"rows": [], "error": "no_view"}


def _knowledge_out(data: Path) -> dict:
    r = subprocess.run(
        [sys.executable, str(HERE / "context.py"), "--data-dir", str(data), "--knowledge", "feeding"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        env={**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"},
        check=True,
    )
    return json.loads(r.stdout)


def test_knowledge_read_failure_is_not_zero_rows(tmp_path: Path):
    # DB 파일이 없거나 깨진 것은 0줄이 아니라 실패다(T-K5: 어긋남 검사가 조용히 꺼지지 않게)
    assert _knowledge_out(tmp_path)["error"] == "no_db"
    db = tmp_path / "evidence" / "ops_master_evidence.db"
    db.parent.mkdir()
    db.write_bytes(b"synthetic not a database " * 40)
    assert _knowledge_out(tmp_path)["error"] == "read_failed"


# ───────────────────────── 근거의 출처(T-K6 A5) ─────────────────────────

GRADE_COLUMNS = ("use_class", "license_text", "license_checked_at", "fetched_at", "authors", "year")


def source_db(env: dict[str, Path], graded: bool) -> None:
    """합성 근거 DB 에 실천·규준·주장·이정표의 출처를 만든다. graded 면 이용 조건 칸까지."""
    conn = sqlite3.connect(env["data"] / "evidence" / "ops_master_evidence.db")
    cols = [*(GRADE_COLUMNS if graded else ("authors", "year"))]
    for col in cols:
        conn.execute(f"ALTER TABLE evidence_sources ADD COLUMN {col} TEXT")

    def source(sid: str, **values: str | None) -> None:
        row = {
            "source_id": sid,
            "title": "합성 제목",
            **{k: v for k, v in values.items() if k in (*cols, *BASE)},
        }
        marks = ", ".join("?" for _ in row)
        conn.execute(f"INSERT INTO evidence_sources ({', '.join(row)}) VALUES ({marks})", tuple(row.values()))

    BASE = ("url", "doi", "publisher_or_journal", "origin", "title")
    source(
        "CDCPAGE",
        url="https://www.cdc.gov/x",
        use_class="가",
        fetched_at="2020-01-10T01:02:03",
        origin="behavior_sources",
    )
    source(
        "PAPER",
        doi="10.0000/demo",
        publisher_or_journal="합성 학술지",
        origin="papers",
        authors="Kim A, Lee B, et al.",
        year="2019",
        use_class="논문",
        license_checked_at="2020-01-11",
    )
    source("INSECURE", url="http://example.org/demo", publisher_or_journal="예시 기관")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS milestones (evidence_id TEXT, source_id TEXT, milestone_en TEXT)"
    )
    conn.execute("INSERT INTO milestones VALUES ('CDC-30M-SL-01', 'CDC', 'Says two words.')")
    conn.execute("INSERT INTO milestones VALUES ('WHO-09M-GM-09', 'WHO', 'Stands with assistance.')")
    quote = "Offer a small portion first ‖ Second piece"
    conn.execute(
        "UPDATE behavior_interventions SET source_id = 'CDCPAGE', evidence_quote_en = ? WHERE intervention_id = 'SYN-IV-01'",
        (quote,),
    )
    conn.execute(
        "UPDATE behavior_interventions SET source_id = 'INSECURE' WHERE intervention_id = 'SYN-IV-02'"
    )
    conn.execute("UPDATE behavior_norms SET source_id = 'CDCPAGE' WHERE norm_id = 'SYN-NM-01'")
    conn.execute("UPDATE claims SET paper_id = 'PAPER' WHERE claim_id = 'SYN-CL-01'")
    conn.commit()
    conn.close()


REFS = [
    "SYN-IV-01",
    "SYN-NM-01",
    "SYN-CL-01",
    "CDC-30M-SL-01",
    "WHO-09M-GM-09",
    "SYN-IV-02",
    "checkup:1",
    "guide:x#1",
]


@pytest.mark.parametrize("graded", [True, False])
def test_source_cards_for_every_kind_of_ref(env, graded):
    source_db(env, graded)
    cards = context.source_cards(env["data"], REFS)
    iv = cards["SYN-IV-01"]
    assert (iv["mode"], iv["status"], iv["org"]) == ("full", "sealed", context.CDC_ORG)
    assert iv["quote"] == "Offer a small portion first" and iv["quoteLang"] == "en"
    assert iv["license"] == context.CDC_LICENSE
    assert iv["url"] == "https://www.cdc.gov/x"
    assert cards["SYN-NM-01"]["mode"] == "full" and cards["SYN-NM-01"]["license"] == context.CDC_LICENSE
    paper = cards["SYN-CL-01"]
    assert paper["mode"] == "cite" and "quote" not in paper
    assert paper["org"] == "Kim A 외 (2019) · 합성 학술지"
    assert paper["url"] == "https://doi.org/10.0000/demo"
    cdc = cards["CDC-30M-SL-01"]
    assert (cdc["mode"], cdc["license"], cdc["quote"]) == ("full", context.CDC_LICENSE, "Says two words.")
    who = cards["WHO-09M-GM-09"]
    assert who["mode"] == "cite" and "quote" not in who and "license" not in who
    assert who["org"] == context.WHO_ORG and who["title"] == context.WHO_TITLE
    assert "url" not in cards["SYN-IV-02"]  # http 주소는 싣지 않는다
    assert "checkup:1" not in cards and "guide:x#1" not in cards
    if graded:
        assert iv["checkedAt"] == "2020-01-10" and paper["checkedAt"] == "2020-01-11"
    else:
        assert "checkedAt" not in iv


def test_source_terms_give_milestone_text_and_date(env):
    source_db(env, True)
    conn = sqlite3.connect(env["data"] / "evidence" / "ops_master_evidence.db")
    conn.execute(
        "CREATE TABLE source_terms (source_id TEXT, use_class TEXT, license_text TEXT, fetched_at TEXT)"
    )
    conn.execute("INSERT INTO source_terms VALUES ('CDC', '가', '합성 이용 문구', '2020-02-02')")
    conn.execute("INSERT INTO source_terms VALUES ('WHO', '논문', NULL, NULL)")
    conn.commit()
    conn.close()
    cards = context.source_cards(env["data"], REFS)
    assert cards["CDC-30M-SL-01"]["license"] == "합성 이용 문구"
    assert cards["CDC-30M-SL-01"]["checkedAt"] == "2020-02-02"
    assert cards["WHO-09M-GM-09"]["mode"] == "cite"


@pytest.mark.parametrize(("year", "mode"), [("2016", "link"), ("2017", "full")])
def test_who_without_grade_column_depends_on_year(env, year, mode):
    source_db(env, False)
    conn = sqlite3.connect(env["data"] / "evidence" / "ops_master_evidence.db")
    conn.execute(
        "UPDATE evidence_sources SET url = 'https://www.who.int/x', year = ? WHERE source_id = 'CDCPAGE'",
        (year,),
    )
    conn.commit()
    conn.close()
    assert context.source_cards(env["data"], ["SYN-IV-01"])["SYN-IV-01"]["mode"] == mode


UNNAMED = {"mode": "link", "status": "sealed", "org": "바깥 기관"}


def test_a_ref_without_an_org_stays_as_a_link(env):
    source_db(env, True)
    conn = sqlite3.connect(env["data"] / "evidence" / "ops_master_evidence.db")
    conn.execute(
        "UPDATE behavior_interventions SET source_id = 'NOWHERE' WHERE intervention_id = 'SYN-IV-01'"
    )
    conn.execute(
        "UPDATE evidence_sources SET url = NULL, doi = NULL, publisher_or_journal = NULL, "
        "authors = NULL, year = NULL WHERE source_id = 'PAPER'"
    )
    conn.commit()
    conn.close()
    cards = context.source_cards(env["data"], REFS)
    assert cards["SYN-IV-01"] == {"ref": "SYN-IV-01", **UNNAMED}
    assert cards["SYN-CL-01"] == {"ref": "SYN-CL-01", **UNNAMED}
    assert cards["SYN-NM-01"]["mode"] == "full"


def test_an_error_on_one_ref_keeps_the_others(env, monkeypatch):
    source_db(env, True)
    real = context._source_card

    def broken(conn, ref):
        if ref in ("SYN-IV-01", "checkup:1"):
            raise ValueError("synthetic")
        return real(conn, ref)

    monkeypatch.setattr(context, "_source_card", broken)
    cards = context.source_cards(env["data"], REFS)
    assert cards["SYN-IV-01"] == {"ref": "SYN-IV-01", **UNNAMED}
    assert cards["SYN-NM-01"]["mode"] == "full" and "checkup:1" not in cards


def test_long_quote_is_cut_at_a_space(env):
    source_db(env, True)
    conn = sqlite3.connect(env["data"] / "evidence" / "ops_master_evidence.db")
    conn.execute(
        "UPDATE behavior_interventions SET evidence_quote_en = ? WHERE intervention_id = 'SYN-IV-01'",
        ("word " * 100,),
    )
    conn.commit()
    conn.close()
    quote = context.source_cards(env["data"], ["SYN-IV-01"])["SYN-IV-01"]["quote"]
    assert len(quote) <= 300 and quote.endswith("word…")


def test_pack_carries_sources_and_survives_a_missing_db(env):
    source_db(env, True)
    out = pack(env)
    assert out["sources"]["SYN-IV-01"]["org"] == context.CDC_ORG
    (env["data"] / "evidence" / "ops_master_evidence.db").unlink()
    again = pack(env)
    assert again["sources"] == {} and "## A." in again["pack"]
