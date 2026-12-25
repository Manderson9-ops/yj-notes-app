# 10. 로드맵·작업 카드

## 1. 역할

| 역할 | 담당 | 하는 일 |
|---|---|---|
| 설계·검토 | Opus (설계 담당 에이전트) | 설계 문서, 작업 카드, PR 검토·병합, 보안 경계 판단 |
| 구현 | **Sonnet 5.5** (코딩 에이전트) | 작업 카드 단위 구현·테스트·PR |
| 결정·승인 | 관리자(아빠) | 결정 목록 D-xx, 비밀값 등록, 운영 자료 적재, 배포 승인 |

**배포 승인 예외**(관리자 결정 2026-12-02, T-FB1 문서 PR 에서 추가):

> 잔수리(묶음·단건)는 설계 담당(Opus) 검토와 CI 통과 뒤 병합하고 관리자에게 사후 보고한다. 큰 카드, 마이그레이션, `server/auth/**`·`functions/_middleware.ts` 변경은 관리자 승인 뒤 병합한다. 번들 허용 목록에 문구만 더하는 것은 설계 담당 검토로 충분하다. 이 예외는 T-FB1 문서 PR 이 병합된 뒤부터 적용한다. 그 전에는 모든 병합에 관리자 승인을 받는다.

## 2. 마일스톤

| M | 목표 | 산출 | 완료 조건 |
|---|---|---|---|
| **M0** | 설계 | docs/, AGENTS.md, 저장소 골격 | 이 문서 승인 ✅ |
| **M1** | 기반·보안 | 빌드·CI·가드·D1 스키마·PIN 세션 | Q-SEC·Q-GUARD·Q-TYPE 녹색, 빈 앱 PIN 로그인 |
| **M2** | 가족 기록 | F2 + 오프라인 | E2E 흐름 2·3 통과 |
| **M3** | 알림장 + 적재 CLI | F4 + `tools/ingest`(fixtures) | E2E 4, Q-INGEST |
| **M4** | 보고서·검진·실적재 | F1·F3, production 적재 1회 | 원격 건수 = 원본, 관리자 검수 |
| **M5** | 검수·전환 | 조부모 사용 테스트, Lighthouse·axe, 현행 사이트 전환 | 품질 점수 ≥ 9.5(`08` §6), INC-01 종료 |
| M6 | 자동 갱신 v2 | Aside 주간 루틴 | 3주 연속 무인 성공 |

## 3. 작업 카드 (M1~M3, 순서대로)

카드 형식: **목표 / 입력 문서 / 산출 파일 / 수용 기준 / 모델**. GitHub Issue 로 옮겨 관리한다.

### M1
| ID | 목표 | 산출 | 수용 기준 | 모델 |
|---|---|---|---|---|
| T-01 | 프로젝트 골격 (Dependabot npm 항목은 이때부터 정상 동작) | package.json, tsconfig(strict), vite, eslint/prettier, vitest, playwright 설정, `src/` 빈 앱 | `npm ci && npm run check` 통과, Node 24 LTS 고정(.nvmrc) | Sonnet |
| T-02 | 유출 방지 가드 | `tools/guard/` (Node 스크립트), husky pre-commit, `npm run guard` | `04` §5 표의 검사 전부 + 위반 예시 테스트 10건(음성대조) | Sonnet |
| T-03 | CI | `.github/workflows/ci.yml` | Q-TYPE·LINT·UNIT·GUARD·gitleaks 실행, PR 필수 체크 | Sonnet |
| T-04 | D1 스키마 | `migrations/0001_init.sql`, `npm run db:migrate:local` | `03` §2 와 1:1, 로컬 적용 성공, fixture 시드 | Sonnet |
| T-05 | 보안 미들웨어 | `functions/_middleware.ts`, `server/http/headers.ts` | `04` §4 헤더 전부, `/api/*` 세션 확인, Origin 확인 | Sonnet → **Opus 검토 필수** |
| T-06 | PIN·세션 | `server/auth/*`, `/api/session`, `npm run pin:hash` | `04` §3 전부, 잠금(IP·전역), epoch 무효화, 커버리지 ≥95% | Sonnet → **Opus 검토 필수** |
| T-07 | Q-SEC 스크립트 | `tests/security/route-guard.test.ts` | 라우트 목록을 Hono 앱에서 자동 수집해 무세션 호출 → 401 | Sonnet |
| T-08 | 배포 파이프라인 | `.github/workflows/deploy.yml`, `wrangler.toml` | main 병합 시 Pages 배포, 토큰 최소 권한, Q-BUNDLE 통과 후에만 | Sonnet |
| T-09 | 앱 셸·PIN 화면 | `src/app`, S00, 하단 탭, 토큰 CSS | 360px 스크린샷, axe 0 | Sonnet |

