"""pdf_text.py 테스트 — 시험 코드가 만든 합성 PDF 만 쓴다."""

from __future__ import annotations

import subprocess
import sys
import zlib
from pathlib import Path

import pytest

SCRIPT = Path(__file__).with_name("pdf_text.py")
SENTENCE = "아이가 잠들기 전에는 같은 순서로 조용히 준비하면 도움이 될 수 있어요."


def _stream(body: str) -> bytes:
    data = zlib.compress(body.encode("latin-1"))
    head = f"<< /Filter /FlateDecode /Length {len(data)} >>\nstream\n".encode("latin-1")
    return head + data + b"\nendstream"


def make_pdf(pages: list[str], encrypted: bool = False) -> bytes:
    chars = sorted({c for p in pages for c in p})
    codes = {c: i + 1 for i, c in enumerate(chars)}
    table = "\n".join(f"<{codes[c]:04X}> <{ord(c):04X}>" for c in chars)
    objs: list[bytes] = [
        b"<< /Type /Font /Subtype /Type0 /ToUnicode 2 0 R >>",
        _stream(f"{len(chars)} beginbfchar\n{table}\nendbfchar"),
    ]
    for p in pages:
        hexed = "".join(f"{codes[c]:04X}" for c in p)
        n = len(objs) + 1
        objs.append(
            f"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents {n + 1} 0 R >>".encode()
        )
        objs.append(_stream(f"BT /F1 12 Tf <{hexed}> Tj ET"))
    body = b"".join(f"{i + 1} 0 obj\n".encode() + o + b"\nendobj\n" for i, o in enumerate(objs))
    trailer = b"trailer\n<< /Encrypt 9 0 R >>\n" if encrypted else b"trailer\n<< >>\n"
    return b"%PDF-1.7\n" + body + trailer + b"%%EOF\n"


def run(data: bytes) -> str:
    r = subprocess.run([sys.executable, "-I", str(SCRIPT)], input=data, capture_output=True, check=True)
    return r.stdout.decode("utf-8")


def test_korean_sentences_one_line_per_page() -> None:
    assert (
        run(make_pdf([SENTENCE, "둘째 쪽의 합성 문장이에요."])) == f"{SENTENCE}\n둘째 쪽의 합성 문장이에요."
    )


def test_encrypted_empty_and_broken_are_empty() -> None:
    assert run(make_pdf([SENTENCE], encrypted=True)) == ""
    assert run(b"") == ""
    assert run(b"%PDF-1.7\nbroken 1 0 obj") == ""
    assert run(b"not a pdf") == ""


def assemble(objs: list[bytes]) -> bytes:
    body = b"".join(f"{i + 1} 0 obj\n".encode() + o + b"\nendobj\n" for i, o in enumerate(objs))
    return b"%PDF-1.7\n" + body + b"trailer\n<< >>\n%%EOF\n"


def font_objs(table: str, kind: str = "beginbfchar", end: str = "endbfchar") -> list[bytes]:
    return [
        b"<< /Type /Font /Subtype /Type0 /ToUnicode 2 0 R >>",
        _stream(f"1 {kind}\n{table}\n{end}"),
    ]


def test_resources_inherited_from_parent() -> None:
    objs = [
        *font_objs("<0001> <AC00>\n<0002> <B098>"),
        b"<< /Type /Pages /Resources << /Font << /F1 1 0 R >> >> >>",
        b"<< /Type /Page /Parent 3 0 R /Contents 5 0 R >>",
        _stream("BT /F1 12 Tf <00010002> Tj ET"),
    ]
    assert run(assemble(objs)) == "가나"


def test_unknown_font_is_dropped_and_control_chars_become_spaces() -> None:
    objs = [
        *font_objs("<0001> <AC00>\n<0002> <0000>"),
        b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>",
        _stream("BT /F9 12 Tf <00010002> Tj /F1 12 Tf <00010002> Tj ET"),
    ]
    assert run(assemble(objs)) == "가"


def test_bad_cmap_entries_are_skipped() -> None:
    page = [
        b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>",
        _stream("BT /F1 12 Tf <00010002> Tj ET"),
    ]
    odd = font_objs("<0001> <AC0>\n<0002> <B098>")
    assert run(assemble(odd + page)) == "나"
    over = font_objs("<0000> <FFFF> <FFFF>\n<0002> <0002> <B098>", "beginbfrange", "endbfrange")
    assert run(assemble(over + page)) == "나"


