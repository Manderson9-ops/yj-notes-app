"""PDF 바이트(stdin) → 쪽마다 한 줄인 글(stdout, UTF-8). 표준 라이브러리만 쓴다. 암호화·스캔 PDF 는 빈 글이다."""

import contextlib
import re
import sys
import zlib

MAX_STREAM = 20 * 1024 * 1024
MAX_TOTAL = 80 * 1024 * 1024
MAX_PARENTS = 16
MAX_ARGS = 400_000  # 연산자 하나 앞에 쌓이는 인자. 넘으면 그 쪽을 버린다(잘라 읽으면 글이 바뀐다)
MAX_CMAP = 200_000  # 글자표(bfchar·bfrange)의 칸 수
_used = 0

# 본문은 앞에서부터 한 번만 훑는다. 괄호 문자열은 literal_end 가 이어 읽는다(정규식으로 짝을 찾으면 제곱으로 느려진다).
TOKEN = re.compile(rb"%[^\r\n]*|<<|>>|<[0-9A-Fa-f\s]*>|[(\[\]]|/[^\s/<>\[\]()%]*|[^\s/<>\[\]()%]+")
PAREN = re.compile(rb"[\\()]")
ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}
# 정규식은 입력 길이에 비례해야 한다: 긴 숫자 줄과 닫히지 않은 괄호에서 제곱으로 느려지지 않게 길이를 묶는다
REF = rb"(?<!\d)(\d{1,10})\s+0\s+R"
# 읽지 못한 글자는 지우지 않고 빈칸으로 바꾼다(지우면 앞뒤 낱말이 붙어 원문에 없는 글이 된다)
IMAGE_END = re.compile(rb"\sEI(?=\s|$)")
CONTROL = re.compile(r"[\x00-\x08\x0e-\x1f\x7f-\x9f\ufffd]")


def charge(size):
    """풀거나 복사해 들고 있는 바이트의 합계. 상한을 넘으면 그 PDF 를 버린다."""
    global _used
    _used += size
    if _used > MAX_TOTAL:
        raise SystemExit(3)


def stream(v):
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
    charge(len(s))
    return s


def objects(b):
    objs = {}
    heads = list(re.finditer(rb"(?<!\d)(\d{1,10})\s+0\s+obj\b", b))
    # `endobj` 가 없으면 다음 객체 머리에서 끊는다(파일 끝까지 복사하면 머리 수만큼 메모리가 불어난다)
    for m, after in zip(heads, [h.start() for h in heads[1:]] + [len(b)], strict=True):
        e = b.find(b"endobj", m.end(), after)
        objs[int(m[1])] = b[m.end() : e if e >= 0 else after]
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
            if num not in objs:
                objs[num] = d[f + off : end]
                charge(len(objs[num]))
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
    spread = 0
    for blk in blocks(d, b"bfchar"):
        for a, c in re.findall(rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>", blk):
            spread += 1
            if spread > MAX_CMAP:
                raise SystemExit(3)
            put(out, int(a, 16), c)
    pat = rb"<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\[\]]*)\])"
    for blk in blocks(d, b"bfrange"):
        for a, z, c, arr in re.findall(pat, blk):
            lo, hi = int(a, 16), min(int(z, 16), int(a, 16) + 65535)
            spread += max(0, hi - lo + 1)
            if spread > MAX_CMAP:
                raise SystemExit(3)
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


def literal_end(b, i):
    """b[i] 의 `(` 와 짝인 `)` 다음 위치. 닫히지 않았으면 -1."""
    depth, pos = 0, i
    while m := PAREN.search(b, pos):
        pos = m.end()
        if m[0] == b"\\":
            pos += 1
            continue
        depth += 1 if m[0] == b"(" else -1
        if depth == 0:
            return pos
    return -1


def operations(body):
    """(연산자, 그 앞의 인자들)을 차례로 낸다."""
    args, pos = [], 0
    while m := TOKEN.search(body, pos):
        t, pos = m[0], m.end()
        if t[:1] == b"%":
            continue
        if t == b"(":
            pos = literal_end(body, m.start())
            if pos < 0:
                return
            args.append(body[m.start() : pos])
        elif t[:1] in b"<>[]/+-." or t[:1].isdigit():
            args.append(t)
        else:
            if t == b"ID":  # 글 안에 든 그림의 바이트는 건너뛴다
                end = IMAGE_END.search(body, pos)
                if not end:
                    return
                pos = end.end()
            else:
                yield t, args
            args = []
            continue
        if len(args) > MAX_ARGS:
            raise ValueError("too many operands")


def is_string(tok):
    return tok[:1] == b"(" or (tok[:1] == b"<" and tok != b"<<")


def number(tok):
    try:
        return float(tok)
    except ValueError:
        return 0.0


def decode(tok, font):
    """문자열 토큰 하나의 글. 글자표가 없는 1바이트 글꼴은 그 글꼴의 인코딩으로 읽는다."""
    table, width, encoding = font
    by = raw_bytes(tok)
    out = []
    for i in range(0, len(by) - width + 1, width):
        code = int.from_bytes(by[i : i + width], "big")
        if table:
            out.append(table.get(code, "\ufffd"))
        elif width == 1:
            out.append(bytes([code]).decode(encoding, "replace"))
    return "".join(out)


def page_text(objs, v, cache):
    fonts = {}
    for name, ref in re.findall(rb"/([^\s/<>\[\]()]+)\s+" + REF, deref(objs, resources(objs, v), rb"/Font")):
        font = objs.get(int(ref), b"")
        m = re.search(rb"/ToUnicode\s+(\d+)", font)
        if m and int(m[1]) not in cache:
            cache[int(m[1])] = cmap(stream(objs.get(int(m[1]), b"")))
        mac = b"/MacRomanEncoding" in font + deref(objs, font, rb"/Encoding")
        fonts[name] = (
            cache[int(m[1])] if m else None,
            2 if b"/Type0" in font else 1,
            "mac_roman" if mac else "cp1252",
        )
    m = re.search(rb"/Contents\s*(\[[^\[\]]*\]|\d{1,10}\s+0\s+R)", v)
    refs = re.findall(REF, m[1]) if m else []
    body = b"\n".join(stream(objs.get(int(r), b"")) for r in refs)
    out, font = [], None  # 글꼴을 찾지 못한 글자는 버린다(바이트를 그대로 옮기면 깨진 글이 된다)
    for op, args in operations(body):
        if op == b"Tf":
            font = fonts.get(args[-2][1:]) if len(args) >= 2 else None
        elif op in (b"Tj", b"TJ", b"'", b'"'):
            if op in (b"'", b'"'):
                out.append(" ")  # 다음 줄로 옮겨 쓰는 연산자
            if op != b"TJ":
                items = args[-1:]
            else:
                start = len(args) - 1
                while start >= 0 and args[start] != b"[":
                    start -= 1
                items = args[start + 1 :]
            for tok in items:
                if is_string(tok):
                    if font is not None:
                        out.append(decode(tok, font))
                elif number(tok) < -200:
                    out.append(" ")
        elif op in (b"T*", b"Tm", b"ET") or (op in (b"Td", b"TD") and args and number(args[-1]) != 0):
            out.append(" ")
    return re.sub(r"\s+", " ", CONTROL.sub(" ", "".join(out))).strip()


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
