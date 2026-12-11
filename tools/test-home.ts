// tools 시험의 공통 준비: 집 폴더를 임시 폴더로 고정한다. 진짜 %USERPROFILE%\.yj-ask(실제 워커의 로그·잠금·설정)를 시험이 건드리지 않게 하고,
// 시험이 띄우는 자식 프로세스(진입 파일 실행)도 이 값을 물려받는다.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "yj-test-home-"));
process.env.USERPROFILE = home;
process.env.HOME = home;
