# 03. 데이터 모델

## 1. 자료 등급

| 등급 | 뜻 | 예 | 둘 수 있는 곳 |
|---|---|---|---|
| **S0 공개** | 누구에게 보여도 무방 | 코드, 설계, 합성 fixture, 논문 서지(제목·DOI) | GitHub 공개 저장소 |
| **S1 가족** | 아이·가족·다른 아이·교사 식별 가능 | 알림장 본문·댓글, 관측 인용, 보고서, 가족 기록, 기록자 이름, 앱 의견 글(T-FB1) | Drive, D1, R2 |
| **S2 민감** | 건강·식별번호 | 검진 결과, 결과통보서 사진(주민번호 일부·의사명) | Drive, D1, R2(별도 접두어 `s2/`) |

- S1·S2 는 **어떤 형태로도** 공개 저장소·정적 배포물·로그·오류 메시지·CI 출력에 나가지 않는다.
- 근거 DB(이정표·논문·규준)는 S0 성격이지만 **관측 인용과 섞인 파생물(tracking·wiki·guide·report)은 S1** 이다. 단순화를 위해 1차에서는 근거 DB 도 D1 로만 적재한다.

## 2. D1 스키마 (마이그레이션 `0001_init.sql`)

```sql
-- 메타: 적재 이력. 화면의 "마지막 동기화" 와 건수 대조의 근거
CREATE TABLE ingest_run (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,          -- ISO8601 UTC
  finished_at   TEXT,
  source_commit TEXT NOT NULL,          -- Drive 저장소 git HEAD
  status        TEXT NOT NULL CHECK (status IN ('running','ok','failed')),
  counts_json   TEXT NOT NULL,          -- {"note_days":483,"reports":492,"comments":728,...}
  verify_json   TEXT NOT NULL           -- 기존 verify_* 결과 요약
);

-- 알림장: 하루 1행(같은 날 여러 건은 note_item 으로)
CREATE TABLE note_day (
  date        TEXT PRIMARY KEY,         -- YYYY-MM-DD (원 날짜, 시간대 변환 없음)
  class_name  TEXT NOT NULL,
  age_months  INTEGER NOT NULL,
  n_reports   INTEGER NOT NULL,
  n_images    INTEGER NOT NULL,
  n_comments  INTEGER NOT NULL,
  first_line  TEXT NOT NULL
);
CREATE TABLE note_item (
  report_id   INTEGER PRIMARY KEY,      -- 키즈노트 report id
  date        TEXT NOT NULL REFERENCES note_day(date),
  author_role TEXT NOT NULL,            -- 교사/원장/엄마 (실명은 저장 안 함)
  direction   TEXT NOT NULL CHECK (direction IN ('to_home','to_center')),
  weather     TEXT,
  posted_at   TEXT NOT NULL,            -- KST 문자열
  body        TEXT NOT NULL
);
CREATE TABLE note_comment (
  id          INTEGER PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES note_item(report_id),
  who         TEXT NOT NULL CHECK (who IN ('parent','teacher')),
  posted_at   TEXT NOT NULL,
  body        TEXT NOT NULL
);
CREATE INDEX idx_note_item_date ON note_item(date);

-- 근거·관측 (evidence/·tracking/ 파생)
CREATE TABLE milestone (
  evidence_id TEXT PRIMARY KEY, domain_ko TEXT NOT NULL, age_month INTEGER NOT NULL,
  milestone_ko TEXT NOT NULL, source_id TEXT NOT NULL
);
CREATE TABLE observation (
  id INTEGER PRIMARY KEY, evidence_id TEXT NOT NULL REFERENCES milestone(evidence_id),
  date TEXT NOT NULL, age_months INTEGER NOT NULL, section TEXT NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('HIGH','MED')),
  subject_near INTEGER NOT NULL, snippet TEXT NOT NULL
);
CREATE TABLE growth_ref (               -- WHO/KR 기준표 (S0)
  growth_id TEXT PRIMARY KEY, source_id TEXT NOT NULL, measure TEXT NOT NULL,
  sex TEXT NOT NULL, age_month INTEGER NOT NULL,
  l REAL, m REAL, s REAL, p3 REAL, p50 REAL, p97 REAL
);

-- 검진·계측 (S2)
CREATE TABLE checkup (
  id INTEGER PRIMARY KEY, round_label TEXT NOT NULL,   -- '30~36개월용'
  exam_date TEXT NOT NULL, age_months INTEGER NOT NULL,
  overall TEXT NOT NULL, remarks TEXT,                  -- 결과지 문구 그대로(P1)
  dev_result TEXT NOT NULL, source_image_key TEXT       -- R2 s2/… 키
);
CREATE TABLE measurement (
  id INTEGER PRIMARY KEY, checkup_id INTEGER REFERENCES checkup(id),
  measured_on TEXT NOT NULL, measure TEXT NOT NULL CHECK (measure IN ('height_cm','weight_kg','head_circ_cm','bmi')),
  value REAL NOT NULL, sheet_percentile INTEGER,        -- 결과지에 인쇄된 값
  read_status TEXT NOT NULL CHECK (read_status IN ('CONFIRMED','UNCERTAIN')),
  condition_note TEXT                                    -- 예: '옷 입고 측정'
);

-- 가족 기록 (앱에서 입력)
CREATE TABLE log_type (                 -- 종류 정의: 코드 배포 없이 추가(F2-1)
  code TEXT PRIMARY KEY, label_ko TEXT NOT NULL, schema_json TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE family_log (
  id          TEXT PRIMARY KEY,         -- 클라이언트 UUIDv7 (오프라인 재전송 멱등)
  type        TEXT NOT NULL REFERENCES log_type(code),
  occurred_on TEXT NOT NULL,            -- 기록 대상 날짜
  recorder    TEXT NOT NULL,            -- 엄마/아빠/할머니/할아버지/이모
  payload     TEXT NOT NULL,            -- schema_json 으로 검증된 JSON
  note        TEXT,
  created_at  TEXT NOT NULL, updated_at TEXT NOT NULL,
  deleted_at  TEXT,                     -- 소프트 삭제(F2-3)
  device_id   TEXT NOT NULL
);
CREATE INDEX idx_log_type_date ON family_log(type, occurred_on);

-- 보고서 메타. 본문은 D1 body 칸(R2 활성화 전, 0004_report_doc_body.sql; 목록 설명 summary 는 0007_report_doc_summary.sql). body 가 NULL 이면 r2_key 로 R2 에서 읽는다
CREATE TABLE report_doc (
  slug TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('html','markdown')),
  r2_key TEXT NOT NULL, generated_at TEXT NOT NULL, source_commit TEXT NOT NULL,
  verify_ok INTEGER NOT NULL, sha256 TEXT NOT NULL,
  body TEXT,                             -- 0004: 문서 원문(행당 2MB 미만). body 가 있으면 r2_key = ''
  summary TEXT      -- 0007(R1-10): 목록 카드 한 줄 설명(≤200자). 적재가 계산, NULL 이면 API 가 본문에서 만든다
);
-- 묶음(보고서·가이드·위키)은 열이 아니라 slug 규칙: `-`/`_` 로 나눈 **첫 마디**가 guide 또는 wiki 면 그 묶음, 아니면 보고서. 적재 도구가 slug 를 `<폴더>-<번호|영문 이름>` 으로 만든다(`guide/05-제목.md` → `guide-05`, 한글만 있는 이름은 해시 6자, 겹치면 `-2`). 앱 링크 `/library/doc/guide-05#3-1`.
-- app_setting 키(성장 곡선): child_birth_date(YYYY-MM-DD, 만 개월 계산), child_sex('F'|'M', 기준표 선택. 기본 F).
-- measurement.measure 'head_circ_cm' 은 API 에서 'head_cm' 으로 노출한다.

