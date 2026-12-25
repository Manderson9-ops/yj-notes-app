// 시험용 합성 PDF 만들기(가장 흔한 한글 PDF 모양: FlateDecode, Type0 글꼴, ToUnicode). 합성 문장만 쓴다.
import { deflateSync } from "node:zlib";

const hex = (n: number): string => n.toString(16).padStart(4, "0").toUpperCase();

function stream(body: string): Buffer {
  const data = deflateSync(Buffer.from(body, "latin1"));
  return Buffer.concat([
    Buffer.from(`<< /Filter /FlateDecode /Length ${String(data.length)} >>\nstream\n`, "latin1"),
    data,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

/** 문장 목록을 한 쪽에 담은 PDF. encrypted 면 암호화 표시만 붙인다(글은 빈 결과여야 한다). */
export function makePdf(sentences: readonly string[], encrypted = false): Uint8Array {
  const codes = new Map<string, number>();
  const code = (c: string): number => {
    const had = codes.get(c);
    if (had !== undefined) return had;
    codes.set(c, codes.size + 1);
    return codes.size;
  };
  const content = sentences
    .map((s) => `0 -14 Td <${Array.from(s, (c) => hex(code(c))).join("")}> Tj`)
    .join("\n");
  const chars = [...codes].map(([c, n]) => `<${hex(n)}> <${hex(c.charCodeAt(0))}>`).join("\n");
  const objects = [
    "<< /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >>",
    "<< /Type /Font /Subtype /Type0 /ToUnicode 4 0 R >>",
    stream(`BT /F1 12 Tf\n${content}\nET`),
    stream(`${String(codes.size)} beginbfchar\n${chars}\nendbfchar`),
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n", "latin1")];
  objects.forEach((o, i) => {
    parts.push(Buffer.from(`${String(i + 1)} 0 obj\n`, "latin1"));
    parts.push(typeof o === "string" ? Buffer.from(o, "latin1") : o);
    parts.push(Buffer.from("\nendobj\n", "latin1"));
  });
  const trailer = encrypted ? "trailer\n<< /Encrypt 9 0 R >>\n" : "trailer\n<< >>\n";
  parts.push(Buffer.from(`${trailer}%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}
