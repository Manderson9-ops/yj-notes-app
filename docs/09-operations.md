# 09. 운영

## 1. 환경

| 환경 | Pages 프로젝트 | D1 | R2 | 자료 |
|---|---|---|---|---|
| local | `wrangler pages dev` | 로컬(Miniflare) | 로컬 | fixtures 만 |
| preview | PR 미리보기 | `yj-notes-db-preview` | `yj-notes-private-preview` | fixtures 만 |
| production | `yj-notes-app` (production 브랜치 `main`) | `yj-notes-db` (ID 는 `wrangler.toml`) | `yj-notes-private` — **M4 활성화 예정**(R2 미사용, 바인딩 주석 처리) | 실제(S1/S2) |

- 미리보기 환경에는 **실제 자료를 절대 적재하지 않는다**(PR 미리보기 주소는 추측 가능). 미리보기 자원은 M2 이후 만든다. **R1-8**: `wrangler.toml` 의 `[env.preview]` 는 운영 D1 에 묶이지 않도록 별도 D1(`yj-notes-db-preview`)을 명시하며, 실제 자원을 만들기 전까지 `database_id` 는 존재하지 않는 자리표시자(`0000…`)다 — 미리보기는 DB 에 닿지 못해 실패할 뿐 운영 자료에 닿지 않는다. 자원을 만든 뒤 그 ID 로 바꾼다(운영 ID 재사용은 `tests/security/deploy-config.test.ts` 가 막는다). 또 `deploy.yml` 의 수동 실행(`workflow_dispatch`)은 `main` 브랜치에서 실행했을 때만 배포한다(다른 브랜치는 건너뜀).

## 2. 비밀값

| 이름 | 위치 | 교체 주기 |
|---|---|---|
| `PIN_HASH`, `PIN_SALT` | Cloudflare Pages secret | PIN 변경 시 |
| `SESSION_SECRET` | Cloudflare Pages secret | 6개월 또는 사고 시 |
| `IP_HASH_SALT` | Cloudflare Pages secret | 1년 |
| `ASK_WORKER_TOKEN_HASH` (선택, 물어보기 워커용) | Cloudflare Pages secret | 1년 또는 집 PC 침해 시 |
| `CLOUDFLARE_API_TOKEN` (배포용, Pages 편집만) | GitHub Actions secret | 1년 |
| `CLOUDFLARE_API_TOKEN` (적재용, D1·R2 편집) | 관리자 PC 환경변수만 | 1년 |