### M2
| ID | 목표 | 산출 | 수용 기준 | 모델 |
|---|---|---|---|---|
| T-10 | 기록 종류 정의 | `log_type` 시드 4종(`03` §3) + zod 동적 검증 | 잘못된 값 422, 경고 규칙 데이터화 | Sonnet |
| T-11 | 기록 API | `PUT/GET/DELETE /api/logs`, `/logs/summary` | 멱등 PUT, 소프트 삭제, 요약 = 엑셀 기록표 지표와 같은 값(fixture 대조) | Sonnet |
| T-12 | 기록 입력 화면 | S20 | 30초 흐름(E2E 2), 큰 칩, 기본 기록자 기억 | Sonnet |
| T-13 | 오프라인 대기열 | SW + IndexedDB | E2E 3: 중복 0, 재시도 백오프 | Sonnet |
| T-14 | 기록 요약 화면 | S21 | 주차 비교·교차표·경고 → 가이드 링크 | Sonnet |

### M3
| ID | 목표 | 산출 | 수용 기준 | 모델 |
|---|---|---|---|---|
| T-20 | 합성 fixture 확장 | `fixtures/` 알림장 30일 등(`08` §3) | 실제 자료와 문장 일치 0 — 로컬 가드의 "실제 문장 대조"(`04` §5) 통과 로그를 PR 에 첨부(CI 에는 자료가 없어 불가) | Sonnet |
| T-21 | ingest export/verify | `tools/ingest/` Python(requirements.txt — Dependabot pip 대상), pytest | 결정적 출력, I1~I6, fixture DATA_DIR 로 테스트 | Sonnet → Opus 검토 |
| T-22 | ingest upload/status | wrangler 호출, 테이블 화이트리스트 | `family_log` 절대 미변경 테스트, 실패 시 status=failed | Sonnet → Opus 검토 |
| T-23 | 알림장 API·화면 | `/api/notes*`, S30·S31 | 검색 1초 이내(fixture 500일 부하), E2E 4 | Sonnet |
| T-24 | 홈 대시보드 | `/api/overview`, S10 | 모든 숫자 쿼리 기반(P3) — 하드코딩 숫자 검출 테스트 | Sonnet |

### M4 진행 카드 (병렬 작업, 2026-10)
M3 종료 뒤 실제 자료를 넣는 단계에서 아래 카드를 병렬로 진행했다. 상태는 통합 브랜치(`t-m2-integrate` → `t-e1-ux`) 기준이다. **운영 배포는 아직 하지 않았다**(순서는 `09` §3-1d).

