"""child_state.py 와 context.py 의 A-4 구역(T-K8) 시험. 합성 문장만 쓴다(테스트아이/2020)."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import child_state
import context
import fixture_builder
import pytest

HERE = Path(__file__).parent
TODAY = date(2020, 3, 6)
DEV_Q = "말이 또래만큼 느는지 궁금해요"
MS = [f"CDC-48M-LC-{n:02d}" for n in (1, 2, 3, 4)]


@pytest.fixture
def kenv(tmp_path: Path) -> dict[str, Path]:
    paths = fixture_builder.build(tmp_path, knowledge=True)
    return {
        "data": Path(paths["dataDir"]),
        "ingest": Path(paths["ingestRoot"]),
        "cache": tmp_path / "cache",
        "state": tmp_path / "state" / "child-state.json",
    }


def seen(ref: str, source: str = "어린이집", day: str = "2020-03-04", **over) -> dict:
    return {
        "item_ref": ref,
        "kind": "milestone",
        "state": "seen",
        "reason": None,
        "source": source,
        "via": "알림장",
        "near": True,
        "sentence": "테스트아이가 블록을 높이 쌓았어요.",
        "date": day,
        "prev_sentence": None,
        "prev_date": None,
        "first_seen": day,
        "last_seen": day,
        "count_30d": 2,
        "count_prev90d": 1,
        **over,
    }


def gone(ref: str, state: str = "absent", reason: str | None = None) -> dict:
    return {"item_ref": ref, "kind": "milestone", "state": state, "reason": reason, "source": None}


def write_state(env: dict[str, Path], rows: list, as_of: str = "2020-03-06", **doc) -> None:
    env["state"].parent.mkdir(exist_ok=True)
    body = {"format": 1, "asOf": as_of, "lastNoteDate": "2020-03-05", "rows": rows, **doc}
    env["state"].write_text(json.dumps(body, ensure_ascii=False), "utf-8")


def pack(env: dict[str, Path], q: str = DEV_Q, **kw) -> dict:
    kw.setdefault("today", TODAY)
    kw.setdefault("age_hint", 50)
    return context.build_pack(env["data"], env["ingest"], env["cache"], q, **kw)


def a4(out: dict) -> list[str]:
    lines = out["pack"].split("\n")
    start = next((i for i, line in enumerate(lines) if line.startswith("## A-4.")), None)
    if start is None:
        return []
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    return lines[start:end]


def meal(on: str = "2020-03-05", **values) -> dict:
    return {"type": "meal", "on": on, "values": values or {"came": "달래서 옴", "amount": "조금"}}


# ── 표 읽기 ──


def test_a1_seen_lines_have_date_author_place_and_sentence(kenv):
    write_state(
        kenv,
        [
            seen(MS[0], prev_sentence="테스트아이가 블록을 두 개 올렸어요.", prev_date="2020-01-20"),
            seen(MS[0], "부모", "2020-03-05", sentence="테스트아이가 그림책을 골랐어요."),
            gone(MS[1], "unclear", "no_words"),
        ],
    )
    body = a4(pack(kenv))
    text = "\n".join(body)
    assert f"- [ref: {MS[0]}] 합성 이정표 LC-01 · 기록에서 보임" in body
    assert "  - [2020-03-05][작성자: 부모][장소: 모름] 「테스트아이가 그림책을 골랐어요.」" in body
    assert "  - [2020-03-04][작성자: 교사][장소: 어린이집] 「테스트아이가 블록을 높이 쌓았어요.」" in body
    assert (
        "  - 전 문장 [2020-01-20][작성자: 교사][장소: 어린이집] 「테스트아이가 블록을 두 개 올렸어요.」"
        in body
    )
    assert "  (내부: 최근 30일 가운데 2일, 그 앞 90일 가운데 1일)" in body
    assert f"- [ref: {MS[1]}] 합성 이정표 LC-02 · 자동으로 가려내지 못함" in body
    assert not re.search(r"\d+\s*건", text)


def test_milestone_text_prefers_the_milestones_table(kenv):
    import sqlite3

    conn = sqlite3.connect(kenv["data"] / "evidence" / "ops_master_evidence.db")
    conn.execute("ALTER TABLE milestones ADD COLUMN milestone_ko TEXT")
    conn.execute("UPDATE milestones SET milestone_ko = '합성 우리말 글' WHERE evidence_id = ?", (MS[0],))
    conn.commit()
    conn.close()
    write_state(kenv, [gone(MS[0])])
    assert pack(kenv)["homeAsk"].startswith("「합성 우리말 글」: ")


def test_broken_rows_are_dropped_one_by_one(kenv):
    bad = [
        None,
        {"item_ref": MS[1], "state": "모름"},
        seen(MS[1], source="학교"),
        seen(MS[1], date="어제"),
        seen(MS[1], sentence=""),
        gone(MS[1], "unclear", "다른 까닭"),
    ]
    write_state(kenv, [*bad, seen(MS[0])])
    refs = context.REF_TAG.findall("\n".join(a4(pack(kenv))))
    assert refs == [MS[0]]


@pytest.mark.parametrize(
    ("raw", "code"),
    [
        (None, "missing"),
        ("{깨진", "broken"),
        ('{"format": 2, "asOf": "2020-03-06", "rows": []}', "broken"),
        ('{"format": 1, "asOf": "2020-03-07", "rows": []}', "broken"),
        ('{"format": 1, "asOf": "2020-03-06", "rows": 3}', "broken"),
        ('{"format": 1, "asOf": "2020-02-27", "rows": []}', "stale"),
    ],
)
def test_a16_unusable_state_still_gives_a_pack(kenv, raw, code):
    if raw is not None:
        kenv["state"].parent.mkdir()
        kenv["state"].write_text(raw, "utf-8")
    out = pack(kenv, "밥을 안 먹고 말이 또래만큼 느는지 궁금해요", family_logs=[meal()])
    assert out["stateNote"] == code
    assert "homeAsk" not in out
    text = "\n".join(a4(out))
    assert "달래니 저녁 식탁에 왔어요. 조금 먹었어요." in text
    assert "CDC-" not in text
    assert str(kenv["state"].parent) not in json.dumps(out, ensure_ascii=False)


def test_a16_seven_days_old_is_still_used(kenv):
    write_state(kenv, [seen(MS[0])], as_of=(TODAY - timedelta(days=child_state.STATE_MAX_DAYS)).isoformat())
    out = pack(kenv)
    assert "stateNote" not in out and MS[0] in "\n".join(a4(out))


def test_a16_cli_state_file_argument_and_environment(kenv, tmp_path: Path):
    write_state(kenv, [seen(MS[0])])
    moved = tmp_path / "elsewhere" / "ingest"
    moved.parent.mkdir()
    kenv["ingest"].rename(moved)
    base = [sys.executable, str(HERE / "context.py"), "--data-dir", str(kenv["data"])]
    base += ["--ingest-root", str(moved), "--cache-dir", str(kenv["cache"]), "--today", "2020-03-06"]
    clean = {k: v for k, v in os.environ.items() if k != "YJ_STATE_FILE"}

    def run(extra: list[str], env: dict[str, str]) -> dict:
        done = subprocess.run(
            [*base, *extra],
            input=json.dumps({"question": DEV_Q, "ageMonths": 50, "familyLogs": [meal()]}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
            env=env,
        )
        return json.loads(done.stdout)

    assert run([], clean)["stateNote"] == "missing"
    for out in (
        run(["--state-file", str(kenv["state"])], clean),
        run([], {**clean, "YJ_STATE_FILE": str(kenv["state"])}),
    ):
        assert "stateNote" not in out and MS[0] in out["refs"]


# ── 가족 기록 ──


def test_a11_every_value_becomes_the_fixed_sentence():
    cases = [
        ("meal", {"came": "바로 옴"}, "저녁에 부르니 식탁에 바로 왔어요."),
        ("meal", {"came": "달래서 옴"}, "달래니 저녁 식탁에 왔어요."),
        ("meal", {"came": "안 옴"}, "저녁 식탁에 오지 않았어요."),
        ("meal", {"amount": "많이"}, "많이 먹었어요."),
        ("meal", {"amount": "조금"}, "조금 먹었어요."),
        ("meal", {"amount": "안 먹음"}, "먹지 않았어요."),
        ("meal", {"tantrum_min": 10}, "10분쯤 떼를 썼어요."),
        ("meal", {"aggression": "물건 던짐"}, "물건을 던졌어요."),
        ("meal", {"aggression": "사람 때림"}, "사람을 때렸어요."),
        ("meal", {"snack_before": "조금"}, "먹기 전에 간식을 조금 먹었어요."),
        ("meal", {"snack_before": "많이"}, "먹기 전에 간식을 많이 먹었어요."),
        ("meal", {"sick": "O"}, "아픈 날이었어요."),
        ("meal", {"tantrum_min": 0}, ""),
        ("cry", {"trigger": "밴드", "minutes": 5}, "밴드 때문에 5분쯤 울었어요."),
        ("cry", {"trigger": "잠자리"}, "잠자리에서 울었어요."),
        ("cry", {"trigger": "식사", "minutes": 0}, "식사 때 울었어요."),
        ("cry", {"trigger": "분리", "place": "외출"}, "밖에서 헤어질 때 울었어요."),
        ("cry", {"place": "집"}, "울었어요."),
        ("cry", {"soothed_by": "안아줌"}, "울었어요. 안아 주니 그쳤어요."),
        ("cry", {"soothed_by": "주의 돌림"}, "울었어요. 다른 데로 관심을 돌리니 그쳤어요."),
        ("cry", {"soothed_by": "스스로"}, "울었어요. 스스로 그쳤어요."),
        ("skin_pick", {}, "손을 뜯었어요."),
        ("skin_pick", {"when": "영상"}, "영상을 볼 때 손을 뜯었어요."),
        ("skin_pick", {"when": "차"}, "차 안에서 손을 뜯었어요."),
        ("skin_pick", {"when": "잠자리"}, "잠자리에서 손을 뜯었어요."),
        ("skin_pick", {"hand_state": "거스러미"}, "손을 뜯었어요. 손에 거스러미가 있었어요."),
        ("skin_pick", {"hand_state": "건조"}, "손을 뜯었어요. 손이 건조했어요."),
        ("skin_pick", {"hand_state": "상처"}, "손을 뜯었어요. 손에 상처가 있었어요."),
        ("bandage_step", {"step": 0}, "밴드 연습 0번째 칸을 했어요."),
        ("bandage_step", {"step": 3, "result": "성공"}, "밴드 연습 3번째 칸을 했어요. 끝까지 했어요."),
        ("bandage_step", {"result": "한 칸 내림"}, "한 칸 쉬운 것으로 내렸어요."),
        ("bandage_step", {"result": "중단"}, "하다가 멈췄어요."),
    ]
    for kind, values, want in cases:
        got = child_state.family_sentence(kind, values)
        assert got == want, (kind, values)
        assert not child_state.BANNED.search(got)
    for kind in child_state.FAMILY:
        odd = {"came": "정상", "amount": 3, "trigger": "기타", "minutes": "5", "step": 9, "result": []}
        assert not child_state.BANNED.search(child_state.family_sentence(kind, odd))


def test_family_rows_windows_and_bad_records():
    day = lambda n: (TODAY - timedelta(days=n)).isoformat()  # noqa: E731
    logs = [
        meal(day(-1)),
        meal(day(0), came="바로 옴"),
        meal(day(0), came="안 옴"),
        meal(day(29)),
        meal(day(30), came="안 옴"),
        meal(day(119)),
        meal(day(120)),
        {"type": "cry", "on": "2020-03-01", "values": {"place": "외출"}},
        {"type": "mood", "on": "2020-03-01", "values": {}},
        {"type": "meal", "on": "2020-13-01", "values": {"came": "바로 옴"}},
        {"type": "meal", "on": "2020-03-01", "values": "x"},
        {"type": ["meal"], "on": "2020-03-01", "values": {}},
        None,
    ]
    rows = {r["item_ref"]: r for r in child_state.family_rows(logs, TODAY)}
    food = rows["topic:식사"]
    assert (food["source"], food["via"], food["near"]) == ("부모", "앱", True)
    assert (food["date"], food["sentence"]) == (day(0), "저녁에 부르니 식탁에 바로 왔어요.")
    assert (food["prev_date"], food["prev_sentence"]) == (day(30), "저녁 식탁에 오지 않았어요.")
    assert (food["count_30d"], food["count_prev90d"]) == (2, 2)
    assert rows["topic:울음"]["place"] == "모름"
    assert child_state.family_rows(None, TODAY) == []


def test_a12_home_and_daycare_side_by_side_and_no_word_for_the_missing_side(kenv):
    write_state(
        kenv,
        [seen("topic:식사", sentence="테스트아이가 점심에 당근을 남겼어요.", day="2020-03-04")],
    )
    q = "밥을 안 먹어요"
    both = a4(pack(kenv, q, family_logs=[meal()]))
    assert "- 식사 · 집과 어린이집" in both
    home = both.index(
        "  - [2020-03-05][작성자: 부모][장소: 집] 「달래니 저녁 식탁에 왔어요. 조금 먹었어요.」"
    )
    daycare = both.index(
        "  - [2020-03-04][작성자: 교사][장소: 어린이집] 「테스트아이가 점심에 당근을 남겼어요.」"
    )
    assert home < daycare
    for only in (a4(pack(kenv, q)), a4(pack(kenv, "울음이 잦아요", family_logs=[meal()]))):
        text = "\n".join(only)
        assert "집과 어린이집" not in text and "없" not in text
    write_state(kenv, [])
    only_home = "\n".join(a4(pack(kenv, q, family_logs=[meal()])))
    assert "- 식사\n" in only_home and "없" not in only_home


def test_at_most_two_topics(kenv):
    logs = [
        meal(),
        {"type": "cry", "on": "2020-03-05", "values": {"place": "집"}},
        {"type": "skin_pick", "on": "2020-03-05", "values": {}},
    ]
    text = "\n".join(a4(pack(kenv, "밥 먹다 울고 손톱을 뜯어요", family_logs=logs)))
    assert "- 식사" in text and "- 울음" in text and "- 손 뜯기" not in text


# ── 집에 묻는 한 줄 ──


@pytest.mark.parametrize(
    ("state", "reason", "words"),
    [
        ("absent", None, "알림장에는 이 모습이 안 적혀 있어요."),
        ("unclear", "no_words", "알림장에서 자동으로 찾을 수 없는 항목이에요."),
        ("unclear", "far", "비슷한 문장은 있지만 누구 이야기인지 자동으로 가리지 못했어요."),
        ("unclear", "held", "비슷한 문장은 있지만 자동으로 가리지 못했어요."),
    ],
)
def test_a13_one_item_with_its_own_wording(kenv, state, reason, words):
    write_state(kenv, [seen(MS[0]), gone(MS[1], state, reason)])
    assert pack(kenv)["homeAsk"] == f"「합성 이정표 LC-02」: {words} 집에서는 어떤가요?"
    write_state(kenv, [gone(MS[1], state, reason), gone(MS[2])])
    out = pack(kenv)
    assert out["homeAsk"].endswith("집에서는 어떤가요? 이렇게 확인하지 못한 모습이 더 있어요.")
    assert "LC-03」" not in out["homeAsk"] and len(out["homeAsk"]) <= 160


def test_a13_long_milestone_text_is_cut():
    items = [{"state": "absent", "reason": None, "label": "가" * 300}]
    got = child_state.home_ask(items, ["language"], DEV_Q, None)
    assert got is not None and len(got) == 160 and "…」: " in got


@pytest.mark.parametrize(
    "question", ["떼를 자주 써요 말이 느려요", "밥을 안 먹고 말이 느려요", "친구를 때려요"]
)
def test_a13_behaviour_questions_do_not_ask_back(kenv, question):
    write_state(kenv, [gone(r) for r in [*MS, *[f"CDC-48M-SE-{n:02d}" for n in (1, 2, 3, 5, 6)]]])
    out = pack(kenv, question)
    assert "CDC-48M-" in "\n".join(a4(out))
    assert "homeAsk" not in out


def test_a13_asks_decide_when_the_expansion_has_them(kenv):
    write_state(kenv, [gone(r) for r in [*MS, *[f"CDC-48M-SE-{n:02d}" for n in (1, 2, 3, 5, 6)]]])
    assert "homeAsk" in pack(kenv, DEV_Q)
    assert "homeAsk" not in pack(kenv, DEV_Q, expansion={"asks": ["이 나이에 흔한가"]})
    assert "homeAsk" in pack(kenv, "친구를 때려요", expansion={"asks": ["또래 발달은 어떤가"]})
    assert "homeAsk" in pack(kenv, DEV_Q, expansion={"asks": []})


def test_a13_no_ask_without_state_or_with_care(kenv):
    assert "homeAsk" not in pack(kenv)
    write_state(kenv, [gone(MS[0])])
    out = pack(kenv, "아직 문장으로 말을 못 해요")
    assert out["care"] and "homeAsk" not in out


def test_a3_no_verdict_words_in_section_or_ask(kenv):
    write_state(
        kenv,
        [
            seen(MS[0], sentence="테스트아이가 정상이라고 적었어요."),
            seen(MS[1], prev_sentence="아직 못 함.", prev_date="2020-01-20"),
            gone(MS[2]),
        ],
    )
    out = pack(kenv)
    text = "\n".join(a4(out)) + out["homeAsk"]
    assert not re.search(r"못\s*함|지연|정상", text)
    # 보일 문장이 없는 「보임」 항목은 통째로 빼고, 묻지도 않는다
    assert MS[0] not in text and MS[1] in text and "LC-01」" not in out["homeAsk"]


# ── 상담 안내 ──


@pytest.mark.parametrize(
    ("age", "care"),
    [
        (48, ["소아과", "K-DST", "K-SIED"]),
        (10, ["소아과", "K-DST"]),
        (71, ["소아과", "K-DST", "K-SIED"]),
        (72, ["소아과"]),
        (80, ["소아과"]),
    ],
)
def test_a14_tools_by_age(kenv, age, care):
    out = pack(kenv, "아직 문장으로 말을 못 해요", age_hint=age)
    assert out["care"] == care and out["careNow"] is True
    text = "\n".join(a4(out))
    assert "상담 안내(꼭 반영)" in text
    assert [n for n in ("K-DST", "K-SIED") if n in text] == care[1:]
    assert "http" not in text


def test_a14_lost_skill_without_milestones(kenv):
    out = pack(kenv, "하던 말을 안 해요", age_hint=80)
    assert out["care"] == ["소아과"]
    assert a4(out) == [a4(out)[0], child_state.CARE_LINE]


@pytest.mark.parametrize(
    ("turn", "now"),
    [("집에서도 아직 못 해요", True), ("집에서도 안 보여요", True), ("고마워요", False)],
)
def test_a14_followups(kenv, turn, now):
    q = f"{turn}{child_state.FOLLOWUP_MARK}아직 말이 또래만큼 늘지 않아요"
    out = pack(kenv, q)
    assert out["care"] == ["소아과", "K-DST", "K-SIED"]
    assert out["careNow"] is now


def test_a14_followup_home_too_without_earlier_concern(kenv):
    q = f"집에서도 안 보여요{child_state.FOLLOWUP_MARK}{DEV_Q}"
    out = pack(kenv, q)
    assert out["careNow"] is True
    assert "care" not in pack(kenv, f"고마워요{child_state.FOLLOWUP_MARK}{DEV_Q}")


def test_no_section_when_there_is_nothing_to_show(kenv):
    out = pack(kenv, "zzzz qqqq")
    assert "## A-4." not in out["pack"] and "care" not in out


# ── 조산 ──


def test_a15_weeks_change_the_milestones_but_not_the_tool_age(kenv):
    write_state(kenv, [seen("CDC-36M-LC-01"), seen(MS[0])])
    q = "아직 말이 또래만큼 늘지 않아요"
    early = pack(kenv, q, age_hint=49, gestation_weeks=32)
    plain = pack(kenv, q, age_hint=49, gestation_weeks=context.parse_weeks(""))
    assert context.REF_TAG.findall("\n".join(a4(early))) == ["CDC-36M-LC-01"]
    assert context.REF_TAG.findall("\n".join(a4(plain))) == [MS[0]]
    assert early["care"] == plain["care"] == ["소아과", "K-DST", "K-SIED"]
    # 72개월은 교정하면 70개월 점검표지만, 상담 도구는 실제 나이로 고른다
    assert pack(kenv, q, age_hint=72, gestation_weeks=32)["care"] == ["소아과"]


# ── 예산과 ref ──


def test_a18_section_refs_survive_the_budget(kenv):
    write_state(kenv, [seen(r) for r in MS] + [seen("topic:식사")])
    q = "말이 또래만큼 느는지, 밥은 왜 안 먹는지 궁금해요"
    full = pack(kenv, q)
    tight = pack(kenv, q, max_tokens=200)
    assert tight["pack"].count("[ref:") < full["pack"].count("[ref:")
    for out in (full, tight):
        shown = context.REF_TAG.findall("\n".join(a4(out)))
        assert shown and set(shown) <= set(out["refs"])
        assert set(context.REF_TAG.findall(out["pack"])) == set(out["refs"])
        assert not [r for r in out["refs"] if r.startswith("topic:")]


def test_section_drops_items_from_the_end_but_keeps_care(kenv):
    long = "가" * 130
    write_state(kenv, [seen(r, sentence=long, prev_sentence=long, prev_date="2020-01-20") for r in MS])
    out = pack(kenv, "아직 말이 또래만큼 늘지 않아요")
    body = a4(out)
    assert context.est_tokens("\n".join(body)) <= child_state.SECTION_TOKENS
    shown = context.REF_TAG.findall("\n".join(body))
    assert shown == MS[: len(shown)] and 0 < len(shown) < len(MS)
    assert child_state.CARE_LINE in body
