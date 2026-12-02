-- T-FB1 앱 의견: 가족이 화면 헤더 「앱 의견」으로 남기는 의견과 처리 상태 (docs/03 §2-fb, 0012).
-- body·by 는 S1(가족 자료)이므로 로그·오류에 쓰지 않는다. 지우는 경로는 없다(관리자가 D1 에서 직접).
-- 시각은 모두 서버의 new Date().toISOString() 24자 고정 형식(커서 (family_at, id) 의 글자 비교용).
CREATE TABLE app_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  by TEXT NOT NULL,
  device_id TEXT NOT NULL CHECK (length(device_id) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('broken','awkward','wish')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 280),
  route TEXT NOT NULL CHECK (length(route) BETWEEN 1 AND 200 AND instr(route, '?') = 0 AND instr(route, '#') = 0),
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 32),
  build TEXT NOT NULL CHECK (length(build) <= 16),
  viewport_w INTEGER NOT NULL CHECK (viewport_w BETWEEN 1 AND 10000),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','queued','doing','done','wont')),
  wont_reason TEXT CHECK ((status = 'wont' AND wont_reason IN ('dup','exists','scope','later'))
                       OR (status <> 'wont' AND wont_reason IS NULL)),
  card TEXT CHECK (card IS NULL OR (length(card) BETWEEN 3 AND 32 AND card GLOB 'T-*')),
  reopen_count INTEGER NOT NULL DEFAULT 0,
  confirm TEXT CHECK (confirm IS NULL OR confirm IN ('ok','still')),
  done_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  family_at TEXT NOT NULL
);
CREATE INDEX idx_app_feedback_family ON app_feedback(family_at, id);
CREATE INDEX idx_app_feedback_by ON app_feedback(by, created_at);
CREATE INDEX idx_app_feedback_device ON app_feedback(device_id, created_at);
CREATE INDEX idx_app_feedback_created ON app_feedback(created_at);