-- 보안
CREATE TABLE auth_attempt (ip_hash TEXT NOT NULL, at TEXT NOT NULL, ok INTEGER NOT NULL);
CREATE INDEX idx_auth_attempt ON auth_attempt(ip_hash, at);
CREATE INDEX idx_auth_attempt_at ON auth_attempt(at, ok);   -- 0003, 전역 잠금 집계·정리용
CREATE TABLE app_setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- session_epoch 등
```

### 설계 메모
- **적재 대응(T-B1)**: 원본 → 테이블 칸 대응은 `07` §4 표. 스키마가 원본을 담지 못했던 곳은 두 가지뿐이다. (1) `report_doc.body` — R2 가 없어 문서 원문을 둘 곳이 없었다(마이그레이션 0004). (2) `note_comment.id` — 원본에 댓글 id 가 없어 `report_id*1000 + 순번` 으로 만든다(스키마 변경 없음, 댓글은 알림장당 999개까지). `growth_ref` 는 L·M·S·p3·p50·p97 만 담고 다른 백분위(p5~p95)·단위는 담지 않는다.
- **긴 본문**: D1 문장 한도(100KB)를 넘는 문자열 칸은 적재가 나눠 붙이므로(`07` §4) 앱은 신경 쓰지 않는다.
- **교사·다른 보호자 실명은 적재하지 않는다**(`author_role` 만). 알림장 본문 속 다른 아이 이름은 원문이라 그대로 두되 S1 로 취급한다.
- 검색(F4)은 1차에서 `LIKE` 로 충분하다(483행, 행 크기 작음, D1 `LIKE` 패턴 50바이트 제한 → 입력 길이 제한 40자). 한국어 부분 일치용 FTS5 trigram 은 M3 스파이크로 검증 후 도입 여부 결정(D-05).
- 날짜: 알림장 `date` 는 원 날짜, 시각은 KST 문자열(기존 `EXTRACTION.md` §4 와 동일).

### 2-ask. 물어보기 표 (마이그레이션 `0008_ask.sql`, T-Q1, 설명은 `11`)

```sql
CREATE TABLE ask_question (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asked_by TEXT NOT NULL,                 -- 기록자 이름(기존 기록자 체계, 1~12자)
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  status TEXT NOT NULL CHECK (status IN ('pending','claimed','answering','reviewing','done','failed')),
  red_flag INTEGER NOT NULL DEFAULT 0,    -- 결정적 키워드 검사(server/ask/redflags.ts). 1 이면 답은 10단계 고정
  created_at TEXT NOT NULL,               -- ISO8601 UTC 고정 폭(문자열 비교 = 시간 순서)
  claimed_at TEXT, lease_until TEXT,      -- 워커가 집은 시각 / 리스(5분) 끝. 지나면 다시 집을 수 있다
  attempts INTEGER NOT NULL DEFAULT 0,    -- 집은 횟수. 3 이면 더는 집지 않는다
  fail_code TEXT, updated_at TEXT NOT NULL, deleted_at TEXT   -- 소프트 삭제
);
CREATE INDEX idx_ask_question_status ON ask_question(status, created_at);

CREATE TABLE ask_answer (
  question_id INTEGER PRIMARY KEY REFERENCES ask_question(id),
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 10),
  answer_json TEXT NOT NULL CHECK (length(answer_json) <= 61440),   -- shared/ask-schema.ts AnswerSchema 로 검증된 JSON
  review_score REAL, model TEXT,
  wait_ms INTEGER, work_ms INTEGER, total_ms INTEGER,               -- 질문→집음 / 집음→업로드(워커 보고) / 질문→게시(서버 계산)
  created_at TEXT NOT NULL
);

CREATE TABLE ask_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES ask_question(id),
  by TEXT NOT NULL, helpful INTEGER CHECK (helpful IN (0, 1)),      -- 도움이 됐어요(1)/아니에요(0)/없음(NULL)
  note TEXT CHECK (note IS NULL OR length(note) <= 500),            -- 「해 봤어요」 메모
  created_at TEXT NOT NULL
);

