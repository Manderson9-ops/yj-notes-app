// Windows 작업 스케줄러 등록 (관리자 권한 불필요: 현재 사용자의 로그온 트리거, 최소 권한).
// 창은 wscript 런처(숨김)로 띄우고, 비정상 종료 시 런처가 60초 뒤 다시 띄운다.
// 2026-12-10 관측: RestartOnFailure 는 종료코드 1 뒤에 다시 시작하지 않았다(설정은 그대로 두고 런처 루프에 맡긴다).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askHome } from "./config.ts";
import { EXIT_ALREADY_RUNNING, lockOwner } from "./lock.ts";

export const TASK_NAME = "YJ-AskWorker";

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function vbsQuote(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

/** launcher.log 가 이 크기를 넘으면 launcher.old.log 로 바꿔 쓴다(바이트). */
export const LAUNCHER_LOG_MAX = 1_048_576;

/**
 * wscript 로 node 를 창 없이 실행하는 런처(VBScript). 종료 코드 0(정상 종료)일 때만 끝내고,
 * 그 밖(already_running 의 3 포함, node 를 띄우지 못함)이면 60초 쉬고 다시 띄운다. rc=3 은 기록하지 않는다(대기 감시자).
 * 한 번 돌 때마다 logs\launcher.log 에 「UTC시각Z rc=종료코드」(띄우기 실패는 run_error) 한 줄을 붙인다(기록이 실패해도 계속한다).
 * 시각은 레지스트리 ActiveTimeBias 로 UTC 를 맞추고(워커 로그와 같은 기준), 읽지 못하면 현지 시각 뒤에 L 을 붙인다.
 * 1MB 를 넘으면 launcher.old.log 로 바꿔 쓴다.
 */
export function buildLauncherVbs(nodePath: string, scriptPath: string, cwd: string): string {
  const cmd = `"${nodePath}" "${scriptPath}"`;
  return [
    'Set sh = CreateObject("WScript.Shell")',
    `sh.CurrentDirectory = ${vbsQuote(cwd)}`,
    "' 2026-12-10 관측: 작업 스케줄러의 RestartOnFailure 는 종료코드 1 뒤에 다시 시작하지 않았다. 재시작은 이 루프가 한다.",
    "Function Pad(n)",
    'Pad = Right("0" & n, 2)',
    "End Function",
    "Function Stamp(t)",
    'Stamp = Year(t) & "-" & Pad(Month(t)) & "-" & Pad(Day(t)) & "T" & Pad(Hour(t)) & ":" & Pad(Minute(t)) & ":" & Pad(Second(t))',
    "End Function",
    "Function NowStamp()",
    "On Error Resume Next",
    'bias = sh.RegRead("HKLM\\System\\CurrentControlSet\\Control\\TimeZoneInformation\\ActiveTimeBias")',
    "If Err.Number <> 0 Then",
    "Err.Clear",
    'NowStamp = Stamp(Now) & "L"',
    "Else",
    "If bias > 720 Then bias = bias - 4294967296",
    'NowStamp = Stamp(DateAdd("n", bias, Now)) & "Z"',
    "End If",
    "End Function",
    "Sub Note(text)",
    "On Error Resume Next",
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'logPath = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\\.yj-ask\\logs\\launcher.log"',
    'oldPath = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\\.yj-ask\\logs\\launcher.old.log"',
    "If fso.FileExists(logPath) Then",
    `If fso.GetFile(logPath).Size > ${String(LAUNCHER_LOG_MAX)} Then`,
    "If fso.FileExists(oldPath) Then fso.DeleteFile oldPath",
    "fso.MoveFile logPath, oldPath",
    "End If",
    "End If",
    "Set f = fso.OpenTextFile(logPath, 8, True)",
    'f.WriteLine NowStamp() & " " & text',
    "f.Close",
    "End Sub",
    "Do",
    "On Error Resume Next",
    `rc = sh.Run(${vbsQuote(cmd)}, 0, True)`,
    "failed = Err.Number",
    "Err.Clear",
    "On Error GoTo 0",
    "If failed <> 0 Then",
    'Note "run_error"',
    "rc = 1",
    `ElseIf rc <> ${String(EXIT_ALREADY_RUNNING)} Then`,
    'Note "rc=" & rc',
    "End If",
    "If rc = 0 Then Exit Do",
    "WScript.Sleep 60000",
    "Loop",
    "WScript.Quit rc",
    "",
  ].join("\r\n");
}

export function buildTaskXml(user: string, vbsPath: string): string {
  const u = xmlEscape(user);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>YJ ask worker (home PC)</Description></RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>${u}</UserId></LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author"><UserId>${u}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>wscript.exe</Command><Arguments>//B //Nologo ${xmlEscape(vbsQuote(vbsPath))}</Arguments></Exec>
  </Actions>
</Task>
`;
}

export function utf16le(text: string): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
}

/** utf16le(BOM 포함)로 쓴 런처 파일을 글자로 읽는다. */
export function utf16Text(buf: Buffer): string {
  return buf.subarray(buf[0] === 0xff && buf[1] === 0xfe ? 2 : 0).toString("utf16le");
}

function schtasks(args: string[]): { status: number; out: string } {
  const r = spawnSync("schtasks.exe", args, {
    encoding: "buffer",
    windowsHide: true,
    shell: false,
  });
  // schtasks 출력은 콘솔 코드페이지(한국어 Windows 는 CP949)라 그대로 글자만 보여 준다.
  const dec = new TextDecoder(process.platform === "win32" ? "euc-kr" : "utf-8");
  return { status: r.status ?? 1, out: dec.decode(Buffer.concat([r.stdout, r.stderr])) };
}

const workerScript = fileURLToPath(new URL("./worker.ts", import.meta.url));
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export function install(): number {
  const home = askHome();
  mkdirSync(home, { recursive: true });
  if (!existsSync(join(home, "worker.env"))) {
    console.error(`먼저 ${join(home, "worker.env")} 를 만드세요 (docs/12-ask-worker.md).`);
    return 1;
  }
  const vbs = join(home, "run-worker.vbs");
  writeFileSync(vbs, utf16le(buildLauncherVbs(process.execPath, workerScript, repoRoot)));
  const user = `${process.env.USERDOMAIN ?? ""}\\${process.env.USERNAME ?? ""}`.replace(/^\\/, "");
  const xml = join(home, "task.xml");
  writeFileSync(xml, utf16le(buildTaskXml(user, vbs)));
  const r = schtasks(["/Create", "/TN", TASK_NAME, "/XML", xml, "/F"]);
  unlinkSync(xml);
  if (r.status !== 0) {
    console.error("작업 등록에 실패했어요. 권한 문제면 docs/12 문제 해결을 보세요.");
    return r.status;
  }
  schtasks(["/Run", "/TN", TASK_NAME]);
  console.log(`등록 완료: ${TASK_NAME} (로그온 시 자동 시작, 지금 한 번 시작했어요)`);
  return 0;
}

/** launcher.log 의 마지막 줄(없으면 null). */
export function lastLine(text: string): string | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  return lines.at(-1) ?? null;
}

export function uninstall(): number {
  schtasks(["/End", "/TN", TASK_NAME]);
  // 작업을 끝내도 node 가 남을 수 있다: 잠금을 쥔(살아 있고 신호가 최근인) 워커만 끝낸다
  const pid = lockOwner(join(askHome(), "worker.lock"));
  if (pid !== null && pid !== process.pid) {
    const k = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
    console.log(
      k.status === 0
        ? `워커 프로세스를 끝냈어요 (pid ${String(pid)})`
        : `워커 프로세스(pid ${String(pid)})를 끝내지 못했어요`,
    );
  }
  const r = schtasks(["/Delete", "/TN", TASK_NAME, "/F"]);
  console.log(r.status === 0 ? "작업을 삭제했어요" : "등록된 작업이 없어요");
  return 0;
}

export function status(): number {
  const home = askHome();
  const q = schtasks(["/Query", "/TN", TASK_NAME, "/FO", "LIST", "/V"]);
  if (q.status !== 0) console.log(`작업 스케줄러: ${TASK_NAME} 등록 안 됨`);
  else {
    const keep = q.out
      .split(/\r?\n/)
      .filter((l) =>
        /^(TaskName|작업 이름|Status|상태|Last Run Time|마지막 실행 시간|Last Result|마지막 결과|Next Run Time|다음 실행 시간)/.test(
          l.trim(),
        ),
      );
    console.log(keep.join("\n"));
  }
  const vbs = join(home, "run-worker.vbs");
  if (existsSync(vbs)) {
    const loops = utf16Text(readFileSync(vbs)).includes("Exit Do");
    // 디스크의 파일만 본다: 지금 돌고 있는 런처가 이 파일보다 옛 것일 수 있다(install 뒤 작업을 다시 시작해야 바뀐다)
    console.log(
      `런처 파일(디스크 기준): ${loops ? "재시작 반복 있음" : "옛 런처(install 다시 필요)"}`,
    );
  }
  const launcherLog = join(home, "logs", "launcher.log");
  const last = existsSync(launcherLog) ? lastLine(readFileSync(launcherLog, "utf8")) : null;
  console.log(`런처 기록 마지막 줄: ${last ?? "없음"}`);
  const lock = join(home, "worker.lock");
  if (existsSync(lock)) {
    const pid = lockOwner(lock);
    console.log(
      `워커 프로세스: ${pid !== null ? `실행 중 (pid ${String(pid)})` : "잠금만 남음(실행 안 됨 — pid 가 없거나 신호가 2분 넘게 끊김)"}`,
    );
  } else console.log("워커 프로세스: 실행 안 됨");
  const logDir = join(home, "logs");
  if (existsSync(logDir)) console.log(`로그: ${logDir}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2];
  process.exit(cmd === "install" ? install() : cmd === "uninstall" ? uninstall() : status());
}