| 카드 | 목표 | 대표 커밋 | 상태 |
|---|---|---|---|
| T-A0 | 병렬 작업 공통 기반: 카드별 `E2E_PORT`, mock API 모듈 등록부(`vite-plugins/mock`), e2e `settle` 상한 | `ec4c5c1`, `1f1ac4b` | 완료·병합 |
| T-A1 | PIN 자동 전송(`PIN_LENGTH` 자릿수, 틀리면 흔들림, 모두 지우기) | `9124fc6`, `0a0c84d` | 완료·병합 (E1 에서 자릿수 오설정 안내·`pin:hash` 자릿수 출력 보강) |
| T-A2 | 크레용·숲 테마 렌더 비용 제거(CSS filter·SVG 필터 0개, 정적 텍스처) | `0f19ac7`, `1ca1f23`, `037c0b4` | 완료·병합 |
| T-B1 | ingest 적재 도구 `export/verify/upload/status`, 합성 DATA_DIR pytest | `343f04d`, `57d4332`, `03f7c7a` | 완료·병합 (E1 에서 wrangler 지움 글자 가드·마이그레이션 확인 추가) |
| T-C1 | 알림장 API·검색·상세, 홈(S10) | `d642e76`, `fc3c49a` | 완료·병합 |
| T-C2 | 자료실·문서·검진·성장 곡선(S40~S43), `report_doc.body`(0004) | `2a22729`, `3445864`, `fb37a3f` | 완료·병합 |
| T-C3 | 가족 기록 API·입력(S20)·요약(S21)·오프라인 대기열(0005) | `f420083`, `ffa2a44` | 완료·병합 |
| T-INT | 통합: 마이그레이션 번호 정리, 문서 slug 규칙, 번들 한도 통일, e2e 정리 | `7b9cde4`, `61ec538`, `d93e8c5` | 완료 |
| T-E1 | 실제 자료 기준 UX/UI 최적화(`06` §7), 보안 P2 두 건, 최종 리뷰 반영(0006, 초기 번들 감량, 글꼴 부분 집합 점검) | `7fdc0b0` 이후 | 완료 · 독립 리뷰(≈8.1/10) 수행 |
| T-R1 | 독립 리뷰 지적 R1-1~R1-10 반영(PIN 강도, 설정 오류 잠금, 오프라인 경쟁, 행 2MB 가드, 계층별 verify_ok, 배포 제한, files 형식) | PR #6 | 완료·병합 |
| T-M4 | 운영 적재·배포: 0004~0007 → ingest(487일·496건, matches_manifest) → 설정값 → CI 자동 배포 → 무세션 401 점검 | 2026-10-04 | 완료 |
| T-M5a | 백업·복구 연습(`09` §5-1), `backup:prod`·`backup-extract.py` | 2026-10-05 | 완료 |
| T-S1 | 알림장 자동 업데이트(매일 20:00 KST, 재시도 없음, 실패는 웹앱에서만 알림): `0010_sync_run`, 워커 API `sync/start`·`sync/:id/finish`, 상태 판정(`09` §5-2), 홈 경고·설정 한 줄, e2e. 비공개 파이프라인은 별도 저장소 | 앱 부분 구현 | 구현 |

### T-Q 물어보기 (2026-10, `11`)

| 카드 | 목표 | 상태 |
|---|---|---|
| T-Q1 | 앱·서버: D1 `0008`(질문·답·의견), 세션 API, 워커 API(Bearer 토큰 전용 가드·실패 제한), 답변 스키마(`shared`)와 JSON Schema 내보내기(`npm run ask:schema`), 위급 신호 모듈, 화면 S50·S51·S91, 목업 API, e2e | 구현·리뷰 대기(보안 경계 `guard.ts`·`server/auth/worker.ts` 는 설계 담당 검토 필요) |
| T-Q2 | 집 PC 워커 `tools/ask-worker`: 10초 claim 루프, 근거 묶음, claude(Opus, 도구 없음) 호출, 독립 검토(≥9.5), Windows 작업 스케줄러 설치, 골든 평가 | 별도 작업(T-Q1 병합 후 연결) |
| T-Q4a | 물어보기 속도 1(워커만): 실패 종류 기록(`exitKind`)·로그인 만료 일시정지와 시작·해제 시험 호출(`ASK_AUTH_PAUSE`), 검토 모델 분리(`ASK_REVIEW_MODEL`), 평가 도구(`--review-model`·`--review-only`·`--score`·저장 형식 2·비교 모드·오류 단계 꼬리표·모델 ID 기록), 로그 보관 일수(`ASK_LOG_KEEP_DAYS`), claude 미리 띄우기 벤치 | 구현·리뷰 대기 |
| T-Q5 | 물어보기 대화(질문 → 대답 → 확인(재질문) → 대답): D1 `0011`(`ask_turn`·`card_updates`·`red_lock`·`origin_question_id`), 턴 API(`POST /api/ask/:id/turn`)·턴 워커 API(progress·reply·card·fail)·claim 에 턴 합치기(`ASK_TURN_CLAIM`), 후속 짧은 답(`FollowupSchema`)·카드 갱신·위급 잠금·다시 답변 흡수(`kind='reask'`), 워커 후속 파이프라인(`checkFollowup`·`ASK_FOLLOWUP_REVIEW_MODEL`)·멀티턴 평가(`--thread`), 화면(말풍선·입력창·잠금), T-Q4b 없이 먼저 만듦(ADR-0009) | 구현·리뷰 대기 |
| T-WS1 | 워커 상태 보이기·재발 방지(2026-12-10 워커가 종료 코드 1 로 조용히 죽어 질문이 접수에 12시간 넘게 멈춘 사고): 런처 반복문(0 아닌 종료 뒤 60초 쉬고 재시작 — 2026-12-10 관측: `RestartOnFailure` 는 종료코드 1 뒤 다시 시작하지 않았다), 런처의 `launcher.log`(UTC·회전), 잠금 생존 신호(mtime 30초 갱신·120초 넘으면 낡은 잠금), 종료 때 `worker.lock` 정리, 시작 로그의 코드 버전 `rev`, `ask-worker:status` 의 런처 줄, 치명 오류 `fatal` 로그(`kind`·`code`·`where`), 상세 응답 `workerSeenAt`·`claimedAt`·`waitSince`·`progressAt`, 상세 화면 「집 PC 상태」 구역(`WorkerStatus`)·목록 꺼짐 안내의 마지막 신호, S91 미리보기. 범위 밖: 워커 세부 단계를 서버로 보내는 새 API·마이그레이션·원인 추측. 브랜치 `t-ws1-worker-status` | 구현·리뷰 대기 |
| 운영 | `ASK_WORKER_TOKEN_HASH` 등록(`09` §2) → `0008` 적용(`09` §3-1d 순서) → 배포 → 워커 설치 | 관리자 |

