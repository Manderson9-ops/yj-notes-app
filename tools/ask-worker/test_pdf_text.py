"""pdf_text.py 테스트 — 시험 코드가 만든 합성 PDF 만 쓴다."""

from __future__ import annotations

import subprocess
import sys
import zlib
from pathlib import Path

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