CREATE TABLE worker_auth_fail (at TEXT NOT NULL);                   -- 워커 토큰 실패 기록(PIN 의 auth_attempt 와 별도 집계)
```

### 2-ask-2. 물어보기 2차 표 (마이그레이션 `0009_ask_feedback_v2.sql`, T-Q3)

```sql
CREATE TABLE ask_vote (                      -- 사람당 질문당 한 표(바꾸기 가능, 같은 표를 다시 누르면 삭제)
  question_id INTEGER NOT NULL REFERENCES ask_question(id),
  by TEXT NOT NULL,
  helpful INTEGER NOT NULL CHECK (helpful IN (0, 1)),
  reason TEXT CHECK (reason IS NULL OR (helpful = 0 AND length(reason) <= 200)),   -- 👎 때만
  updated_at TEXT NOT NULL,
  PRIMARY KEY (question_id, by)
);
CREATE TABLE ask_answer_history (            -- 다시 답변 때 이전 답을 옮긴다(버전 1부터, 최신 답은 ask_answer)
  question_id INTEGER NOT NULL REFERENCES ask_question(id),
  version INTEGER NOT NULL,
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 10),
  answer_json TEXT NOT NULL CHECK (length(answer_json) <= 61440),
  review_score REAL, model TEXT, total_ms INTEGER, created_at TEXT NOT NULL,
  PRIMARY KEY (question_id, version)
);
ALTER TABLE ask_question ADD COLUMN reask_count INTEGER NOT NULL DEFAULT 0;      -- 질문당 최대 3
ALTER TABLE ask_question ADD COLUMN reask_reason TEXT CHECK (reask_reason IS NULL OR length(reask_reason) <= 300);
ALTER TABLE ask_question ADD COLUMN reask_by TEXT;
ALTER TABLE ask_question ADD COLUMN reask_at TEXT;   -- 마지막 요청 시각(명세 보강): 대기·소요 시간을 이 시각부터 센다
```
- **데이터 이동**: 마이그레이션이 `ask_feedback.helpful` 이 있는 행을 `ask_vote` 로 옮긴다(같은 사람은 마지막 값). `ask_feedback` 은 **메모 전용**으로 남고 `helpful` 열은 더 쓰지 않는다(지우지 않음: 되돌릴 수 있게). 옮긴 표에는 이유가 없다.
- `reask_reason` = 「선택지」 또는 「선택지 · 자유 글」(선택지 4종: 너무 일반적이에요 / 이미 해 봤어요 / 우리 상황과 달라요 / 더 자세히 알고 싶어요). 다시 답변이 시작되면 `ask_answer` 의 현재 행을 `ask_answer_history` 로 옮기고 지운다(그동안 질문은 `pending`) — **T-Q5(`0011`) 이전 방식**이다. T-Q5 부터는 질문을 되돌리거나 답을 지우지 않고, 카드 갱신 때 `ask_answer` 를 UPDATE 하면서 이전 카드를 이력으로 옮긴다(아래 2-ask-3).
- 백업 추출(`tools/admin/backup-extract.py`)의 앱 표 목록에 `ask_vote`·`ask_answer_history` 가 들어 있다(`09` §5-1).
- 표·메모·이력은 가족 자료(S1)다. 로그·오류에 쓰지 않는다.

- app_setting 키: `ask_worker_seen_at`(워커 생존 표시, 최대 60초에 한 번 갱신), `ask_worker_locked_until`(토큰 실패 잠금 해제 시각).

### 2-sync. 자동 업데이트 기록 (마이그레이션 `0010_sync_run.sql`, T-S1)
```sql
CREATE TABLE sync_run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,          -- 집 PC 가 보고한 시작 시각(ISO UTC, 서버가 현재 -2일 ~ +10분 안만 받는다)
  finished_at TEXT,                  -- 끝 보고를 받은 서버 시각
  status TEXT NOT NULL CHECK (status IN ('running','ok','no_new','failed')),
  stage TEXT,                        -- fetch|merge|build|verify|media|downstream|commit|ingest|report
  code TEXT,                         -- ^[a-z0-9_]{1,40}$ (사유 코드)
  new_reports INTEGER, new_comments INTEGER,
  last_note_date TEXT,               -- YYYY-MM-DD
  created_at TEXT NOT NULL
);
```
- 본문·이름·키즈노트 응답은 담지 않는다(상태·단계·코드·건수·날짜뿐). **90일 지난 행은 `POST /api/worker/sync/start` 때 지운다.**
- **백업 복원 대상이 아니다**: 다시 만들 수 있는 로그라 `tools/admin/backup-extract.py` 의 앱 표 목록에 넣지 않는다(복원하면 지난 실행 기록이 오늘 상태를 오도한다).
- 상태 판정은 저장하지 않고 읽을 때 계산한다(`server/lib/sync-state.ts`, `09` §5-2).
- 질문 본문·답은 가족 자료(S1)다. 로그·오류 응답에 쓰지 않는다.

### 2-ask-3. 물어보기 대화 표 (마이그레이션 `0011_ask_turn.sql`, T-Q5, 설명은 `11`)

한 턴 = 가족이 보낸 후속 질문(`followup`) 또는 👎 이유로 카드를 다시 만드는 요청(`reask`) 하나. 질문 행은 대화 내내 `done` 이고, 진행 상태는 턴에 둔다.

```sql
CREATE TABLE ask_turn (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES ask_question(id),
  seq INTEGER NOT NULL,                     -- 질문 안의 순번(1부터, 위급 턴도 센다). UNIQUE(question_id, seq)
  kind TEXT NOT NULL CHECK (kind IN ('followup','reask')),
  asked_by TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 1000),   -- reask 의 자유 글은 비어 있을 수 있다
  reask_reason TEXT CHECK (reask_reason IS NULL OR length(reask_reason) <= 300),
  red_flag INTEGER NOT NULL DEFAULT 0,      -- 위급 후속(한도·동시 1건·카드 갱신 횟수에서 제외, claim 최우선)
  status TEXT NOT NULL CHECK (status IN ('pending','claimed','answering','reviewing','done','failed')),  -- 짧은 답 단계(카드만 만드는 턴은 처음부터 'done')
  reply_json TEXT CHECK (reply_json IS NULL OR length(reply_json) <= 8192),   -- shared/ask-schema.ts FollowupSchema. reask·위급 턴은 NULL
  review_score REAL,
  card_status TEXT NOT NULL DEFAULT 'none' CHECK (card_status IN ('none','pending','done','failed')),  -- 카드 단계
  card_version INTEGER,                     -- 이 턴이 만든 카드 번호(= 이력 이동 뒤 최신 이력 번호 + 1)
  card_attempts INTEGER NOT NULL DEFAULT 0, card_lease_until TEXT,   -- 카드 단계 회계(짧은 답 단계의 attempts·lease_until 과 따로)
  card_note TEXT,                           -- 카드를 갱신하지 않은 이유 'limit'(3번 사용) | 'redlock'(위급 잠금)
  card_fail_code TEXT,
  card_reason TEXT CHECK (card_reason IS NULL OR length(card_reason) <= 160),  -- 짧은 답이 낸 cardUpdate.reason
  reply_model TEXT, card_model TEXT,
  created_at TEXT NOT NULL, replied_at TEXT, claimed_at TEXT, lease_until TEXT,
  attempts INTEGER NOT NULL DEFAULT 0, fail_code TEXT,
  wait_ms INTEGER, work_ms INTEGER,         -- 짧은 답 단계: 질문→집음 / 집음→확정(워커 보고)
  card_work_ms INTEGER, total_ms INTEGER,   -- 카드 단계 작업 시간 / 턴 생성→마지막 단계 끝(서버 계산)
  updated_at TEXT NOT NULL, deleted_at TEXT,
  -- T-Q4b 용(0011 에 만들어 두지만 T-Q5 는 쓰지 않는다): 초안 게시·서버 냉각·인증 환급
  draft_json TEXT CHECK (draft_json IS NULL OR length(draft_json) <= 61440), draft_at TEXT, draft_ms INTEGER,
  retry_after TEXT, auth_refunds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ask_turn_status ON ask_turn(status, created_at);