### T-G 근거 빈칸 (2026-12, `11` §3-10)

| 카드 | 목표 | 상태 |
|---|---|---|
| T-G1 | 물어보기 근거 빈칸 조사원(워커만): 답 뒤 쉬는 차례에 다섯 걸음(찾기 → 받아오기 → 고르기 → 대조 → 검토)으로 기관 안내문 인용을 집 PC 에 모은다. 설정 6개(기본 꺼짐), 임시 근거 파일·요약 파일, 켰을 때 근거 묶음의 「새로 찾은 자료(사람 확인 전)」 구역(`12` §9, ADR-0014). 서버·화면·마이그레이션·답 스키마·새 의존성 없음. 브랜치 `t-g1-gap-research-docs`(문서) → `t-g1-gap-research`(구현). 큰 카드라 관리자 승인 뒤 병합. 보안 검토: `04` §3-3 과 찾기 호출의 플래그·환경·허용 목록은 설계 담당(Opus) 검토 | 문서 PR #37 병합 · 구현·리뷰 대기 |
| T-G2 | 앱 안 자료 찾기(ADR-0015): 답 카드의 「확보할 자료」 줄·「자료 찾아보기」·「새 자료로 다시 답 받기」, 관리자 기기에서만 보이는 설정 「찾은 자료」 확인 화면(근거로 넣기·버리기·허용 기관 주소 넣기), D1 `0014`(표 넷, `03` §2-g2), 서버 경로(`05`), 워커의 요청 집기·확보할 자료 올리기·미러 받기(`12` §10), 후속 짧은 답에도 「새로 찾은 자료」 구역, 관리자 기기 등록·켜고 끄기 도구(`09` §5-4), T-G1c 에서 넘어온 작은 것(요약 셈·워커 파일 필드·로그 셈법 문서). 기본 꺼짐. 브랜치 `t-g2-in-app-research-docs`(문서) → `t-g2-in-app-research`(구현). 큰 카드라 관리자 승인 뒤 병합. 보안 검토: `04` §3-4 의 관리자 기기 판단·웹 글 경로, `05` 「관리」 예외는 설계 담당(Opus) 검토 | 문서 PR |

### T-FB 앱 의견 (2026-12)