def one_byte_page(body: str, font: str = "/Encoding /WinAnsiEncoding") -> bytes:
    return assemble(
        [
            f"<< /Type /Font /Subtype /TrueType {font} >>".encode("latin-1"),
            b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 3 0 R >>",
            _stream(f"BT /F1 12 Tf {body} ET"),
        ]
    )


def test_winansi_quotes_and_dashes_without_tounicode() -> None:
    body = "(Don\x92t let your child\x97who is tired\x97cry; \x93ok\x94 \\222) Tj"
    assert run(one_byte_page(body)) == "Don’t let your child—who is tired—cry; “ok” ’"


def test_mac_roman_and_unreadable_bytes_do_not_join_words() -> None:
    assert run(one_byte_page("(it\xd5s) Tj", "/Encoding /MacRomanEncoding")) == "it’s"
    indirect = one_byte_page("(it\xd5s) Tj", "/Encoding << /BaseEncoding /MacRomanEncoding >>")
    assert run(indirect) == "it’s"
    assert run(one_byte_page("(one\x81two\x01three) Tj")) == "one two three"


def test_a_glyph_missing_from_the_table_becomes_a_space() -> None:
    objs = [
        *font_objs("<0001> <AC00>\n<0002> <B098>"),
        b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>",
        _stream("BT /F1 12 Tf <000100090002> Tj ET"),
    ]
    assert run(assemble(objs)) == "가 나"


def test_image_bytes_that_contain_ei_do_not_hide_later_text() -> None:
    assert run(one_byte_page("(a) Tj BI /W 1 ID \x00EI(\x01 EI (b) Tj")) == "ab"


def test_tokens_operators_comments_and_inline_images() -> None:
    body = (
        "(a \\( b (c) d) Tj % (comment Tj\n"
        "[(e) -300 (f) 10 (g)] TJ (h) ' 0 -14 Td (i) Tj "
        "BI /W 1 ID (\x00 EI (j) Tj"
    )
    assert run(one_byte_page(body)) == "a ( b (c) de fg h ij"


def run_quickly(data: bytes) -> str:
    r = subprocess.run(
        [sys.executable, "-I", str(SCRIPT)], input=data, capture_output=True, check=True, timeout=10
    )
    return r.stdout.decode("utf-8")


def test_long_brackets_and_digits_stay_linear() -> None:
    for junk in ["[" * 200_000 + "1" * 300_000, "<" + " " * 300_000, "%" * 300_000 + "\n"]:
        assert run_quickly(one_byte_page(junk + " /F1 12 Tf (ok) Tj")) == "ok"
    # 닫히지 않은 괄호 뒤는 버리고 곧바로 끝난다
    assert run_quickly(one_byte_page("(first) Tj " + "(\\" * 300_000)) == "first"


def test_heads_without_endobj_are_cut_at_the_next_head() -> None:
    page = b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 3 0 R >>"
    heads = b"".join(f"{i} 0 obj\n".encode() for i in range(10, 20_010))
    data = (
        b"%PDF-1.7\n1 0 obj << /Type /Font >>\n2 0 obj "
        + page
        + b"\n3 0 obj "
        + _stream("BT /F1 12 Tf (cut) Tj ET")
        + b"\n"
        + heads
        + b"x" * 500_000
    )
    assert run_quickly(data) == "cut"


def test_object_stream_copies_are_bounded() -> None:
    count = 2000
    head = " ".join(f"{100 + i} {i % 2 * 1_000_000}" for i in range(count)) + " "
    data = zlib.compress((head + "x" * 1_000_000).encode("latin-1"))
    objstm = (
        f"<< /Type /ObjStm /N {count} /First {len(head)} /Filter /FlateDecode >>\nstream\n".encode()
        + data
        + b"\nendstream"
    )
    # 위치가 0 과 끝을 오가서 객체 둘에 하나가 통째 복사가 된다: 상한에서 멈춘다
    r = subprocess.run(
        [sys.executable, "-I", str(SCRIPT)], input=assemble([objstm]), capture_output=True, timeout=10
    )
    assert (r.returncode, r.stdout) == (3, b"")


@pytest.mark.parametrize(("extra", "code"), [(0, 0), (1, 3)])
def test_bfchar_cells_are_capped(extra: int, code: int) -> None:
    table = "<0001> <AC00>\n" * (200_000 + extra)
    page = [
        b"<< /Type /Page /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>",
        _stream("BT /F1 12 Tf <0001> Tj ET"),
    ]
    r = subprocess.run(
        [sys.executable, "-I", str(SCRIPT)],
        input=assemble(font_objs(table) + page),
        capture_output=True,
        timeout=30,
    )
    assert (r.returncode, r.stdout.decode("utf-8")) == (code, "가" if code == 0 else "")