CREATE INDEX idx_ask_turn_card_status ON ask_turn(card_status, created_at);
CREATE UNIQUE INDEX idx_ask_turn_question_seq ON ask_turn(question_id, seq);

ALTER TABLE ask_question ADD COLUMN card_updates INTEGER NOT NULL DEFAULT 0;   -- 카드 갱신 횟수(일반 후속의 cardUpdate 와 reask 합쳐 최대 ASK_REASK_MAX=3, 위급 갱신은 세지 않음)
ALTER TABLE ask_question ADD COLUMN red_lock INTEGER NOT NULL DEFAULT 0;       -- 위급 잠금: 카드는 10단계로 굳는다(해제 경로 없음). 서버는 red_flag OR red_lock 으로 본다
ALTER TABLE ask_question ADD COLUMN origin_question_id INTEGER;                -- 대화 중 위급 글이 와서 새 위급 질문으로 이어진 경우 원 질문 번호
UPDATE ask_question SET card_updates = reask_count, red_lock = red_flag;       -- 기존 행 이행
```

- **활성 턴**(입력 잠금·`threadActive`·홈 대기 수): `status IN ('pending','claimed','answering','reviewing') OR card_status = 'pending'`(삭제 안 된 턴).
- **카드 갱신**: 서버가 한 묶음에서 현재 `ask_answer` 를 `ask_answer_history` 로 옮기고(`INSERT … SELECT`, 버전은 `MAX+1`) `ask_answer` 를 UPDATE 한다(DELETE 없음). 시간 열(`wait_ms`·`work_ms`·`total_ms`)은 첫 답의 값을 둔다.
- `reask_count` 는 「다시 답변 요청 수」(reask 턴을 만들 때 +1), `card_updates` 는 「실제로 갱신된 카드 수」(`/card` 성공 때 +1, 위급 턴은 제외)이며 한도 판정은 `card_updates` 만 쓴다.
- 질문·턴 본문과 짧은 답은 가족 자료(S1)다. 로그·오류에 쓰지 않는다. 질문 삭제(소프트)는 같은 묶음에서 그 질문의 턴도 `deleted_at` 을 채운다.
- 백업 추출(`tools/admin/backup-extract.py`)의 앱 표 목록에 `ask_turn` 이 들어 있다(질문 뒤, `09` §5-1).

### 2-fb. 앱 의견 표 (마이그레이션 `0012_app_feedback.sql`, T-FB1, 화면은 `06` §2-3, API 는 `05` 「앱 의견」)

가족이 앱 화면에 남기는 의견(안 돼요·불편해요·있으면 좋겠어요)과 그 처리 상태. 번호 `0012` 는 이 문서를 쓸 때(main `c4f759e`)의 다음 번호다. 다른 카드가 먼저 `0012` 를 쓰고 병합되면 구현 PR 이 그 다음 번호로 바꾸고 이 줄도 고친다.

```sql
CREATE TABLE app_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  by TEXT NOT NULL,                          -- 기록자(shared 의 RECORDERS 값만, 서버가 검사)
  device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 1 AND 64),   -- 보낸 기기(가족 기록의 deviceId 와 같은 값)
  kind TEXT NOT NULL CHECK (kind IN ('broken','awkward','wish')),      -- 안 돼요 · 불편해요 · 있으면 좋겠어요
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  route TEXT NOT NULL CHECK (length(route) BETWEEN 1 AND 200 AND instr(route, '?') = 0 AND instr(route, '#') = 0),  -- 경로만(서버가 ^/[A-Za-z0-9/_.~%-]{0,199}$ 로 검사)
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 32),   -- package.json version
  build TEXT NOT NULL CHECK (length(build) <= 16),                         -- 배포 커밋 앞 7자리, 빌드 환경값이 없으면 빈 값 ''
  viewport_w INTEGER NOT NULL CHECK (viewport_w BETWEEN 1 AND 10000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','queued','doing','done','wont')),
  wont_reason TEXT CHECK ((status = 'wont' AND wont_reason IN ('dup','exists','scope','later'))
                       OR (status <> 'wont' AND wont_reason IS NULL)),
  card TEXT CHECK (card IS NULL OR (length(card) BETWEEN 3 AND 32 AND card GLOB 'T-*')),   -- 카드 ID, 서버가 ^T-[A-Z0-9-]+$ 로 검사
  reopen_count INTEGER NOT NULL DEFAULT 0,   -- 「아직 안 돼요」 횟수
  confirm TEXT CHECK (confirm IS NULL OR confirm IN ('ok','still')),
  done_seen_at TEXT,                         -- 반영 안내를 보인 시각
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,                  -- 상태·확인이 바뀔 때마다
  family_at TEXT NOT NULL                    -- 가족 쪽 변경 시각(보내기·「아직 안 돼요」 때만). 워커 커서 기준
);
CREATE INDEX idx_app_feedback_family ON app_feedback(family_at, id);
CREATE INDEX idx_app_feedback_by ON app_feedback(by, created_at);
CREATE INDEX idx_app_feedback_device ON app_feedback(device_id, created_at);
CREATE INDEX idx_app_feedback_created ON app_feedback(created_at);
```

- **상태**: `new`(정리 전) → `queued`(정리 끝, 차례 기다림) → `doing` → `done` 또는 `wont`. 가족 화면 낱말은 `new`·`queued` = 받았어요, `doing` = 고치는 중, `done` = 고쳤어요, `wont` = 이번엔 안 해요 + 사유 문구(`06` §2-3). `new` 로 되돌리는 길은 가족의 「아직 안 돼요」뿐이다(워커는 `new` 를 쓰지 못한다).
- **사유 코드**: `dup` 이미 다른 의견과 같아요 · `exists` 이미 있는 기능이에요 · `scope` 지금은 계획 밖이에요 · `later` 나중에 다시 볼게요. 자유 글 칸은 없다. 워커가 `wont` 가 아닌 상태로 바꾸면 같은 UPDATE 에서 `wont_reason` 을 비운다(위 CHECK).
- **「아직 안 돼요」**(`confirm=still`): 한 UPDATE 에서 `status='new'`, `reopen_count+1`, `done_seen_at=NULL`, `confirm=NULL`, `updated_at`·`family_at` = 지금. 그래서 `confirm='still'` 은 표에 남지 않는다(열거값에만 있다). 「잘 돼요」는 `confirm='ok'`.
- **다시 `done`**: 워커가 `done` 이 아닌 의견을 `done` 으로 바꾸면 같은 UPDATE 에서 `done_seen_at`·`confirm` 을 비운다. 그래서 다시 고친 의견은 안내가 다시 뜬다. 이미 `done` 인 의견에 `done` 을 또 보내면 아무것도 비우지 않는다.
- **시각**: 모두 서버 시각 `new Date().toISOString()`(24자 고정 형식)이다. 커서 `(family_at, id)` 의 글자 비교가 시각 순서와 같으려면 형식이 하나여야 한다.
- **보관**: 지우는 경로(API·소프트 삭제)를 두지 않는다. 지워야 하면 관리자가 D1 에서 직접 지운다.
- **등급**: `body` 는 S1 이다. 시트가 「아이 이야기는 적지 않아요」라고 안내하지만 가족이 아이 이야기를 쓸 수 있으므로 가족 기록과 같게 다룬다. 로그·오류 응답·저장소·PR 에 쓰지 않는다. `by`(기록자 이름)도 S1 이라 워커 API 로 내보내지 않는다(`05`).
- 백업 추출(`tools/admin/backup-extract.py`)의 앱 표 목록에 `app_feedback` 이 들어 있다(`ask_turn` 뒤, `09` §5-1).

### 2-fb-2. 앱 의견 짚은 곳·화면 상태 (마이그레이션 `0013_app_feedback_context.sql`, T-FB2, 화면은 `06` §2-4, API 는 `05` 「앱 의견」, ADR-0013)

새 화면(T-FB2 판)에서 보낸 의견 하나에 한 행이다. 「화면 전체」로 보낸 의견도 화면 상태는 남긴다(이때 `anchor_id` 는 NULL). 캐시된 옛 화면(T-FB1 판)이 `context` 없이 보낸 의견에는 행이 없다. 기존 `app_feedback` 은 바꾸지 않는다. 번호 `0013` 은 이 문서를 쓸 때(main `4fe8761`)의 다음 번호다. 다른 카드가 먼저 `0013` 을 쓰고 병합되면 구현 PR 이 그 다음 번호로 바꾸고 `0013` 이 적힌 곳(`03`·`09`·`10`)도 함께 고친다.

```sql
CREATE TABLE app_feedback_context (
  feedback_id INTEGER PRIMARY KEY REFERENCES app_feedback(id),
  anchor_id TEXT CHECK (anchor_id IS NULL OR length(anchor_id) BETWEEN 1 AND 124),   -- 짚은 요소 아이디 또는 화면 아이디. NULL = 화면 전체, 또는 서버가 모르는 아이디라 버림
  trail TEXT NOT NULL DEFAULT '[]' CHECK (length(trail) BETWEEN 2 AND 600 AND json_valid(trail) AND json_type(trail) = 'array'),   -- 짚은 요소를 뺀 조상 아이디들의 JSON 배열(바깥 → 안쪽, 4개 이하)
  item_index INTEGER CHECK (item_index IS NULL OR item_index BETWEEN 0 AND 999),    -- 같은 아이디 요소 가운데 화면 뿌리 안 문서 순서로 몇 번째(0부터, `06` §2-4)
  theme TEXT NOT NULL CHECK (length(theme) BETWEEN 1 AND 16),                       -- 테마 id(서버 zod 가 FEEDBACK_THEMES 로 검사. 표는 길이만 본다)
  scheme TEXT NOT NULL CHECK (scheme IN ('light','dark')),                          -- 실제 적용된 밝기
  contrast INTEGER NOT NULL CHECK (contrast IN (0, 1)),                             -- 선명하게 보기
  large_text INTEGER NOT NULL CHECK (large_text IN (0, 1)),                         -- 큰 글씨
  viewport_h INTEGER NOT NULL CHECK (viewport_h BETWEEN 1 AND 10000),
  dropped INTEGER NOT NULL DEFAULT 0 CHECK (dropped BETWEEN 0 AND 5)                -- 서버가 모르는 아이디라 버린 개수(버린 값은 저장하지 않는다)
);
CREATE INDEX idx_app_feedback_context_anchor ON app_feedback_context(anchor_id);
```

- **아이디**: 화면 아이디(`^[a-z][a-z0-9-]{0,23}$`)와 요소 아이디(`^[a-z][a-z0-9-]{0,23}(\.[a-z0-9-]{1,24}){1,4}$`, 124자 이하) 두 종류다(`06` §2-4). 서버는 등록표 `shared/feedback-anchors.ts`(`retired` 포함)에 있는 아이디만 저장한다. 그래서 `anchor_id`·`trail` 에는 저장소에 커밋된 고정 문자열만 들어간다(가족 입력이나 화면 글자가 아니다).
- **테마 칸**: 표는 길이만 검사한다. 테마를 더할 때 마이그레이션이 필요 없게 하기 위해서다. 값 검사는 서버 zod(`FEEDBACK_THEMES`, ADR-0013)가 한다.
- **함께 저장**: 의견 행과 이 행은 D1 `batch` 하나로 함께 저장되거나 함께 실패한다. `feedback_id` 는 같은 batch 안 앞 문장의 `last_insert_rowid()` 다. 이 저장소에서 처음 쓰는 패턴이라 구현 PR 이 로컬 D1(`npm run dev:api`)에서 두 행이 함께 저장되고 함께 실패하는지 확인해 PR 에 적는다.
- **지우기**: 외래 키 때문에 의견 행을 지우려면 이 표의 행을 먼저 지운다(`09` §5-3). 마이그레이션 게이트 규칙에 따라 `ON DELETE` 절은 쓰지 않는다.
- **등급**: 아이디·화면 상태는 고정 아이디와 숫자라 그 자체로는 아이 자료가 아니다. 그래도 `item_index` 와 의견 날짜·화면 경로를 합치면 어느 알림장 카드였는지 알 수 있고, S1 인 의견 글과 같은 의견에 묶인다. 그래서 의견 글과 같은 곳(D1·워커 응답·관리자 PC 의견 폴더)에만 두고 로그·오류 응답·저장소·PR 에 쓰지 않는다.
- 백업 추출(`tools/admin/backup-extract.py`)의 앱 표 목록에서 `app_feedback` 바로 뒤에 둔다(복원 때 외래 키 순서, `09` §5-1).

### 2-g2. 앱 안 자료 찾기 표 (마이그레이션 `0014_in_app_research.sql`, T-G2, 화면은 `11` §3-11, API 는 `05` 「앱 안 자료 찾기」, ADR-0015)

가족이 답 카드에서 「자료 찾아보기」를 눌러 만드는 **요청**, 워커가 찾아 올린 **자료**, 질문마다 **확보할 자료**, 그리고 관리자 기기에서 일어난 일의 **이력**이다. 번호 `0014` 는 이 문서를 쓸 때(main `3626332`)의 다음 번호다. 다른 카드가 먼저 `0014` 를 쓰고 병합되면 구현 PR 이 그 다음 번호로 바꾸고 `0014` 가 적힌 곳(`03`·`09`·`10`·ADR-0015)도 함께 고친다. 마이그레이션은 `CREATE TABLE`·`CREATE INDEX` 만 쓴다(설정 값의 첫 줄은 코드의 기본값과 관리자 명령으로 둔다, `09` §5-4). `ON DELETE` 절은 쓰지 않는다.

```sql
CREATE TABLE ask_research (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER,                       -- 가족 요청이면 질문 번호. 관리자가 주소로 넣은 건(source='admin')은 NULL
  source TEXT NOT NULL CHECK (source IN ('family','admin')),
  device_tag TEXT NOT NULL CHECK (length(device_tag) = 12),   -- 요청한 기기의 표시값(서버가 쿠키에서 만든다, 화면이 보낸 값 아님)
  domain TEXT CHECK (domain IS NULL OR length(domain) BETWEEN 1 AND 24),     -- 주제 영역(26개 값, zod 가 검사). 가족 요청은 워커가 정하고, 주소 넣기는 관리자가 고른다
  gap_kind TEXT CHECK (gap_kind IS NULL OR length(gap_kind) BETWEEN 1 AND 40),   -- 빈칸 종류(고정 문구 6개, zod 가 검사). 워커가 정한다
  source_url TEXT CHECK (source_url IS NULL OR length(source_url) BETWEEN 12 AND 300),   -- 주소 넣기에서만. 가족 화면에 나가지 않는다
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','working','done','none')),   -- 대기 · 하는 중 · 끝 · 못 찾음
  code TEXT CHECK (code IS NULL OR length(code) BETWEEN 1 AND 40),          -- 끝난 이유 코드(고정 목록, 글 없음)
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_until TEXT,                          -- 워커가 집은 뒤의 리스(ISO UTC)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_ask_research_status ON ask_research(status, created_at);
CREATE INDEX idx_ask_research_question ON ask_research(question_id, id);
CREATE INDEX idx_ask_research_device ON ask_research(device_tag, created_at);

CREATE TABLE evidence_found (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  research_id INTEGER NOT NULL,              -- 이 자료를 가져온 요청(ask_research.id)
  url TEXT NOT NULL CHECK (length(url) BETWEEN 12 AND 300),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),   -- 서버가 90자 안으로 정리한 값(워커의 cleanWeb 과 같은 함수)
  org TEXT NOT NULL CHECK (length(org) BETWEEN 1 AND 60),
  domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 24),
  gap_kind TEXT NOT NULL CHECK (length(gap_kind) BETWEEN 1 AND 40),
  quotes TEXT NOT NULL CHECK (json_valid(quotes) AND json_type(quotes) = 'array' AND length(quotes) <= 2000),   -- 인용 원문 JSON 배열(3개 이하, 각 400자 이하). 글을 저장하지 않는 자료(링크 자료)는 '[]'
  summary TEXT CHECK (summary IS NULL OR length(summary) <= 300),           -- 워커 검토를 통과한 요약. 관리자 확인 전에는 가족 화면에 나가지 않는다
  status TEXT NOT NULL DEFAULT 'unconfirmed' CHECK (status IN ('unconfirmed','confirmed','discarded')),   -- 확인 전 · 관리자 확인 · 버림
  fetched_at TEXT NOT NULL,                  -- 워커가 받아온 날(ISO UTC)
  created_at TEXT NOT NULL,
  decided_at TEXT,                           -- 관리자가 고른 시각
  decided_tag TEXT CHECK (decided_tag IS NULL OR length(decided_tag) = 12),
  moved_at TEXT,                             -- 정식 근거 DB 로 옮긴 날(관리자 작업창이 옮긴 뒤 관리자가 적는다). 있으면 미러에서 뺀다
  UNIQUE (url, gap_kind)
);
CREATE INDEX idx_evidence_found_status ON evidence_found(status, id);
CREATE INDEX idx_evidence_found_research ON evidence_found(research_id);

