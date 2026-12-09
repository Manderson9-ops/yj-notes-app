-- T-G2 앱 안 자료 찾기(docs/03 §2-g2, ADR-0015). 만들기만 한다.
CREATE TABLE ask_research (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER,                       -- 가족 요청이면 질문 번호. 관리자가 주소로 넣은 건(source='admin')은 NULL
  source TEXT NOT NULL CHECK (source IN ('family','admin')),
  device_tag TEXT NOT NULL CHECK (length(device_tag) = 12),   -- 요청한 기기의 표시값(서버가 쿠키에서 만든다, 화면이 보낸 값 아님)
  domain TEXT CHECK (domain IS NULL OR length(domain) BETWEEN 1 AND 24),     -- 주제 영역(11개 값, zod 가 검사). 가족 요청은 워커가 정하고, 주소 넣기는 관리자가 고른다
  gap_kind TEXT CHECK (gap_kind IS NULL OR length(gap_kind) BETWEEN 1 AND 40),   -- 빈칸 종류(고정 문구 5개, zod 가 검사). 워커가 정한다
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
  quotes TEXT NOT NULL CHECK (json_valid(quotes) AND json_type(quotes) = 'array' AND length(quotes) <= 2000),   -- 인용 원문 JSON 배열(3개 이하, 각 400자 이하)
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