| 카드 | 목표 | 상태 |
|---|---|---|
| T-FB1 | 화면마다 헤더 「앱 의견」 버튼과 의견 상태: D1 `0012`(`app_feedback`, `03` §2-fb), 세션 API(`/feedback` 보내기·목록·안내·seen·confirm, `/overview` 의 `feedback`), 워커 API(`GET /worker/feedback` 커서·`POST /worker/feedback/:id/status` 열거값만), 화면(헤더 버튼·시트·설정 절·홈 한 줄·반영 안내, `06` §2-3), 집 PC 도구 `tools/admin/feedback.ts`(`09` §5-3), 백업 표 목록. 브랜치 `t-fb1-feedback-docs`(문서) → `t-fb1-feedback`(구현). 큰 카드라 관리자 승인 뒤 병합. 보안 검토: `tools/guard/bundle-allowlist.txt`·`04` §3-2 는 별도 Opus 검토 에이전트. (`T-F1` 은 이미 PR #5 가 썼다) | 완료(문서 PR #28·구현 PR #29, 2026-12-02 운영 `0012` 적용·배포) |
| T-FB2 | 화면의 버튼·기능을 「콕 집어」 남기는 앱 의견: `data-fb` 고정 아이디와 등록표 `shared/feedback-anchors.ts`(ADR-0013), 짚기 모드(배너·핀 표시·잡기 층·키보드 핀·시트 짚은 곳 줄·화면 전체, `06` §2-4), D1 `0013`(`app_feedback_context`, `03` §2-fb-2), `POST /feedback` 의 `context`·`GET /feedback` 의 `anchorId`·워커 조회의 `context`(`05`), 집 PC 도구 요약의 `build`·`anchor`·`ui`(`09` §5-3), 백업 표 목록. 브랜치 `t-fb2-pin-docs`(문서) → `t-fb2-pin`(구현). 큰 카드라 관리자 승인 뒤 병합. 보안 검토: `04` §3-2 는 별도 Opus 검토 에이전트. 위험: T-FB1 뒤 전체 JS 여유가 1.71 KB 라, 넘으면 한도를 올리기 전에 먼저 줄이고 그래도 넘으면 관리자가 정한다 | 문서 PR |
| T-MO1 | 관리자가 제안한 모션 19개를 반영하라는 지시(2026-12-08)에 따라, 그 가운데 앱 쪽 17행(M36-02·09·10·11·13·15·17·18·19·22·24·29·32·33·34·35·36)을 구현한다. 택일 묶음은 자리를 나눠 겹치지 않게 모두 넣었다(관리자 지시): 한 번만 재생하는 CSS `animation`, 테마 차이는 `themes/*.css` 에만, 줄이기 설정·선명하게 보기·진지한 영역에서 모두 꺼짐. 공용 조각(`Skeleton`·`ChangeNum`·`NewDot`·`ResultLine`·`Stepper`)과 `src/styles/motion.css`, 읽음 표시(`localStorage`, 서버 변경 없음), 디자인 미리보기(S91) 추가, `docs/design/theme-system.md` 「모션 목록」·`06` §2-5. API·마이그레이션·의존 추가 없음. 브랜치 `t-mo1-motion`. 위험: 전체 JS 한도 210 KB 에 여유가 적다(독립 검토 뒤 정리해 208.53 KB) — 모션 조각을 첫 화면 묶음에 합치고(초기 로드 116.69 KB, 기준 114.44 KB 대비 +2.25 KB, 한도 안; `small-shared` 는 지연 묶음이라 첫 화면 미리 받기 목록에 없다) 작은 공용 조각을 `vite.config.ts` 의 `small-shared` 묶음으로 모았다. 다음 카드는 먼저 줄이고 한도는 올리지 않는다 | 병합·배포(PR #33, `0deb0d5`) |
| T-MO1b | 모션 후속 정리(패널 지적 중 앱 쪽): 칩 줄 끝 처리를 고른 칩의 이벤트로 좁히고 취소도 같은 정리로 처리, `startSegSlide` 를 `src/lib/segSlide.ts` 로 떼어 `motion.tsx`·`motionCopy` 가 첫 화면 묶음에서 빠지게(초기 로드 116.69 → 115.72 KB), 작은 공용 조각 묶음 `small-shared` 에 모션 조각을 더해 전체 JS 208.53 → 208.19 KB, 선명하게 보기·진지한 영역 끄기 규칙에 `::after` 추가, 의견 목록 `.reveal`, 숫자 흔들림 클래스의 움직임 꺼짐 정리, 읽기 막대의 문서 높이 변화 대응, 실제 화면 상태 e2e(`e2e/motion-flow.spec.ts`, 로컬 chromium 전용 — CI e2e 30분 제한: 지움 안내 줄 두 곳·숫자 −/+ 후 「다음」·진행 단계 체크·흔들림 정리·배지 탭 이름), `Progress`·`segSlide` 단위 시험. 서버·API·의존·글꼴 글자 추가 없음. 브랜치 `t-mo1-followup`. 보고: 새 알림장 배지가 뜨면 아래 탭 링크 이름이 「알림장 … 새 알림장 n개」가 되어 정확한 이름 `"알림장"` 로케이터는 맞지 않는다(배지 이름은 이 카드에서 바꾸지 않음). CI e2e 가 25~30분이라 30분 제한에 자주 걸린다(PR #34 에서 3번 취소) — 제한 시간·나누어 돌리기는 관리자 결정 | 병합(PR #34, `1f7252f`) |
| T-G1d | 빈칸 판정이 찾아 둔 기관 자료를 보고, 다시 찾기는 영역·빈칸 종류 단위로(잔수리, 워커 코드·지시문만, 화면·표·API 변경 없음). 입력 문서: 인계서 T-G1d 요지 = `11` §3-10 「판정」「다시 찾기」·`12` §9-3. 판정 입력에 「찾아 둔 기관 자료」 줄(꼬리표·기관 · 제목·찾은 종류, 최대 6줄, 인용·주소·요약 없음)과 판정 지시문 한 문장, 다시 찾기 검사는 자료를 찾은 기록에 한해 (영역, 빈칸 종류)로 넓힘(`other` 영역은 주제 문구 유지, `topicKey`·`needKey`·대기줄 중복 거르기는 그대로). 수용 기준: A1 다시 찾기 열쇠 4갈래(ⓐ 찾은 기록은 주제가 달라도 건너뜀 ⓑ 빈손은 주제가 다르면 찾음 ⓒ `other` 는 주제까지 같아야 건너뜀 ⓓ 주제 빈 관리자 주소 기록은 세지 않음) · A2 가족 요청 경로 같은 열쇠 · A3 `needKey` 결과 불변 · A4 판정 입력의 줄·누출 없음·종류 고르기에는 없음 · A5 판정 지시문 · A6 `npm run check`·`npm run guard`. 브랜치 `t-g1d-judge-found`(문서와 구현 한 PR) | 구현·리뷰 대기 |
| T-CX1 | 질문 상세 화면 다시 만들기(S51, 정본 `docs/design/ask-thread.md`): 위에서 아래로 이어지는 대화 줄기(`AskThread`·`threadItems`), 첫 화면 답 카드(`ThreadAnswer`)·「자세히 보기」·「이전 답과 비교」, 맨 아래 sticky 한 줄(`AskDock`: 메뉴 · 입력 · 보내기), 메뉴 시트(`AskSheet`·`AskMenu`·`AskSheets`), 자료 캡슐 하나(`ResearchSection`), 관리자 기기만 찾은 자료 검토 시트(`FoundReview`, 설정과 공용 `FoundParts`), 이 화면에서만 하단 탭 숨김, 위급 붉은 고정 줄·전체 펼침(행동 구획 먼저), 처음 자리(PUSH/POP 구분). `Conversation`·`ChatInput` 삭제. 서버·API·마이그레이션·답 스키마·의존·글꼴 글자 추가 없음. 브랜치 `t-cx1-ask-thread` | 구현·리뷰 대기 |
| T-CX2 | 후속 답 읽기 쉽게(인계서 `HANDOFF_T-CX2_followup_readability`, 보고서 R2): 지시문 `prompts/followup.md` 에 결론 먼저(첫 1~2문장)·이유 문단 나눔(빈 줄)·위급 안내 우선·확인 전 결론 문장 단서·단서 한 번 규칙, 점검표 `review-followup.md` 11번, 말풍선(`ChatBubble.tsx`)이 빈 줄로 문단을 나눠 그리고 첫 문단을 굵게, 근거 목록에 ref 원문 대신 종류 표시(`evidenceLabel`, 7종), 기록에 `link` 보이기. 규격(`followup.schema.json`·`shared/ask-schema.ts`)·첫 답 카드·서버·의존 변경 없음. 수용 기준 A1~A7(A6 골든 평가는 OPS 세션). 브랜치 `t-cx2-followup-readability` | 구현·리뷰 대기 |
| T-K1 | 비상구: 부모 위기 안내(`shared/crisis.ts`·`server/ask/crisis.ts`, 답 종류 `crisis`, 위기 카드 S50·S51)와 위급 낱말 4개(알레르기·목에 걸림·화상·추락, 응급 절 H·I). 새 표·API·의존 없음(`11` §3-12, `05`·`06`·`12`) | 수용 기준 A1~A11(`11` §3-12 의 판정표·흐름표를 시험이 확인). 문서 PR 먼저, 배포는 서버 → 워커 |
| T-K2 | 고르기: 지식 보기 `v_knowledge` 의 주제 표시로 근거 줄을 고르고, 이정표 구역 B-4, 주제 사전 26개, 빈칸 종류 6개, `subject_near` 로 관찰 거르기, 선택값 `CHILD_GESTATION_WEEKS`(`11` §3-2). 화면 코드·API 모양·마이그레이션·의존 변경 없음. 근거 DB 의 보기는 관리자가 만든다. 배포는 서버 → 워커. 브랜치 `t-k2-pick`(문서와 구현 한 PR) | A1 보기 13칸과 근거 DB 검사 통과(관리자 쪽) · A2 말·또래·손 쓰기 질문에 그 점검표의 이정표가 실린다 · A3 점검표에 없는 주제는 「없음」 한 줄이고 다른 점검표 번호가 B-4·refs 에 없다 · A4 질문 확장이 성공한 말 질문·새 주제 질문(확장이 공격 행동을 말하지 않음)에 공격 행동 자료 0건 · A5 질문 확장이 실패했거나 공격 행동을 말하면 바꾸기 전에 뽑힌 번호가 모두 남는다(떼쓰기·편식·때리기·물기·할퀴기·차기) · A6 관리자가 실제 자료로 A2~A5 확인 · A7 8·72개월은 B-4 없음, 9·47·48·59·60·71개월은 9·36·48·48·60·60개월 점검표 · A8 `subject_near=0` 제외, 옛 캐시 다시 만들기 · A9 보기 없는 DB 는 지금과 같다 · A10 refs 일치, 예산을 넘겨도 B-4 유지 · A11 태어난 주수는 이정표에만, 조사용 환경에 주수 없음 · A12 주제 26개가 네 곳에서 같다 · A13 빈칸 종류 6개 · A14 `npm run check`·`guard`·`size:check`·pytest·ruff |

다음(M5 남은 것): ① 조부모 사용 테스트(관리자, `08` §6 사용성) ② 현행 정적 사이트 전환(D-03, INC-01 종료) ③ 키즈노트 증분은 v1 절차(`07` §3)로 계속.
M4~M5 카드는 M3 종료 시 작성한다(실제 자료 적재 결과를 보고 확정). 위 표가 M4 진행분이다.

## 4. 결정 목록

| ID | 결정 | 상태 | 날짜 |
|---|---|---|---|
| D-01 | 저장소 공개 + 자료 분리 | **확정** | 2026-09-28 |
| D-02 | 접속 보호는 PIN 유지 (서버 검증으로 구현). 생일 아닌 6자리 이상 권고 | 확정 / 권고 대기 | 2026-09-28 |
| D-03 | 현행 사이트는 신규 앱 완성까지 유지(INC-01 위험 수용) | 확정 | 2026-09-28 |
| D-04 | 저장소 라이선스 (MIT / 비공개 저작권 유지) | **대기** | — |
| D-05 | 알림장 검색 FTS5 trigram 도입 | M3 스파이크 후 | — |
| D-06 | 키즈노트 주간 자동 수집(v2) — 약관 확인 포함 | M5 후 | — |
| D-07 | 1차 범위 = F0~F5 전체 | 확정 | 2026-09-28 |

## 5. 위험

| 위험 | 가능성 | 영향 | 대응 |
|---|---|---|---|
| 공개 저장소로 자료 유출 | 중 | 매우 큼 | 가드 3중(pre-commit·CI·리뷰), fixture 규칙 |
| 키즈노트 API 변경·차단 | 중 | 중 | 수집 실패해도 앱은 기존 자료로 동작, 수집만 수정 |
| 무료 한도 정책 변경 | 낮 | 중 | 월간 사용량 점검 O-04, 데이터는 SQL 로 이식 가능 |
| 조부모 사용 어려움 | 중 | 중 | M5 사용 테스트, 큰 글씨 모드 |
| 4자리 PIN 추측 | 중 | 큼 | 시도 제한 + PIN 교체 권고 |