CREATE TABLE ask_need (
  question_id INTEGER NOT NULL,
  domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 24),
  gap_kind TEXT NOT NULL CHECK (length(gap_kind) BETWEEN 1 AND 40),
  status TEXT NOT NULL CHECK (status IN ('searching','secured','notfound')),   -- 찾는 중 · 확보했어요 · 찾지 못했어요
  first_at TEXT NOT NULL,                    -- 처음 걸린 때
  changed_at TEXT NOT NULL,                  -- 상태가 바뀐 때
  PRIMARY KEY (question_id, domain, gap_kind)
);

CREATE TABLE research_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  device_tag TEXT NOT NULL CHECK (length(device_tag) = 12),   -- 누가(기기 표시값)
  action TEXT NOT NULL CHECK (action IN ('request','add_url','confirm','discard')),   -- 무엇을
  target_id INTEGER NOT NULL,                -- request·add_url 은 ask_research.id, 나머지는 evidence_found.id
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 40)    -- 코드값만(글 없음). 결정은 이전>새 상태(예: unconfirmed>confirmed)
);
CREATE INDEX idx_research_audit_at ON research_audit(at, id);
```

- **`ask_need` 에는 글 칸도 열쇠 칸도 없다.** 주제 문구와, 주제 문구로 만든 확보 목록 열쇠(짧은 문구의 해시는 거꾸로 맞혀 볼 수 있다)는 집 PC 밖으로 내보내지 않는다. 화면의 이름은 주제 영역의 한국어 이름과 빈칸 종류의 정해진 문구로 만든다. 어느 열쇠가 어느 질문에 걸렸는지는 워커가 집 PC 의 워커 파일에 질문 번호 목록(`questions`)으로 적어 둔다(`12` §9-5). 한 질문에 (주제 영역, 빈칸 종류)마다 한 행이다.
- **상태 값**: `ask_research.status` `waiting`→`working`→`done`|`none`(리스가 끝났고 시도가 남았으면 상태는 `working` 그대로 다음 claim 이 `attempts+1` 로 다시 집고, 3번이면 `none`·`code='error'`). `evidence_found.status` `unconfirmed`→`confirmed`|`discarded`, 관리자가 `discarded`↔`confirmed` 를 되돌릴 수 있다(옮긴 뒤에는 못 바꾼다). `ask_need.status` 는 워커가 계산해 올리는 값을 그대로 쓴다(`12` §10-4).
- **`ask_research.code`**: `found`(찾음) · `recent`(같은 주제를 30일 안에 찾아 다시 찾지 않음) · `empty`(찾아봤지만 없음) · `gone`(요청 뒤에 질문이 지워졌거나 위급 잠금이 되어 집지 않고 끝냄 — 서버만 쓴다) · `timeout` · `error` · `paused`(그날 사용량 한도) · `not_allowed`(주소 넣기에서 허용 목록 밖). `found`·`recent` 는 `status='done'`, 나머지는 `none` 이다.
- **`evidence_found` 의 글**: `title`·`org`·`quotes`·`summary` 는 웹에서 온 글이다. 서버가 한 줄로 만들고 길이를 자르며 표지 글자·제어·방향 문자를 정리한 뒤 저장한다(`04` §3-4). `url` 은 https·포트 없음·`user@` 없음·IP 모양 호스트 아님·300자 이하이고, 호스트가 서버의 허용 호스트 상수 목록(`shared/research-hosts.ts`, `12` §9-2) 안(제외 줄 밖)일 때만 저장한다. 같은 (주소, 빈칸 종류)는 한 행이다(`UNIQUE`). 다시 올라오면 무시하고 상태를 바꾸지 않는다. 다만 인용이 빈(`quotes = '[]'`) `unconfirmed` 행에 인용이 있는 것이 오면 제목·인용·요약·받아온 날을 채운다(T-K3). **링크 자료**(등급 「다」, `12` §9-2)는 `quotes = '[]'`·`summary = NULL` 이고, 「나」 자료는 `summary = NULL` 이다. 등급은 열로 두지 않고 저장할 때 서버가 정한다(`04` §3-4).
- **등급**: 네 표 모두 가족 등급(S1)으로 다룬다. `ask_need`·`ask_research` 는 질문 번호와 묶이고, `evidence_found` 는 요청을 거쳐 질문과 묶이며, 기기 표시값은 관리자 지정에 쓰인다. 로그·오류 응답·저장소·PR 에 쓰지 않는다(건수·상태만).
- **설정 값**(`app_setting`, 행이 없으면 꺼짐·기본): `research_ui`(`1` 이면 단추·줄·확인 화면·워커의 요청 집기와 미러 읽기를 켠다), `admin_device_tags`(관리자 기기 표시값, 쉼표로 구분, 5개 이하), `research_show_unconfirmed`(`0` 이면 확인 전 자료를 가족 화면에서 숨긴다). 값 형식은 서버가 읽을 때 검사하고, 틀리면 꺼짐으로 본다(`admin_device_tags` 는 값 전체가 `^[0-9a-f]{12}(,[0-9a-f]{12}){0,4}$` 에 맞아야 하고 하나라도 틀리면 부분 수락 없이 관리자 기기 없음). 바꾸는 명령은 `09` §5-4.
- 백업 추출(`tools/admin/backup-extract.py`)의 앱 표 목록에 네 표를 `app_feedback_context` 뒤에 더한다(`09` §5-1). 새 표가 모두 외래 키를 쓰지 않으므로 순서 제약은 없다.

### 2-g3. 동시에 찾기 표 (마이그레이션 `0015_ask_find.sql`, T-K4, 흐름은 `11` §3-10, API 는 `05`, ADR-0016)

| 표 | 열 | 뜻 |
|---|---|---|
| `ask_find` | `question_id`, `turn_id`(첫 답 0), `status`(`searching`·`found`·`none`·`deferred`·`failed`·`closed`), `code`, `domain`, `missing`(빈칸 종류 JSON 배열), `places`(찾아본 호스트 JSON 배열), `created_at`, `updated_at` | 워커가 스스로 시작한 찾기의 상태. (질문, 턴)마다 한 행 |
| `ask_find_link` | `find_id`, `seq`(1~4), `kind`(`usable`·`seen`), `url`, `title`, `org`, `evidence_id` | 그 찾기의 링크. 글(인용·요약)은 없다 |
| `ask_opinion_version` | `question_id`, `kind`(`vote`·`note`), `by`, `note_id`, `version` | 표·메모가 어느 답(판 번호)을 보고 남겼는지 |

- 워커가 올린 인용이 있는 자료는 `evidence_found` 에 `research_id=0` 으로 들어간다. 어떤 요청에도 속하지 않고, 연결은 `ask_find_link` 가 맡는다. 주제 문구·질문 글·요지는 D1 에 넣지 않는다.
- 세 표 모두 가족 등급(S1)이다. 백업 추출의 앱 표 목록에 더한다(`09` §5-1).
- 서버 상태 전이: 없음→보고한 상태, `searching`→`searching`(시각만)·끝 상태·`deferred`, `deferred`→`searching`·끝 상태(`deferred` 가 다시 오면 시각도 그대로), 끝 상태(`found`·`none`·`failed`)는 바뀌지 않는다. 질문이 지워지거나 위급 잠금·위기면 있던 행은 `closed` 가 되고 행이 없으면 만들지 않는다.

### 2-g4. 찾은 자료로 답 고치기 표 (마이그레이션 `0016_ask_revise.sql`, T-K5, 흐름은 `11` §3-10, API 는 `05`, ADR-0017)

| 표 | 열 | 뜻 |
|---|---|---|
| `ask_revise` | `find_id`(UNIQUE), `question_id`, `turn_id`(첫 답 0), `status`(`waiting`·`working`·`done`·`kept`·`failed`), `code`, `attempts`(0~3), `lease_until`, `base_version`, `version`, `change`(`action`·`fill`), `changed`(바뀐 글 JSON 배열), `sources`(출처 JSON 배열), `after_turn_id`, `created_at`, `updated_at` | 찾기 하나에 고쳐 쓰기 하나. `version` 은 고친 답의 판 번호 |
| `evidence_hold` | `evidence_id`(PK), `code`(`earlier_consult`·`conflict`), `created_at` | 정식 DB 와 어긋나 관리자가 볼 때까지 보류한 자료 |

- 두 표 모두 새 표만 만든다(`CREATE` 문). `evidence_found.status` 의 CHECK 는 바꾸지 않는다.
- `sources` 에는 ref·기관·주소와 「나」 등급의 인용만 있다. 「다」 등급의 글은 넣지 않는다. 두 표 모두 가족 등급(S1)이고 백업 추출의 앱 표 목록에 더한다(`09` §5-1).

### 2-fam. 가족이 함께 보는 화면 표 (마이그레이션 `0017_family_checks.sql`, T-U1, 화면은 `06` §2-6, API 는 `05` 「발달 이정표·가족 반응」)

| 표 | 열 | 뜻 |
|---|---|---|
| `milestone_check` | `evidence_id`(PK, 이정표 번호), `answer`(`seen`·`not_yet`·`unsure`), `recorder`, `updated_at` | 이정표 하나에 가족의 답 하나(마지막 값). 지우면 행이 없어진다 |
| `note_reaction` | `date`·`recorder`(PK), `note`(200자 이하, NULL 가능), `updated_at` | 알림장 날짜에 가족 한 사람의 반응 하나 |
| `family_press` | `target`·`device`(PK), `pressed_at`(기기 ms), `saved_at`(서버 ms) | 저장 순서 기록. (대상, 기기)마다 가장 최근 누름. 대상은 `m:이정표 번호`·`n:날짜:기록자`(메모 없는 하트만 `h:날짜:기록자`). 하루 지난 행은 저장할 때 지운다. 아이 정보 없음 |

- 외래 키를 두지 않는다. 적재(`tools/ingest`)가 근거 표(`milestone`·`note_day`)를 다시 채워도 이 표들은 건드리지 않아 답과 반응이 남는다.
- `milestone_check`·`note_reaction` 은 가족 등급(S1)이고 백업 추출의 앱 표 목록에 있다(`09` §5-1). `family_press` 는 하루짜리 일시 상태라 백업 추출에 넣지 않는다.

## 3. 가족 기록 종류 (`log_type.schema_json`)

| code | 필드 (모두 목록 선택, 메모 제외) | 출처 |
|---|---|---|
| `meal` | announced(O/X), came(바로 옴/달래서 옴/안 옴), tantrum_min(0~120), aggression(없음/물건 던짐/사람 때림), amount(많이/조금/안 먹음), snack_before(없음/조금/많이), sick(O/X), phone(없음/카메라/영상/영상통화) | 저녁 식사 2주 기록표 + 화면 사용 논의 |
| `cry` | trigger(밴드/잠자리/식사/분리/기타), minutes, soothed_by(안아줌/주의 돌림/스스로/기타), place(집/외출) | 울음 기록 제안 |
| `skin_pick` | when(영상/차/잠자리/기타), mood(심심/피곤/속상/기타), hand_state(거스러미/건조/상처/정상), response | 손 뜯기 관찰 |
| `bandage_step` | step(0~5), result(성공/한 칸 내림/중단), helper | 상처 밴드 연습 사다리 |

경고 규칙(F2-5)은 코드에 하드코딩하지 않고 `log_type.schema_json.alerts` 로 둔다. 예: `{"field":"tantrum_min","op":">=","value":25,"guide":"guide/05#3-1"}`.

**`schema_json` 모양** (`server/logs/definition.ts` 가 zod 로 읽는다. 마이그레이션 `0005_log_schema_and_history` 에서 화면용 항목을 더했다):
- `fields[]`: `{key, label_ko, type:"enum"|"int"|"text", required, …}` — enum: `options[]`, int: `min`·`max`·`unit?`·`presets?`(화면 칩 값), text: `max?`.
- `alerts[]`: `{field, op, value, guide, message_ko?}` — `message_ko` 는 저장 직후·목록에 보이는 사실 문구.
- `summary?`: `{highlight?: 키[], crosstabs?: [{rows, cols}]}` — 주차 비교·목록 요약에 쓸 필드와 교차표(`05` summary 정의).
- 종류를 더하려면 `log_type` 에 행만 넣는다(코드 변경 없음). 단 새 종류의 `code` 아이콘은 없으면 점 하나로 보인다.

**`family_log_history`** (`0005_log_schema_and_history`): 수정·삭제 때 바뀌기 전 모습을 남긴다(F2-3, `04` "기록 변조·삭제"). `(id, log_id, changed_at, change['update'|'delete'], before_json)`. 앱 화면에는 노출하지 않고 복구용이다.

## 4. R2 객체

| 키 접두어 | 내용 | 등급 |
|---|---|---|
| `reports/{slug}/{sha256}.html` | 발달 보고서·행동 가이드 HTML | S1 |
| `docs/{path}.md` | guide·wiki 마크다운 | S1 |
| `s2/checkup/{date}.jpg` | 결과통보서 원본 사진 | S2 |

- 버킷은 **공개 접근 비활성**(public bucket·r2.dev 주소 끔). Functions 바인딩으로만 읽는다.
- 키에 해시를 넣어 덮어쓰기 대신 새 버전을 만들고, `report_doc` 가 현재 버전을 가리킨다(롤백 용이).
