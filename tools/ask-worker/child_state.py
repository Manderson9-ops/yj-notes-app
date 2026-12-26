"""상태 정리 표(T-K8): 밤에 만든 표와 가족 기록으로 답 재료의 A-4 구역·집에 묻는 한 줄·상담 안내를 만든다.

언어 모델을 쓰지 않고, 파일을 쓰지 않는다. 문장은 적힌 그대로 보이고 해냈다·못 한다고 말하지 않는다.
표 파일에는 알림장 문장이 들어 있으므로 내용은 로그·오류에 싣지 않는다.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import date
from pathlib import Path

STATE_MAX_DAYS = 7  # 이보다 낡은 표는 쓰지 않는다
SECTION_TOKENS = 1_200
MILESTONE_MAX = 8
TOPIC_MAX = 2
HOME_ASK_MAX = 160
RECENT_DAYS = 30
WINDOW_DAYS = 120  # 최근 30일 + 그 앞 90일
FOLLOWUP_MARK = "\n(처음 질문) "  # followup.ts 의 expansionText

BANNED = re.compile(
    r"못\s*함|정상|지연|장애|자폐|adhd|문제\s*아|진단|이상(?:하|해|한|함|이\s*있|\s*행동|\s*증상|\s*소견|\s*징후|\s*반응)",
    re.I,
)
# 아직 못 한다는 말. 「아직」만으로는 켜지 않고(「아직 친구를 때려요」), 「못하게 하면」은 금지하는 말이라 뺀다
CONCERN = re.compile(
    r"아직(?=.{0,20}(?:(?<!불)안|못|없|몰|않|늦|단어만))"
    r"|못\s*(?:해|하(?!게\s*(?:하|해|했))|했)|할\s*줄\s*몰|안\s*(?:해요|하려)"
)
# 하던 것을 못 하게 됐다는 말. skill_loss 낱말(참고 자료 고르기용)은 넓어서(「잃」「하던」「못하게」) 상담 안내는 이 꼴만 본다
LOST_SKILL = re.compile(
    r"퇴행"
    r"|하던(?!\s*(?:중|도중|때)).{0,12}(?:안(?:\s+|\s*(?=해|하|보))|못(?!\s*하게\s*(?:하|해|했))|잃(?!어\s*버))"
    r"|할\s*줄\s*(?:알던|알았).{0,14}(?:안\s|못|잃|잊|까먹)"
    r"|(?:말|단어|눈\s*맞춤|기술)(?:을|를|이|은|도)?\s*(?:자꾸\s*|다\s*|점점\s*)?(?:잃|없어졌)"
    r"|(?:못|안)\s*하게\s*(?:됐|되었|돼\s*버)"
    r"|예전(?:엔|에는|에).{0,20}했는데.{0,20}(?:안\s|못)"
)
# 발달 질문일 때만 더 넓게 본다(「못 알아들어요」「말 안 해」「말이 늦어요」)
DEV_CONCERN = re.compile(
    r"(?<![연잘])못(?!지\s*않|\s*하게\s*(?:하|해|했))\s*[가-힣]|안\s*해"
    r"|(?:말|발달|걸음|또래보다).{0,12}(?:늦|느려|느린)"
)
# 집에 되물은 것에 아니라고 답한 말. 「문제없이」「걱정 없이」「안정적으로」는 잘한다는 답이다
HOME_TOO = re.compile(
    r"집에서(?:도|는)?.{0,12}?(?:안\s*(?:보(?!관)|해|하)|못\s*(?:해|하(?!게\s*(?:하|해|했))|봤)"
    r"|(?:본|한)\s*적(?:이|은|도)?\s*(?:전혀\s*|거의\s*)?없)"
    r"|^\s*(?:아니(?:요|오)?[,.\s]*)?(?:전혀\s*|아직\s*)?안\s*(?:보여|보이)"
)
# 후속 글에서 부모가 방법을 아직 안 써 봤다고 하는 말(아이가 못 한다는 말이 아니다)
PARENT_TRY = re.compile(r"(?:안|못)\s*해\s*(?:봤|보았)|해\s*볼\s*게|알려\s*(?:준|주신|주셨)")
CLAUSE_END = re.compile(r"[.!?,\n]|는데|지만")
# 질문 풀기가 실패했을 때, 주제 사전만으로는 발달 질문처럼 보이는 행동 질문을 거른다
NOT_DEVELOPMENT = re.compile(
    r"때(?:리|려|렸|림)|깨[물무]|던[지져졌]|밀[치쳐쳤]|꼬집|떼\s*[를쓰써썼]|뱉|안\s*먹|뺏|빼앗|할퀴|괴롭"
    # 「친구를 물어요」. 「선생님께 물어봐요」는 아니다
    r"|(?:친구|동생|아이|사람)(?:를|을)\s*(?:자꾸\s*|또\s*)?(?:물어(?!\s*(?:보|봐|봤|본|볼))|물었|물려|물고)"
)
DEVELOPMENT = frozenset({"language", "gross_motor", "fine_motor", "cognition", "letters_numbers", "peer"})
NOT_WITH_DEVELOPMENT = frozenset({"tantrum", "feeding", "sleep", "aggression", "toileting", "separation"})
ASK_DEVELOPMENT = "또래 발달은 어떤가"

# (표의 항목 이름, 주제 판정, 질문 낱말)
TOPIC_RULES = (
    ("식사", ("feeding",), re.compile(r"밥|식사|먹|편식|간식")),
    (
        "울음",
        ("tantrum", "separation"),
        re.compile(r"울어|울고|울음|울었|우는|눈물|(?<![가-힣])(?:운다|우네|울\s*때|울면)"),
    ),
    ("손 뜯기", (), re.compile(r"손톱|손가락|손(?:을|은|도)?(?:\s.{0,6})?뜯")),
    ("밴드 연습", (), re.compile(r"밴드")),
)

STATE_LABEL = {"seen": "기록에서 보임", "absent": "기록 없음", "unclear": "자동으로 가려내지 못함"}
HOME_ASK = {
    "absent": "알림장에는 이 모습이 안 적혀 있어요. 집에서는 어떤가요?",
    "no_words": "알림장에서 자동으로 찾을 수 없는 항목이에요. 집에서는 어떤가요?",
    "far": "비슷한 문장은 있지만 누구 이야기인지 자동으로 가리지 못했어요. 집에서는 어떤가요?",
    "held": "비슷한 문장은 있지만 자동으로 가리지 못했어요. 집에서는 어떤가요?",
}
HOME_ASK_MORE = " 이렇게 확인하지 못한 모습이 더 있어요."
CARE_LINE = "- 상담 안내(꼭 반영): 판정하지 않고 소아과에 상의하도록 말해요"
# 나이(월, 끝 포함)에 맞는 도구. 출처:
# K-DST https://i-nuri.go.kr/parents/board/view.do?board_idx=5326&manage_idx=52&menu_idx=11
# K-SIED https://www.xn--vb0b95ij3kspcfxd.org/
CARE_TOOLS = (
    ("K-DST", 9, 71, "영유아 건강검진에서 여섯 번 무료로 받아요"),
    ("K-SIED", 12, 71, "부모가 온라인에서 무료로 해요"),
)


# ───────────────────────── 표 읽기 ─────────────────────────


def _day(value: object) -> date | None:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _text(value: object) -> str:
    """한 줄로. 대괄호 표지처럼 보이는 것은 괄호로 바꾼다(ref·작성자 표지를 흉내 내지 않게)."""
    if not isinstance(value, str):
        return ""
    value = value.encode("utf-8", "ignore").decode("utf-8")  # 짝 없는 서로게이트는 출력에서 죽는다
    return re.sub(r"\s+", " ", value).replace("[", "(").replace("]", ")").strip()


def _count(value: object) -> int:
    return value if type(value) is int and value >= 0 else 0


def _row(raw: object, as_of: date) -> dict | None:
    """칸이 틀린 줄은 None(그 줄만 버린다)."""
    if not isinstance(raw, dict):
        return None
    ref, state = raw.get("item_ref"), raw.get("state")
    if not isinstance(ref, str) or not ref or not isinstance(state, str) or state not in STATE_LABEL:
        return None
    row: dict = {"item_ref": ref, "state": state, "reason": None, "source": None, "via": "알림장"}
    if state == "unclear":
        if raw.get("reason") not in ("no_words", "far", "held"):
            return None
        row["reason"] = raw["reason"]
    if state != "seen":
        return row
    sentence, day = _text(raw.get("sentence")), _day(raw.get("date"))
    if raw.get("source") not in ("어린이집", "부모") or not sentence or day is None or day > as_of:
        return None
    prev, prev_day = _text(raw.get("prev_sentence")), _day(raw.get("prev_date"))
    if prev_day is not None and prev_day > day:
        prev_day = None
    row.update(
        source=raw["source"],
        sentence=sentence,
        date=day.isoformat(),
        prev_sentence=prev if prev and prev_day else None,
        prev_date=prev_day.isoformat() if prev and prev_day else None,
        count_30d=_count(raw.get("count_30d")),
        count_prev90d=_count(raw.get("count_prev90d")),
    )
    return row


def load_state(path: Path, today: date) -> tuple[list[dict] | None, str | None]:
    """(표의 줄, 까닭 코드). 못 쓰면 줄이 None 이고 코드는 missing·broken·stale."""
    try:
        data = path.read_bytes()  # 한 번에 읽는다(바뀌는 중이면 옛 표나 새 표 가운데 하나)
    except FileNotFoundError:
        return None, "missing"
    except OSError:
        return None, "broken"
    try:
        doc = json.loads(data.decode("utf-8"))
        as_of = _day(doc["asOf"])
        if type(doc["format"]) is not int or doc["format"] != 1 or as_of is None or as_of > today:
            return None, "broken"
        rows = doc["rows"]
        if not isinstance(rows, list):
            return None, "broken"
    except (ValueError, TypeError, KeyError, RecursionError):
        return None, "broken"
    if (today - as_of).days > STATE_MAX_DAYS:
        return None, "stale"
    try:
        return [r for r in (_row(raw, as_of) for raw in rows) if r], None
    except Exception:  # 예상 못 한 모양이어도 답 재료는 표 없이 만든다
        return None, "broken"


# ───────────────────────── 가족 기록 ─────────────────────────


def _minutes(values: dict, key: str) -> int:
    v = values.get(key)
    return v if type(v) is int and 1 <= v <= 120 else 0


def _pick(values: dict, key: str, table: dict[str, str]) -> str:
    v = values.get(key)
    return table.get(v, "") if isinstance(v, str) else ""


def _meal(v: dict) -> list[str]:
    n = _minutes(v, "tantrum_min")
    snack = _pick(v, "snack_before", {"조금": "조금", "많이": "많이"})
    return [
        _pick(
            v,
            "came",
            {
                "바로 옴": "저녁에 부르니 식탁에 바로 왔어요.",
                "달래서 옴": "달래니 저녁 식탁에 왔어요.",
                "안 옴": "저녁 식탁에 오지 않았어요.",
            },
        ),
        _pick(
            v,
            "amount",
            {"많이": "많이 먹었어요.", "조금": "조금 먹었어요.", "안 먹음": "먹지 않았어요."},
        ),
        f"{n}분쯤 떼를 썼어요." if n else "",
        _pick(v, "aggression", {"물건 던짐": "물건을 던졌어요.", "사람 때림": "사람을 때렸어요."}),
        f"먹기 전에 간식을 {snack} 먹었어요." if snack else "",
        _pick(v, "sick", {"O": "아픈 날이었어요."}),
    ]


def _cry(v: dict) -> list[str]:
    n = _minutes(v, "minutes")
    lead = _pick(v, "place", {"외출": "밖에서 "}) + _pick(
        v,
        "trigger",
        {"밴드": "밴드 때문에 ", "잠자리": "잠자리에서 ", "식사": "식사 때 ", "분리": "헤어질 때 "},
    )
    return [
        lead + (f"{n}분쯤 울었어요." if n else "울었어요."),
        _pick(
            v,
            "soothed_by",
            {
                "안아줌": "안아 주니 그쳤어요.",
                "주의 돌림": "다른 데로 관심을 돌리니 그쳤어요.",
                "스스로": "스스로 그쳤어요.",
            },
        ),
    ]


def _skin(v: dict) -> list[str]:
    lead = _pick(v, "when", {"영상": "영상을 볼 때 ", "차": "차 안에서 ", "잠자리": "잠자리에서 "})
    return [
        lead + "손을 뜯었어요.",
        _pick(
            v,
            "hand_state",
            {
                "거스러미": "손에 거스러미가 있었어요.",
                "건조": "손이 건조했어요.",
                "상처": "손에 상처가 있었어요.",
            },
        ),
    ]


def _band(v: dict) -> list[str]:
    step = v.get("step")
    return [
        f"밴드 연습 {step}번째 칸을 했어요." if type(step) is int and 0 <= step <= 5 else "",
        _pick(
            v,
            "result",
            {
                "성공": "끝까지 했어요.",
                "한 칸 내림": "한 칸 쉬운 것으로 내렸어요.",
                "중단": "하다가 멈췄어요.",
            },
        ),
    ]


FAMILY: dict[str, tuple[str, Callable[[dict], list[str]]]] = {
    "meal": ("식사", _meal),
    "cry": ("울음", _cry),
    "skin_pick": ("손 뜯기", _skin),
    "bandage_step": ("밴드 연습", _band),
}


def family_sentence(kind: str, values: dict) -> str:
    """기록 한 건의 문장. 쓸 칸이 없으면 빈 글."""
    return " ".join(p for p in FAMILY[kind][1](values) if p)


def family_rows(logs: object, today: date) -> list[dict]:
    """가족 기록(서버 응답의 items, 최신 순) → 주제마다 한 줄. 이름 조건은 쓰지 않는다."""
    found: dict[str, list[tuple[date, str, str]]] = {}
    for log in logs if isinstance(logs, list) else []:
        if not isinstance(log, dict):
            continue
        kind, day, values = log.get("type"), _day(log.get("on")), log.get("values")
        if not isinstance(kind, str) or kind not in FAMILY or not isinstance(values, dict):
            continue
        if day is None or day > today:
            continue
        sentence = family_sentence(kind, values)
        if not sentence:
            continue
        # 외출 울음은 집에서 있었던 일이 아니다
        place = "모름" if kind == "cry" and values.get("place") == "외출" else "집"
        found.setdefault(FAMILY[kind][0], []).append((day, sentence, place))
    out: list[dict] = []
    for topic, entries in found.items():
        first: dict[date, tuple[str, str]] = {}
        for day, sentence, place in entries:
            first.setdefault(day, (sentence, place))  # 하루에 여럿이면 앞 것
        days = sorted(first, reverse=True)
        ago = {d: (today - d).days for d in days}
        latest = days[0]
        prev = None
        if ago[latest] < RECENT_DAYS:
            prev = next((d for d in days if RECENT_DAYS <= ago[d] < WINDOW_DAYS), None)
        out.append(
            {
                "item_ref": f"topic:{topic}",
                "kind": "topic",
                "state": "seen",
                "reason": None,
                "source": "부모",
                "via": "앱",
                "near": True,
                "sentence": first[latest][0],
                "place": first[latest][1],
                "date": latest.isoformat(),
                "prev_sentence": first[prev][0] if prev else None,
                "prev_place": first[prev][1] if prev else None,
                "prev_date": prev.isoformat() if prev else None,
                "first_seen": days[-1].isoformat(),
                "last_seen": latest.isoformat(),
                "count_30d": sum(ago[d] < RECENT_DAYS for d in days),
                "count_prev90d": sum(RECENT_DAYS <= ago[d] < WINDOW_DAYS for d in days),
            }
        )
    return out


# ───────────────────────── 고르기와 글 ─────────────────────────


def this_turn(question: str) -> tuple[str, bool]:
    """(이번 글, 후속 글인가)."""
    head, mark, _origin = question.partition(FOLLOWUP_MARK)
    return head, bool(mark)


def is_development(topics: list[str]) -> bool:
    got = set(topics)
    return bool(got & DEVELOPMENT) and not got & NOT_WITH_DEVELOPMENT


def _concern(text: str, development: bool) -> bool:
    return bool(CONCERN.search(text) or LOST_SKILL.search(text) or (development and DEV_CONCERN.search(text)))


def care_for(
    topics: list[str], question: str, has_milestone: bool, age: int | None, asks: object = None
) -> tuple[list[str], bool]:
    """(답에 있어야 할 낱말, 이번 답에서 꼭 요구하는가)."""
    turn, followup = this_turn(question)
    if followup:  # 부모의 시도를 말하는 마디는 아이 이야기로 세지 않는다
        kept = "\n".join(c for c in CLAUSE_END.split(turn) if not PARENT_TRY.search(c))
        question = kept + FOLLOWUP_MARK + question.partition(FOLLOWUP_MARK)[2]
        turn = kept
    development = is_development(topics)
    concern_applies = has_milestone or development
    skill = "skill_loss" in topics
    # 집에 되묻는 조건(home_ask)과 맞춘다: asks 에 있으면 식사 같은 주제가 섞여도 발달 질문이다
    asked = isinstance(asks, list) and ASK_DEVELOPMENT in asks
    home_too = followup and (development or asked) and bool(HOME_TOO.search(turn))
    lost = skill and bool(LOST_SKILL.search(question))
    if not (lost or home_too or (concern_applies and _concern(question, development))):
        return [], False
    now = (
        not followup
        or home_too
        or (concern_applies and _concern(turn, development))
        or (skill and bool(LOST_SKILL.search(turn)))
    )
    care = ["소아과"]
    if age is not None:
        care += [name for name, low, high, _say in CARE_TOOLS if low <= age <= high]
    return care, now


def home_ask(items: list[dict], topics: list[str], question: str, asks: object) -> str | None:
    """고른 이정표 가운데 「기록에서 보임」이 아닌 첫 항목 하나를 집에 묻는 글."""
    turn, followup = this_turn(question)
    if followup:  # 앞 답에서 이미 물었거나 가족이 답하는 중이다
        return None
    if isinstance(asks, list) and asks:
        if ASK_DEVELOPMENT not in asks:
            return None
    elif not is_development(topics) or NOT_DEVELOPMENT.search(turn):
        return None
    unseen = [i for i in items if i["state"] != "seen"]
    if not unseen:
        return None
    first = unseen[0]
    body = HOME_ASK[first["reason"] or first["state"]]
    tail = HOME_ASK_MORE if len(unseen) > 1 else ""
    room = HOME_ASK_MAX - len(f"「」: {body}{tail}")
    label = first["label"] if len(first["label"]) <= room else first["label"][: room - 1] + "…"
    text = f"「{label}」: {body}{tail}"
    return None if BANNED.search(text) else text


def _meta(row: dict, place_key: str) -> tuple[str, str]:
    if row["source"] == "어린이집":
        return "교사", "어린이집"
    return "부모", (row.get(place_key) or "모름") if row["via"] == "앱" else "모름"


def _clean_rows(rows: list[dict]) -> list[dict]:
    """금지어가 든 문장은 한 번 더 거른다. 최근 문장이 먼저."""
    out: list[dict] = []
    for r in rows:
        if r["state"] != "seen" or BANNED.search(r["sentence"]):
            continue
        if r.get("prev_sentence") and BANNED.search(r["prev_sentence"]):
            r = {**r, "prev_sentence": None, "prev_date": None}
        out.append(r)
    return sorted(out, key=lambda r: r["date"], reverse=True)


def _row_lines(row: dict) -> list[str]:
    who, where = _meta(row, "place")
    out = [f"  - [{row['date']}][작성자: {who}][장소: {where}] 「{row['sentence']}」"]
    if row.get("prev_sentence"):
        who, where = _meta(row, "prev_place")
        out.append(
            f"  - 전 문장 [{row['prev_date']}][작성자: {who}][장소: {where}] 「{row['prev_sentence']}」"
        )
    out.append(
        f"  (내부: 최근 {RECENT_DAYS}일 가운데 {row['count_30d']}일, "
        f"그 앞 90일 가운데 {row['count_prev90d']}일)"
    )
    return out


def render(
    rows: list[dict],
    logs_rows: list[dict],
    refs: list[str],
    labels: dict[str, str],
    topics: list[str],
    question: str,
    care: list[str],
    estimate: Callable[[str], int],
) -> tuple[str, list[str], list[dict]]:
    """(A-4 구역 글, 구역에 남은 이정표 ref, 고른 이정표 항목).

    `rows` 는 밤에 만든 표(못 쓰면 빈 목록), `logs_rows` 는 가족 기록 줄, `refs` 는 B-4 에 실린 이정표."""
    by_item: dict[str, list[dict]] = {}
    for r in [*rows, *logs_rows]:
        by_item.setdefault(r["item_ref"], []).append(r)

    blocks: list[tuple[str, list[str]]] = []
    items: list[dict] = []
    for ref in refs[:MILESTONE_MAX]:
        got = by_item.get(ref)
        label = labels.get(ref, "")
        if not got or not label or BANNED.search(label):
            continue
        seen = any(r["state"] == "seen" for r in got)
        state = "seen" if seen else got[0]["state"]
        shown = _clean_rows(got)
        if seen and not shown:
            continue  # 보일 문장이 없으면 「보임」도 「안 보임」도 말하지 않는다
        items.append({"state": state, "reason": None if seen else got[0]["reason"], "label": label})
        lines = [f"- [ref: {ref}] {label} · {STATE_LABEL[state]}"]
        for r in shown:
            lines += _row_lines(r)
        blocks.append((ref, lines))

    picked = 0
    for name, domains, words in TOPIC_RULES:
        if picked >= TOPIC_MAX:
            break
        if not (set(domains) & set(topics) or words.search(question)):
            continue
        shown = _clean_rows(by_item.get(f"topic:{name}", []))
        if not shown:
            continue
        picked += 1
        places = {_meta(r, "place")[1] for r in shown}
        both = " · 집과 어린이집" if {"집", "어린이집"} <= places else ""
        lines = [f"- {name}{both}"]
        for r in shown:
            lines += _row_lines(r)
        blocks.append(("", lines))

    tail: list[str] = []
    if care:
        tail = [CARE_LINE]
        tail += [f"  - {name}: {say}" for name, _lo, _hi, say in CARE_TOOLS if name in care]

    def text() -> str:
        body = [line for _ref, lines in blocks for line in lines]
        if not body and not tail:
            return ""
        return "\n".join(["## A-4. 상태 정리 (판정이 아니라 적힌 문장이에요)", *body, *tail])

    while blocks and estimate(text()) > SECTION_TOKENS:
        blocks.pop()
    return text(), [ref for ref, _lines in blocks if ref], items