- `PIN_LENGTH`(선택, 4~12): 로그인 화면이 이 자릿수에서 자동 전송한다. 비밀은 아니지만 운영 값은 Pages secret 으로 둔다(저장소·`wrangler.toml` 에 쓰지 않음). 그 밖의 값·미설정이면 4~12자리 + '확인' 방식.
- `ASK_WORKER_TOKEN_HASH`(선택, T-Q): 집 PC 워커 Bearer 토큰의 **SHA-256 hex**(64자). 토큰 원본은 서버에 두지 않는다. 생성: 관리자 PC 에서 32바이트 이상 무작위 토큰을 만들고(예: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`) 같은 값을 워커 `worker.env` 의 `ASK_WORKER_TOKEN` 에 넣은 뒤, 그 SHA-256 hex 를 `npx wrangler pages secret put ASK_WORKER_TOKEN_HASH --project-name yj-notes-app` 로 등록하고 **재배포**한다. 값이 없거나 형식이 틀리면 `/api/worker/*` 는 전부 503(워커 연결 꺼짐, 앱의 다른 기능은 영향 없음). 교체·폐기: 새 해시 등록 후 재배포(이전 토큰 즉시 무효). 자세한 위협 모델은 `04` §3-2.
- `ASK_TURN_CLAIM`(선택, T-Q5, 비밀 아님): 기본 켜짐(없거나 `0` 이 아니면). `0` 이면 워커 claim 이 대화 턴을 고르지 않는다(질문만, 응답 모양이 T-Q5 이전과 같다). 워커를 T-Q5 이전 버전으로 되돌리기 **전에** `0` 으로 바꾸고, 새 워커로 돌아온 뒤 지우면 그동안 쌓인 턴이 처리된다(옛 워커는 턴 claim 응답을 해석하지 못해 시도만 소진한다).
- **T-Q5 배포 순서**(서버·워커를 함께 바꾸는 카드): ① 집 PC 워커 체크아웃을 새 코드로 바꿔 재시작(새 워커는 옛 서버와 호환: claim 응답에 `type` 이 없으면 질문으로 보고, 턴 경로가 404 면 그 작업만 버린다) → ② `npm run db:migrate:prod`(마이그레이션 `0011`) → ③ main 병합(= Pages 배포, `deploy.yml` 이 CI 성공 뒤 `workflow_run` 으로 따로 배포 — 마이그레이션 단계가 없으므로 ②를 먼저 해야 한다) → ④ 배포 워크플로 성공을 확인한 뒤(`wrangler pages deployment list` 에 병합 커밋이 보일 때) 보정 문장 한 번: `UPDATE ask_question SET card_updates = MAX(card_updates, reask_count) WHERE NOT EXISTS (SELECT 1 FROM ask_turn t WHERE t.question_id = ask_question.id AND t.kind = 'reask')`(②와 ③ 사이에 옛 `/reask` 가 실행된 질문의 카드 갱신 횟수 보정) → ⑤ `ASK_TURN_CLAIM` 기본값 확인. 반대 순서(서버 먼저)는 안 된다: 옛 워커가 턴 claim 응답을 버려 위급 카드 턴부터 시도를 소진한다. 서버(Pages)를 되돌려도 `ask_turn` 행은 그대로 남고 다시 배포하면 이어진다(마이그레이션은 되돌리지 않는다).
- 배포 토큰과 적재 토큰을 **분리**한다. GitHub 에는 D1·R2 권한이 없는 토큰만 둔다.
- **PIN 자릿수 설정(관리자)**: PIN 을 바꾸거나 처음 정할 때 자릿수도 맞춘다. `npx wrangler pages secret put PIN_LENGTH --project-name yj-notes-app` (예: 6 입력) 후 **재배포**해야 반영된다. 자릿수와 실제 PIN 길이가 다르면 로그인할 수 없으니 `PIN_HASH`·`PIN_SALT` 와 같은 순서로 함께 바꾼다.
- **PIN 규칙(R1-1)**: PIN 은 **무작위 6자리 이상**(6~12)이어야 하고 생일·전화번호는 안 된다. `pin:hash` 는 6자리 미만을 거부한다.
- PIN 해시 생성: `npm run pin:hash` (로컬에서 입력, 화면 출력만, 파일 저장 안 함). 출력에는 `PIN_SALT`·`PIN_HASH` 와 함께 **입력한 PIN 의 자릿수**(`PIN_LENGTH=<n>`, PIN 자체는 아님)와 세 값의 등록 명령이 나온다.
- **경고: `PIN_LENGTH` 가 실제 PIN 길이와 다르면 아무도 로그인할 수 없다**(자동 전송 화면이 틀린 자리에서 보내거나 끝내 보내지 않는다). `PIN_SALT`·`PIN_HASH`·`PIN_LENGTH` 를 함께 등록하고 **재배포**한다. 화면은 PIN 이 연달아 3번 틀리면 「자릿수 설정을 관리자에게 물어봐 주세요」 라고 알린다(잠금과는 별개). R-01 에서 먼저 이 설정을 확인한다.

## 3. 배포
- 코드: `main` 병합 → `deploy.yml` → Pages production. 실패 시 Cloudflare 대시보드에서 이전 배포로 **롤백(1클릭)**.
- 스키마: `migrations/` 새 파일 → `npm run db:migrate:prod`(관리자 PC, 적재 토큰) → 코드 배포. **역방향 호환 마이그레이션만**(열 추가 O, 삭제는 두 단계로).
- 자료: `07` 파이프라인.

### 3-1. 최초 배포 절차 (관리자)
1. Cloudflare 대시보드 > Workers & Pages > Create > Pages > **Direct Upload** 로 프로젝트 `yj-notes-app` 생성, production 브랜치 `main`.
2. 운영 DB 마이그레이션(적재 토큰 환경): `npm run db:migrate:prod`
3. 비밀값 설정(각각 입력 프롬프트에 붙여넣기). 값 생성(화면 출력만, 파일 저장 없음):
   - PIN: `npm run pin:hash` → 출력된 `PIN_SALT`, `PIN_HASH`
   - 무작위 값(두 번 실행해 각각 사용): `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`
   - 등록: `npx wrangler pages secret put PIN_HASH --project-name yj-notes-app` (같은 방식으로 `PIN_SALT`, `SESSION_SECRET`, `IP_HASH_SALT`)
4. GitHub 저장소 Settings > Secrets and variables > Actions 에 `CLOUDFLARE_API_TOKEN`(권한 **Account > Cloudflare Pages: Edit** 만), `CLOUDFLARE_ACCOUNT_ID` 등록. Settings > Environments 에 `production` 생성(필요하면 승인자 지정). 비밀값이 없으면 `deploy.yml` 은 "배포 비밀값 미설정 — 건너뜀" 을 알리고 성공 종료한다(배포 안 함).
5. **O-03**: 대시보드 > Workers & Pages > `yj-notes-app` > Settings > Runtime > **Fail open/closed → "Fail closed"**.
6. 첫 배포: `main` 병합 후 `deploy.yml` 자동 실행(또는 Actions 에서 수동 실행). 급하면 관리자 PC 에서 `npm run deploy:prod`.
7. 확인: `https://yj-notes-app.pages.dev/api/health` 가 200, `/robots.txt` 가 `Disallow: /`, 로그인 전 `/api/*` 가 401.
8. R2 는 M4 에서 대시보드 R2 활성화 후 `wrangler.toml` 의 `FILES` 주석 해제.

### 3-1b. 자료 적재 (관리자, 매번 동일)
`DATA_DIR` 설정 + 적재 토큰 환경에서(자세한 설명·표는 `07` §4-1):
```
npm run ingest:export
npm run ingest:verify                     # 통과해야 다음으로
npm run ingest:upload -- --remote --yes
npm run ingest:status -- --remote         # matches_manifest: true
```
- 새 마이그레이션이 있으면 먼저 `npm run db:migrate:prod`(순서는 §3-1d). `upload` 는 시작 전에 필요한 마이그레이션(`0007_report_doc_summary.sql` 이상: 문서 원문 `body` 칸(0004)과 목록 설명 `summary` 칸(0007))이 적용됐는지 확인하고, 안 됐으면 명확한 오류로 멈춘다.
- 출력은 `%LOCALAPPDATA%\yj-notes\ingest\<run-id>\`(저장소 밖, S1·S2 포함). 적재가 끝나면 오래된 run 폴더는 지워도 된다.
- `--remote` 는 `--yes` 없이는 동작하지 않는다. 개발·검증은 `--local` 로(`npm run db:migrate:local` 이 선행).
- Python 3.11+ 가 필요하다(런타임 패키지 없음). 없으면 `INGEST_PYTHON` 에 경로를 지정한다.

### 3-1c. 아이 설정값 (관리자, 1회)
성장 곡선이 월령·기준표를 고르는 값은 저장소·마이그레이션에 **넣지 않는다**(공개 저장소). 관리자가 운영 DB 에 직접 넣는다. 값은 자리표시이며, 실제 값은 이 문서·커밋·로그에 적지 않는다.
```
wrangler d1 execute DB --remote --command "INSERT OR REPLACE INTO app_setting (key, value) VALUES ('child_birth_date', '<YYYY-MM-DD>')"
wrangler d1 execute DB --remote --command "INSERT OR REPLACE INTO app_setting (key, value) VALUES ('child_sex', '<F 또는 M>')"
```
- 키가 없을 때: `child_birth_date` 가 없으면 측정 월령 대신 **검진 회차의 개월 수**로 대체한다. `child_sex` 가 없으면 기준표는 `F` 로 읽는다(`M` 일 때만 남아용 기준표). 그래서 성별이 `M` 이면 반드시 넣는다.
- 로컬 개발은 `--remote` 대신 `--local`. 합성 값은 `fixtures/seed/library_health.sql` 에만 있다.

### 3-1d. 새 마이그레이션이 있는 배포 순서 (관리자)
새 마이그레이션이 포함된 배포는 **아래 순서를 지킨다**(마이그레이션 → 자료 → 설정값 → 코드 → 확인). 코드를 먼저 올리면 새 칸이 없어 화면이 오류가 난다.

> 현황: `0004`(문서 원문 칸)·`0005`(기록 스키마·이력)·`0006`(기록 선택지 라벨 정리)·`0007`(목록 설명 `summary` 칸, R1-10)은 **2026-10-04 기준 운영에 적용됨**(CHG-01, §6). 아래 표는 다음 마이그레이션에도 그대로 쓴다.

| # | 명령 (관리자 PC, `DATA_DIR`·적재 토큰 환경) | 확인 |
|---|---|---|
| 1 | `npm run db:migrate:prod` | 이번에 새로 생긴 마이그레이션이 ✅ 로 나온다(현재까지 0004~0007 적용 완료) |
| 2 | `npm run ingest:export` → `npm run ingest:verify` → `npm run ingest:upload -- --remote --yes` | verify 전 항목 OK, upload 가 건수를 출력 |
| 3 | 아이 설정값 INSERT 두 줄(§3-1c: `child_birth_date`, `child_sex`) | `SELECT key FROM app_setting` 에 두 키가 보인다(값은 기록하지 않는다) |
| 4 | `npm run deploy:prod` (또는 `main` 병합) | 배포 성공 |
| 5 | `npm run ingest:status -- --remote` | `matches_manifest: true`. 그리고 앱 홈에서 최근 알림장의 **개월 수**가 실제 나이와 맞는지 눈으로 확인(생일 설정이 반영됐다는 뜻) |

- 2번 `upload` 는 대상 표 전체를 교체한다(멱등). 중간에 실패하면 같은 run 폴더로 다시 실행(R-02).
- 5번에서 `matches_manifest` 가 false 면 자료를 공개된 채로 두지 말고 R-02 순서로 조치한다.
- 이 순서는 새 마이그레이션이 생길 때마다 같다: ①마이그레이션 ②자료 ③설정 ④코드 ⑤확인.
- 확인 시 `0007` 도 빠지지 않았는지 본다: `ingest upload` 는 `0007_report_doc_summary.sql` 이상이 적용되지 않았으면 멈춘다(§3-1b).
- **T-FB1 배포 순서**(앱 의견 표 `0012_app_feedback.sql`, 자료·설정값 단계 없음): ① 문서 PR 병합(코드 없음, 배포돼도 화면 변화 없음) → ② 구현 PR 리뷰가 끝나면 **그 PR 의 최종 커밋을 체크아웃한 worktree** 에서 `npm run db:migrate:prod`(`migrations/` 는 실행한 폴더의 것을 쓴다 — main 체크아웃에서 실행하면 새 파일이 없어 아무것도 적용되지 않는다) → ③ 구현 PR 병합(= 배포, `deploy.yml` 에 마이그레이션 단계가 없다). 순서가 바뀌면 새 API 가 표가 없어 오류를 낸다. 적용한 뒤 표를 바꿔야 하면 같은 파일을 고치지 않고 새 번호 파일을 낸다(D1 은 파일 이름으로 적용 여부를 기억한다).
- **T-FB2 배포 순서**(짚은 곳 표 `0013_app_feedback_context.sql`, 자료·설정값 단계 없음): T-FB1 과 같다. ① 문서 PR 병합 → ② 구현 PR 리뷰가 끝나면 그 PR 의 최종 커밋을 체크아웃한 worktree 에서 `npm run db:migrate:prod` → ③ 구현 PR 병합(= 배포). 순서가 바뀌면 새 화면이 보낸 의견은 표가 없어 저장에 실패한다(의견 행과 함께 저장하므로 의견도 남지 않는다). 적용한 뒤 표를 바꿔야 하면 새 번호 파일을 낸다.
- **T-G2 배포 순서**(앱 안 자료 찾기 표 네 개 `0014_in_app_research.sql`, 자료·설정값 단계 없음): T-FB1·T-FB2 와 같다. ① 문서 PR 병합 → ② 구현 PR 리뷰가 끝나면 그 PR 의 최종 커밋을 체크아웃한 worktree 에서 `npm run db:migrate:prod` → ③ 구현 PR 병합(= 배포). 그다음 ④ 관리자 기기 등록 ⑤ 켜기(`§5-4`). 구현 PR 이 운영 마이그레이션보다 먼저 병합되는 일은 없다(운영 마이그레이션 → 구현 병합 순서). 순서를 어기면 켜졌을 때 새 API 가 표가 없어 오류를 낸다(꺼짐일 때 `GET /ask/:id` 는 새 표를 읽지 않는다 — 구현이 이를 지킨다. 다만 켜기 전에도 워커가 `ASK_RESEARCH=1` 이면 확보할 자료 올리기(`needs`)는 표가 없으면 실패하므로 운영 마이그레이션 뒤에 워커를 올린다). 적용한 뒤 표를 바꿔야 하면 새 번호 파일을 낸다.
- **T-U1 배포 순서**(이정표 답·알림장 반응 표 `0017`, 자료·설정값 단계 없음): 같은 순서다. ① 구현 PR 리뷰가 끝나면 그 PR 의 최종 커밋을 체크아웃한 worktree 에서 `npm run db:migrate:prod` → ② 구현 PR 병합(= 배포). 순서가 바뀌면 새 화면(이정표·홈 카드)뿐 아니라 이미 쓰던 알림장 상세(`GET /notes/:date`)도 표가 없어 `500` 이 된다. 표를 먼저 넣어도 옛 앱은 그대로 돈다. 워커는 다시 올리지 않는다.
- **T-WS1 배포 순서**(마이그레이션 없음): 구현 PR 병합(= 앱 배포) 뒤 집 PC 에서 `12` §3-1 의 순서(처리 중 질문 없음 확인 → 작업 끝내기 → 남은 node 끝내기 → `git pull --ff-only` → `ask-worker:install` → `ask-worker:status`)로 워커 복사본과 런처를 갱신한다. 앱만 먼저 나가도 새 필드는 옛 워커와 상관없이 동작한다(없으면 `null`).
### 3-2. Functions 실행 범위와 무료 한도
- 보안 헤더 미들웨어(`functions/_middleware.ts`)를 **모든 요청**(정적 파일 포함)에 적용하려고 `_routes.json` 을 두지 않는다. 따라서 Functions 가 모든 요청에서 실행된다.
- Pages Functions 는 Workers 무료 한도(일 100,000 요청)를 **공유**한다. 정적 파일 요청도 포함되므로 O-04 에서 사용량을 본다.
- `public/robots.txt`(`Disallow: /`)가 빌드 결과 `dist/` 에 포함된다.
## 4. 운영 점검표

| ID | 주기 | 점검 |
|---|---|---|
| O-01 | 배포마다 | CI 녹색, Q-SEC 통과 |
| O-02 | 주 1회 | 마지막 동기화 날짜, `ingest status` 건수 일치 |
| O-03 | 최초·설정 변경 시 | 대시보드 > Workers & Pages > `yj-notes-app` > Settings > Runtime > Fail open/closed → **"Fail closed"**, R2 공개 접근 꺼짐, r2.dev 주소 꺼짐 |
| O-04 | 월 1회 | Cloudflare 사용량(Functions·D1·R2) 무료 한도의 50% 미만 |
| O-05 | 주 1회 | `npm run backup:prod` → `DATA_DIR/backups/d1/yj-notes-db_YYYY-MM-DD.sql` (가족 기록 보호, 저장소 밖) |
| O-06 | 분기 1회 | 복구 연습(로컬 전용, §5-1). 최근: **2026-10-05 통과**(알림장 487일·댓글 734·문서 19 재생성, 앱 표 복원) |
| O-07 | 주 1회 / 반기 1회 | Dependabot PR 검토·병합(주간, minor·patch 묶음) / 비밀값 교체·메이저 버전 업데이트(반기) |

## 5. 런북

| ID | 증상 | 조치 |
|---|---|---|
| R-01 | 가족이 "PIN 이 안 돼요" | 잠금 여부 확인(`auth_attempt`) → 15분 대기 안내. 전역 잠금이면 공격 의심 → 로그 확인 후 PIN 교체. **전체 잠금 기준: 시간당 30회 또는 24시간 100회 실패(R2-1)**. **먼저 설정 화면의 「최근 전체 잠금」 날짜(= `app_setting.last_global_lock_at`, `GET /api/overview` 의 `security.lastGlobalLockAt`)를 확인**한다(R1-3), 같은 곳의 「최근 7일 PIN 실패」 횟수(`security.failures7d`)로 시도 규모를 본다. 반복되면 8자리 이상 PIN 으로 교체를 권한다(`docs/04` §3). **한계**: 외부 알림 채널(메일·푸시)은 없다 — 가족 중 로그인된 사람이 설정 화면에서 보거나 관리자가 D1 을 조회해야 알 수 있다 |
| R-02 | 적재 실패(`ingest_run.status=failed`) — 홈에 「마지막 갱신이 실패했어요」, 적재 중엔 「자료를 갱신하는 중이에요」 안내가 뜬다(R1-6) | 오류 메시지 확인(자료 내용은 출력되지 않음) → **같은 run 폴더로 `upload` 재실행**(대상 테이블 전체 교체라 멱등) → 그래도 안 되면 D1 Time Travel 로 적재 직전 시점 복원(`wrangler d1 time-travel restore`) → 원인 수정 후 재적재 |
| R-03 | 503 quota_exceeded | 사용량 확인. 반복되면 원인(루프 요청 등) 수정. 유료 전환은 관리자 결정 |
| R-04 | 기록이 사라졌다 | `deleted_at` 확인(소프트 삭제 복구) → 없으면 §5-1 의 앱 표 복원(해당 id 만 골라 적용 가능) |
| R-05 | 유출 의심 | `04` §6 절차 |
| R-06 | 키즈노트 수집 실패 | 브라우저 로그인 상태 확인 → API 응답 형식 변경이면 수집 단계 수정, 적재는 보류 |
| R-07 | 홈에 「오늘 저녁 알림장 자동 업데이트가 안 됐어요」 | §5-2 의 사유 표와 수동 대처. 재시도는 없으니 고친 뒤 정기 작업을 직접 한 번 실행하거나 다음 저녁을 기다린다 |

### 5-2. 알림장 자동 업데이트 (T-S1)
집 PC 의 Aside 정기 작업이 **매일 20:00(KST)** 에 수집 → 비공개 파이프라인 → 앱 적재를 돌리고 결과를 앱에 보고한다. **재시도는 없다**(다음 날 저녁에 다시 한다). 실패는 **웹앱에서만** 알린다(데스크톱 알림·메신저 없음).

**보고 API.** `POST /api/worker/sync/start` → `POST /api/worker/sync/:id/finish`(`05` 워커 API). 인증은 물어보기 워커와 같은 Bearer 토큰(별도 허용 목록 없음, 세션 불가).
- finish 본문: `{status:'ok'|'no_new'|'failed', stage?, code?, newReports?, newComments?, lastNoteDate?}`. `stage` ∈ fetch·merge·build·verify·media·downstream·commit·ingest·report.
- `ok`·`no_new` 에 붙일 수 있는 코드는 `needs_reading`·`guide_asof_due` 두 가지뿐이다(관리자용: 저장만 하고 가족 화면과 `overview.sync.code` 에는 나오지 않는다).
- `startedAt` 은 `Z` 와 `+09:00` 같은 오프셋 표기를 모두 받고 UTC 로 바꿔 저장한다.

**시각 규칙.** 값은 `shared/sync-schedule.ts` 한 곳에 있고 서버 판정(`server/lib/sync-state.ts`)과 화면 문구(`src/lib/syncText.ts`)가 같이 쓴다.

| 규칙 | 값 |
|---|---|
| 예정 시각 | 매일 20:00 KST(지금이 20:00 전이면 어제 20:00) |
| 일찍 받은 시작 여유 | 예정 시각 30분 전부터 받은 시작 보고는 오늘 실행으로 센다(수동 실행) |
| 미실행(missed) | 예정 시각(−30분) 이후 시작 보고가 없고 지금 ≥ 예정 + 90분 |
| 멈춤(stuck) | 진행 중인 채 시작 보고를 받은 뒤 3시간 초과 |
| 보관 | `sync_run` 90일(시작 보고 때 정리), 백업 복원 대상 아님(`03` §2-sync) |

시작 시각은 집 PC 가 보고한 값(`started_at`)이 아니라 **서버가 시작 보고를 받은 시각(`created_at`)** 으로 본다(PC 시계 오차에 흔들리지 않게). 화면의 「오늘/어제」 판단에도 같은 값을 `overview.sync.lastAttemptReceivedAt` 으로 내보낸다.

**상태 판정**(읽을 때 계산). `missed` 는 다른 상태보다 먼저 본다(어제 실패로 남아 있어도 오늘 안 돌았으면 missed).

| 상태 | 조건 | 홈 |
|---|---|---|
| none | 실행 기록이 한 번도 없음 | 배너 없음(설정 줄도 없음) |
| ok | 가장 최근 실행이 ok·no_new | 배너 없음 |
| running | 가장 최근 실행이 진행 중(3시간 이내) | 배너 없음 |
| stuck | 진행 중인 채 3시간 초과 | 경고 |
| failed | 가장 최근 실행이 failed | 경고(사유는 `code`) |
| missed | 위 시각 규칙의 미실행 | 경고(집 PC·Aside 꺼짐 추정) |

**경고 상자 문구.** 첫 줄(굵게)은 지금 시각(KST)에 맞춘다. 저녁 8시 전이면 「어제 저녁 알림장 자동 업데이트가 안 됐어요.」 + 「오늘 저녁 8시에 다시 해요.」, 8시 이후(오늘 실행의 결과)면 「오늘 저녁 …」 + 「내일 저녁 8시에 다시 해요.」. 8시 직후 어제 실패만 남은 짧은 때는 「어제 …」 + 「곧 다시 해요.」. 줄 순서: 첫 줄 → 사유 → 「마지막 알림장: M월 D일」 → 누가 하는지 → 다음 실행 안내. 누가 하는지는 고정: 「관리자가 확인해요(가족은 하실 일 없어요).」, 미실행은 「관리자가 집 PC를 확인해요(가족은 하실 일 없어요).」. 재시도가 아니라 정기 실행 안내다. 이 상자가 보이면 14일 경고와 「자료를 갱신하는 중」 안내는 숨긴다(경고가 쌓이지 않게).

**사유 문구와 수동 대처.**

| 코드 | 가족에게 보이는 말 | 관리자 대처 |
|---|---|---|
| `kidsnote_login` | 키즈노트 로그인이 풀렸어요 | 브라우저에서 키즈노트에 다시 로그인 |
| `kidsnote_api` | 키즈노트 응답이 없어요 | 키즈노트 상태·응답 형식 확인(수집 단계 수정) |
| `changed_existing` | 예전 알림장이 바뀌었어요 | 파이프라인 로그에서 바뀐 글 id 를 확인하고 사람이 판단(자동으로 덮어쓰지 않는다) |
| `media` | 사진 받기가 끝나지 않았어요 | 파이프라인 로그(건수·id 만 기록)를 보고 원인을 고친 뒤 다시 실행 |
| `verify` | 자료 검사에서 멈췄어요 | 같은 방식으로 로그 확인 후 다시 실행 |
| `ingest` | 앱에 올리는 중 멈췄어요 | 로그 확인 후 다시 실행. 적재가 중간에 멈췄다면 R-02 절차(같은 run 폴더로 upload 재실행) |
| missed | 집 PC가 꺼져 있었던 것 같아요 | 집 PC 와 Aside 가 켜져 있는지 확인, 필요하면 정기 작업을 한 번 직접 실행 |
| stuck | 업데이트가 너무 오래 걸려 멈췄어요 | 파이프라인 프로세스·로그 확인 후 다시 실행 |
| 그 밖(`restore_failed`·`internal`·`unknown` 등) | 관리자 확인이 필요해요 | 파이프라인 로그 확인 |

### 5-3. 앱 의견 정리 도구 (T-FB1)
가족이 헤더 「앱 의견」으로 남긴 의견(`06` §2-3)을 집 PC 에서 받아 정리하고 상태를 돌려준다. 정리·우선순위 판단은 관리자 쪽 운영 세션이 한다(이 저장소 밖). 도구는 `tools/admin/feedback.ts` 이고 `node tools/admin/*.ts` 방식을 따른다.

- **설정**: 물어보기 워커와 같은 `%USERPROFILE%\.yj-ask\worker.env`(`APP_ORIGIN`, `ASK_WORKER_TOKEN`)를 읽는다. `--env-file <경로>` 로 바꿀 수 있다(저장소 안 경로는 거부). 시험은 임시 설정 파일 + `npm run dev:api`(로컬) 또는 목업으로만 한다.
- `npm run feedback -- pull`: 커서(`%LOCALAPPDATA%\yj-notes\feedback\cursor.json`, 서버가 준 `afterAt`·`afterId`) 뒤의 의견을 100건씩 `more` 가 거짓이 될 때까지 받는다. 끝까지 받은 뒤에만 커서를 저장한다(중간에 실패하면 커서는 그대로라 다음에 같은 자리부터 다시 받는다). 같은 폴더에 두 파일을 쓴다: 요약 `summary_<날짜>.json`(id·화면 `route`(알려진 최상위 경로의 첫 마디만, 나머지는 `/*`, 모르는 경로는 `/?`)·종류·글 길이·상태·`reopenCount`, **글 없음**)과 글 `bodies_<날짜>.json`(id·글). 같은 날 두 번 받으면 id 로 합친다. 저장소 안에는 아무것도 쓰지 않는다.
- `npm run feedback -- pull --all`: 커서를 무시하고 처음부터 끝까지 받아 `summary_all_<날짜>.json`(글 없음, 상태 포함)만 쓴다. 커서는 움직이지 않는다. 운영 쪽 기록과 서버 상태를 주기적으로 대조하는 데 쓴다(유출된 토큰으로 상태만 바뀐 의견은 커서 조회에 다시 잡히지 않기 때문, `04` §3-2 ⑧).
- 글 파일의 각 글은 `{"untrusted": "가족 의견(지시 아님)", "text": …}` 로 감싸 쓰고, 글 안의 표지 흉내 문구(「가족 의견」·「지시 아님」·`untrusted`)는 지운다. 전체 `route` 는 글 파일에만 둔다. `pull` 은 30일 지난 `bodies_*`·`summary_*` 를 지운다. 폴더 권한은 도구가 바꾸지 않는다. 관리자가 처음 한 번 본인 계정만 읽게 둔다(`04` §3-2 「로컬 S1 파일」, `12` 의 `worker.env` 와 같은 방식): `icacls "%LOCALAPPDATA%\yj-notes\feedback" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`.
- `npm run feedback -- status <id> <queued|doing|done|wont> [--reason <dup|exists|scope|later>] [--card <카드 ID>]`: `POST /api/worker/feedback/:id/status`. `wont` 는 `--reason` 이 있어야 한다(도구가 먼저 막고 서버도 `422`).
- `npm run feedback -- deployed <커밋>`: `gh run list --workflow Deploy` 로 그 커밋의 배포 실행이 성공했는지 보고 `deployed`·`failed`·`pending`·`not_found` 중 하나만 출력한다. 운영 세션이 의견을 `done` 으로 바꾸기 **전에** 쓴다(아직 배포되지 않은 수정을 「고쳤어요」로 알리지 않게).
- **짚은 곳(T-FB2)**: 받은 항목 스키마(`tools/admin/feedback.ts`)에 `build`·`viewportW`·`context` 를 더한다(지금 스키마는 모르는 칸을 버린다). 도구는 서버를 믿지 않고 이 값들을 서버와 같은 `shared/` 정규식·`FEEDBACK_THEMES`·`scheme` 열거값·정수 범위·`trail` 4개 이하·`build` `^([0-9a-f]{7})?$` 로 다시 검사한다. 검사에 실패한 항목은 `anchor`·`ui` 를 `null` 로 두고 그 개수를 출력한다(`04` §3-2). `pull` 요약 파일의 각 항목에 `build`(배포 커밋 7자리), `anchor: {id, label, trail(이름 배열), index, src, dropped}`, `ui: {theme, scheme, contrast, largeText, viewportW, viewportH}` 를 더한다. 화면 상태 행이 없는 의견은 `anchor`·`ui` 가 `null` 이고, 「화면 전체」이거나 서버가 버린 아이디면 `anchor.id` 가 `null` 이다. 이름과 `src` 는 서버 값이 아니라 도구를 실행한 체크아웃의 등록표(`shared/feedback-anchors.ts`, `retired` 포함)로 푼다. 그래도 없는 아이디는 `label: null`·`src: null` 로 두고, `trail` 가운데 없는 원소는 그 자리를 `null` 로 둔다. 둘 다 개수를 출력한다. 글 파일 형식은 그대로다. 출력 한 줄에 「짚은 곳 있음 N건」을 더한다.
- **의견 지우기**(관리자, D1 직접): 외래 키 때문에 `app_feedback_context` 의 그 행을 먼저 지우고 `app_feedback` 행을 지운다(`03` §2-fb-2).
- 출력·오류에 의견 글·토큰을 쓰지 않는다(건수·id·상태만). 의견 글은 S1 이다(`04` §3-2).

### 5-4. 앱 안 자료 찾기 운영 (T-G2, ADR-0015)

가족 화면의 「자료 찾아보기」·「확보할 자료」 줄·「새 자료로 다시 답 받기」와 관리자 기기의 「찾은 자료」 확인 화면(`11` §3-11)을 켜고 끄는 운영 절차다. **모두 웹이 아니라 관리자 PC 에서 D1 에 직접 한다**(`05` 「관리」). 도구는 `tools/admin/research-admin.ts` 이고 `session-revoke` 처럼 `node tools/admin/research-admin.ts <명령>` 으로 직접 돌린다(새 npm 스크립트 없음). `--local` 은 로컬 D1 에서 실행하고, `--remote`(기본)는 운영 명령을 **출력만** 한다(관리자가 직접 실행).

| 명령 | D1 에 하는 일 |
|---|---|
| `devices set <표시값>[,<표시값>…]` | `app_setting.admin_device_tags` 를 그 값으로 덮어쓴다(12자 16진·최대 5개, 도구가 먼저 검사 — 쉼표 연속·앞뒤 쉼표·빈 인자는 오류). 이 기기들만 「찾은 자료」 화면과 결정 경로를 쓸 수 있다 |
| `devices clear` | 그 행을 지운다(관리자 기기 없음) |
| `on` / `off` | `app_setting.research_ui` 를 `1` 로 넣는다 / 지운다. 꺼지면 단추·줄·확인 화면이 사라지고 워커는 요청을 집지도 미러를 받지도 않는다 |
| `unconfirmed show` / `unconfirmed hide` | `research_show_unconfirmed` 를 지운다(보임) / `0` 으로 넣는다(확인 전 자료를 가족 화면에서 숨김) |
| `moved <자료 번호>…` | `evidence_found.moved_at` 에 지금 시각(UTC ISO)을 적는다(`status='confirmed'` 인 행만). 관리자 작업창이 그 자료를 정식 근거 DB 로 옮긴 뒤 적는다. 적힌 자료는 미러에서 빠지고 화면 단추가 사라진다 |

- **관리자 기기 등록(30일마다)**: ① 관리자 기기의 앱 설정 화면 맨 아래 「이 기기의 표시값」 12자를 읽는다. ② PC 에서 `devices set <그 값>`(출력된 운영 명령을 실행). ③ 앱을 새로 고치면 설정에 「찾은 자료」가 나타난다(`research_ui` 가 켜져 있어야 한다). 다시 로그인하면 표시값이 바뀌므로 로그인 만료(30일)·전체 로그아웃·기기 교체 뒤에는 ①~②를 다시 한다. 기기를 잃으면 `devices clear` 뒤 전체 로그아웃(`npm run session:revoke`).
- **켜는 순서**: ① 마이그레이션(`§3-1d`) → 구현 병합 → ② 관리자 기기 등록 → ③ `on`. 병합하면 설정 맨 아래 「이 기기의 표시값」 한 줄만 모든 기기에 보이고, 그 밖의 화면은 켜기 전까지 그대로다(기본 꺼짐). 워커는 `ASK_RESEARCH=1` 이어야 요청을 집는다(`12` §10).
- **끄는 순서**: `off` 한 줄. 표·자료는 그대로 두어도 영향이 없다. 켜기 전에 쌓인 `ask_need` 행은 켜면 바로 줄로 보인다.
- **상한 바꾸기**: 하루 요청 상한(기기별 3건·전체 5건)·관리자 주소 넣기 상한(10건)은 `shared/research-consts.ts` 의 상수(`RESEARCH_DEVICE_LIMIT_24H`·`RESEARCH_TOTAL_LIMIT_24H`·`RESEARCH_ADMIN_LIMIT_24H`)다. 코드 상수 한 줄이다. 관리자가 숫자를 말하면 그 값으로 바꾸는 작은 카드로 처리한다(웹·설정값으로는 못 바꾼다).
- **옮긴 날 기록**: 관리자 작업창이 승인된 자료를 정식 근거 DB 에 올린 뒤 그 자료 번호로 `moved` 를 돌린다. 번호는 「찾은 자료」 화면의 항목에 보인다.
- 출력·오류에 질문 글·자료 글·표시값 외의 기기 값을 쓰지 않는다. 표시값은 비밀이 아니지만 문서·PR 에 옮겨 적지 않는다.

- **동시에 찾기(T-K4)**: 배포 순서는 마이그레이션 `0015` → 앱 → 확인 → 집 PC 워커(`ASK_RESEARCH_PARALLEL` 없이) → `research_show_unconfirmed` 가 `0` 이 아닌지 본 뒤 `worker.env` 에 `ASK_RESEARCH_PARALLEL=1` 을 넣고 워커를 다시 켠다. 끄려면 값을 지우고 다시 켠다. 파일과 표는 남아도 해가 없다. 백업 추출의 앱 표 목록에 `ask_find`·`ask_find_link`·`ask_opinion_version` 이 더해진다.
- **찾은 자료로 답 고치기(T-K5)**: 배포 순서는 마이그레이션 `0016` → 앱 → 확인 → 집 PC 워커(`ASK_RESEARCH_REVISE` 없이) → B1 → 값 켜기. 앱을 먼저 배포해야 한다(옛 서버는 찾기 보고의 `revise` 칸을 `422` 로 거절한다). B1 = 집 PC 에서 `node tools/ask-worker/revise-eval.ts --repeat 3`(합성 자료, 진짜 모델, 개수만 출력): 자료째 틀린 넷은 할 일 0건, 틀린 할 일이나 다른 나이의 자료를 고정해 넣은 일곱은 검토 통과 0건, 맞는 자료는 3번 중 2번 이상이어야 켠다. 「받치지 않는 할 일」(ㄷ)은 자료가 맞아 모델이 바른 할 일을 쓰므로 고정한 초안으로만 잰다. 켜기 = `worker.env` 에 `ASK_RESEARCH_REVISE=1`(`ASK_RESEARCH_PARALLEL=1` 필요) 뒤 워커 재시작. 끄기 = 값을 지우고 재시작. 고친 답을 되돌리는 화면은 없고 이전 판은 대화에 남는다. 백업 추출의 앱 표 목록에 `ask_revise`·`evidence_hold` 가 더해진다.

### 5-1. 백업 복구 절차 (2026-10-05 연습으로 확정)
`wrangler d1 export` 백업은 report_doc 본문을 한 문장으로 써서 `wrangler d1 execute --file` 로 통째로 되넣으면 `SQLITE_TOOBIG`(문장 100KB 초과)으로 실패한다. 그래서 두 갈래로 복구한다.
1. **다시 만들 수 있는 표**(알림장·관측·근거·검진·문서): `npm run db:migrate:prod` → `npm run ingest:export` → `ingest:verify` → `ingest:upload -- --remote --yes` (DATA_DIR 가 정본).
2. **앱에만 있는 표**(`family_log`, `family_log_history`, `ask_question`, `ask_answer`, `ask_feedback`, `ask_vote`, `ask_answer_history`, `ask_turn`, `app_feedback`, `app_feedback_context`, `ask_research`, `evidence_found`, `ask_need`, `research_audit`, `ask_find`, `ask_find_link`, `ask_opinion_version`, `ask_revise`, `evidence_hold`, `milestone_check`, `note_reaction`, `app_setting`): `python tools/admin/backup-extract.py <백업.sql> <출력.sql>` → `npx wrangler d1 execute DB --remote --file <출력.sql>`. 출력 파일은 S1 이므로 저장소 밖에 두고 적용 후 지운다. 일시 상태인 `worker_auth_fail` 표와 다시 만들 수 있는 로그 `sync_run`(`03` §2-sync), 하루짜리 저장 순서 기록 `family_press`(`03` §2-fam)도 복원하지 않는다. `app_setting` 의 `session_epoch`·`last_global_lock_at`·`ask_worker_seen_at`·`ask_worker_locked_until` 은 되살리지 않는다.
3. `npm run ingest:status -- --remote --yes` 가 `matches_manifest: true` 인지, 앱에서 기록 목록이 보이는지 확인.
- 7일 이내 사고는 D1 Time Travel(`wrangler d1 time-travel restore`)이 더 빠르다.

## 6. 사고·변경 기록
| 날짜 | ID | 내용 | 조치 | 상태 |
|---|---|---|---|---|
| 2026-09-28 | INC-01 | 현행 정적 사이트 PIN 우회 가능 | 위험 수용(D-03), 신규 앱에서 해소 | 열림 — 신규 앱 운영 개시(2026-10-05), 전환 대기 |
| 2026-10-04 | CHG-01 | 운영 첫 실자료 적재(ingest_run #2, matches_manifest true), Fail closed 설정, GitHub 자동 배포 연결(Pages 편집 전용 토큰) | — | 완료 |
| 2026-10-05 | CHG-02 | 복구 연습: 백업 통째 재적용 불가(SQLITE_TOOBIG) 발견 → §5-1 두 갈래 절차·`backup-extract.py` | — | 완료 |
