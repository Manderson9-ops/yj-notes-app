// PDF → 문단(docs/12 §9-2): 같은 폴더의 pdf_text.py 에 바이트를 표준입력으로 넘긴다. 디스크에 쓰지 않고, 어떤 실패든 빈 목록이다.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PDF_TIMEOUT_MS = 20_000;
export const PDF_MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const SCRIPT = fileURLToPath(new URL("./pdf_text.py", import.meta.url));

/** 받은 글의 문단(한 줄에 하나). 던지지 않는다. */
export function pdfParagraphs(
  bytes: Uint8Array,
  o: { pythonBin: string; signal: AbortSignal; timeoutMs?: number; maxBytes?: number },
): Promise<string[]> {
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (lines: string[]) => {
      if (done) return;
      done = true;
      resolve(lines);
    };
    try {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([k]) =>
          ["PATH", "SYSTEMROOT"].includes(k.toUpperCase()),
        ),
      );
      const child = spawn(o.pythonBin, ["-I", SCRIPT], {
        shell: false,
        windowsHide: true,
        env,
        stdio: ["pipe", "pipe", "ignore"],
        signal: AbortSignal.any([o.signal, AbortSignal.timeout(o.timeoutMs ?? PDF_TIMEOUT_MS)]),
        killSignal: "SIGKILL",
      });
      child.on("error", () => {
        finish([]);
      });
      child.stdin.on("error", () => undefined); // 자식이 먼저 끝나면 EPIPE
      child.stdout.on("data", (b: Buffer) => {
        size += b.byteLength;
        if (size <= (o.maxBytes ?? PDF_MAX_OUTPUT_BYTES)) out.push(b);
        else {
          child.kill("SIGKILL");
          finish([]);
        }
      });
      child.on("close", (code) => {
        const text = code === 0 ? Buffer.concat(out).toString("utf8") : "";
        finish(
          text
            .split("\n")
            .map((l) => l.trim())
            .filter((l) => l !== ""),
        );
      });
      child.stdin.end(bytes);
    } catch {
      finish([]);
    }
  });
}
