"""PDF 바이트(stdin) → 쪽마다 한 줄인 글(stdout, UTF-8). 표준 라이브러리만 쓴다. 암호화·스캔 PDF 는 빈 글이다."""

import contextlib
import re
import sys
import zlib

MAX_STREAM = 20 * 1024 * 1024
MAX_TOTAL = 80 * 1024 * 1024
MAX_PARENTS = 16
_used = 0

STR = rb"\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]*>"
OPS = re.compile(
    rb"/([^\s/<>\[\]()]+)\s+[-\d.]{1,24}\s+Tf"
    rb"|\[((?:" + STR + rb"|[^\[\]()<>])*)\]\s*TJ"
    rb"|(" + STR + rb")\s*(?:Tj|'|\")"
    rb"|[-\d.]{1,24}\s+([-\d.]{1,24})\s+T[dD]\b"
    rb"|(T\*|\bTm\b|\bET\b)",
    re.S,
)
ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}
# 정규식은 입력 길이에 비례해야 한다: 긴 숫자 줄과 닫히지 않은 괄호에서 제곱으로 느려지지 않게 길이를 묶는다
REF = rb"(?<!\d)(\d{1,10})\s+0\s+R"
CONTROL = re.compile(r"[\x00-\x08\x0e-\x1f\x7f-\x9f]")


def stream(v):
    global _used
    i = v.find(b"stream")
    if i < 0:
        return b""
    s = v[i + 6 :].lstrip(b"\r").removeprefix(b"\n")
    j = s.rfind(b"endstream")
    s = s[:j] if j > 0 else s
    if b"/FlateDecode" in v[:i]:
        try:
            s = zlib.decompressobj().decompress(s, MAX_STREAM)
        except zlib.error:
            return b""
    _used += len(s)
    if _used > MAX_TOTAL:
        raise SystemExit(3)
    return s


def objects(b):
    objs = {}
    for m in re.finditer(rb"(?<!\d)(\d{1,10})\s+0\s+obj\b", b):
        e = b.find(b"endobj", m.end())
        objs[int(m[1])] = b[m.end() : e if e > 0 else len(b)]
    for v in list(objs.values()):
        if b"/ObjStm" not in v[:400]:
            continue
        n, first = re.search(rb"/N\s+(\d+)", v), re.search(rb"/First\s+(\d+)", v)
        d = stream(v)
        if not (n and first and d):
            continue
        f = int(first[1])
        head = [int(x) for x in d[:f].split()[: 2 * int(n[1])]]
        ends = [f + x for x in head[3::2]] + [len(d)]
        for num, off, end in zip(head[::2], head[1::2], ends, strict=False):
            objs.setdefault(num, d[f + off : end])
    return objs


def u16(h):
    return bytes.fromhex(h.decode()).decode("utf-16-be", "replace")


def blocks(d, kind):
    """begin<kind> 와 end<kind> 사이의 글."""
    for part in d.split(b"end" + kind)[:-1]:
        _, found, body = part.rpartition(b"begin" + kind)
        if found:
            yield body


def put(out, code, h):
    """글자표 한 칸. 값이 이상하면 그 칸만 버린다."""
    with contextlib.suppress(ValueError):
        out[code] = u16(h)


def cmap(d):
    out = {}
    for blk in blocks(d, b"bfchar"):
        for a, c in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", blk):
            put(out, int(a, 16), c)
    pat = rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\[\]]*)\])"
    for blk in blocks(d, b"bfrange"):
        for a, z, c, arr in re.findall(pat, blk):
            lo, hi = int(a, 16), min(int(z, 16), int(a, 16) + 65535)
            if arr:
                for k, h in enumerate(re.findall(rb"<([0-9A-Fa-f]+)>", arr)):
                    put(out, lo + k, h)
            else:
                first = int(c, 16) if c else 0
                # 값이 자리 수를 넘으면 거기서 끊는다
                for k in range(min(hi - lo + 1, 16 ** len(c) - first)):
                    put(out, lo + k, b"%0*x" % (len(c), first + k))
    return out


def deref(objs, v, key):
    m = re.search(key + rb"\s*(<<|\d{1,10}\s+0\s+R)", v)
    if not m:
        return b""
    if m[1] != b"<<":
        return objs.get(int(m[1].split()[0]), b"")
    depth = 0
    for t in re.finditer(rb"<<|>>", v[m.start(1) :]):
        depth += 1 if t[0] == b"<<" else -1
        if depth == 0:
            return v[m.start(1) : m.start(1) + t.end()]
    return v[m.start(1) :]


def raw_bytes(tok):
    if tok[:1] == b"<":
        h = re.sub(rb"\s", b"", tok[1:-1])
        return bytes.fromhex((h + b"0" * (len(h) % 2)).decode())
    return re.sub(
        rb"\\([0-7]{1,3}|.)",
        lambda q: bytes([int(q[1], 8) & 255]) if q[1][:1] in b"01234567" else ESC.get(q[1], q[1]),
        tok[1:-1],
        flags=re.S,
    )


def resources(objs, v):
    """쪽의 /Resources. 없으면 /Parent 를 따라 올라가며 찾는다."""
    for _ in range(MAX_PARENTS):
        found = deref(objs, v, rb"/Resources")
        if found:
            return found
        v = deref(objs, v, rb"/Parent")
        if not v:
            break
    return b""


def page_text(objs, v, cache):
    fonts = {}
    for name, ref in re.findall(rb"/([^\s/<>\[\]()]+)\s+" + REF, deref(objs, resources(objs, v), rb"/Font")):
        font = objs.get(int(ref), b"")
        m = re.search(rb"/ToUnicode\s+(\d+)", font)
        if m and int(m[1]) not in cache:
            cache[int(m[1])] = cmap(stream(objs.get(int(m[1]), b"")))
        fonts[name] = (cache[int(m[1])] if m else None, 2 if b"/Type0" in font else 1)
    m = re.search(rb"/Contents\s*(\[[^\[\]]*\]|\d{1,10}\s+0\s+R)", v)
    refs = re.findall(REF, m[1]) if m else []
    body = b"\n".join(stream(objs.get(int(r), b"")) for r in refs)
    out, font = [], None  # 글꼴을 찾지 못한 글자는 버린다(바이트를 그대로 옮기면 깨진 글이 된다)
    for t in OPS.finditer(body):
        if t[1]:
            font = fonts.get(t[1])
        elif t[2] is not None or t[3]:
            for p in re.finditer(STR + rb"|-?[\d.]+", t[2] if t[2] is not None else t[3], re.S):
                if p[0][:1] not in b"(<":
                    try:
                        gap = float(p[0]) < -200
                    except ValueError:
                        gap = False
                    if gap:
                        out.append(" ")
                    continue
                if font is None:
                    continue
                by, (table, w) = raw_bytes(p[0]), font
                for i in range(0, len(by) - w + 1, w):
                    code = int.from_bytes(by[i : i + w], "big")
                    out.append(table.get(code, "") if table else (chr(code) if w == 1 else ""))
        elif t[5] or float(t[4] or 0) != 0:
            out.append(" ")
    return re.sub(r"\s+", " ", CONTROL.sub("", "".join(out))).strip()


def main():
    b = sys.stdin.buffer.read()
    if not b.startswith(b"%PDF-") or re.search(rb"/Encrypt\s+\d+\s+0\s+R", b):
        return
    objs, cache = objects(b), {}
    pages = [v for v in objs.values() if re.search(rb"/Type\s*/Page\b(?!s)", v)]
    texts = []
    for v in pages:
        try:
            texts.append(page_text(objs, v, cache))
        except (ValueError, IndexError, KeyError):
            continue  # 쪽 하나가 이상해도 다른 쪽은 읽는다
    text = "\n".join(t for t in texts if t)
    sys.stdout.buffer.write(text.encode("utf-8", "replace"))


if __name__ == "__main__":
    main()
