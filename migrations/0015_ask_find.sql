-- T-K4 동시에 찾기(docs/03 §2-g3, ADR-0016). 만들기만 한다.
CREATE TABLE ask_find (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL,              -- 질문 번호
  turn_id INTEGER NOT NULL DEFAULT 0,        -- 0 = 첫 답, 그 밖 = 대화의 짧은 답(ask_turn.id)
  status TEXT NOT NULL CHECK (status IN ('searching','found','none','deferred','failed','closed')),   -- 찾는 중 · 찾음 · 못 찾음 · 미룸 · 멈춤 · 닫음
  code TEXT CHECK (code IS NULL OR length(code) BETWEEN 1 AND 40),          -- 코드값만(글 없음)
  domain TEXT NOT NULL CHECK (length(domain) BETWEEN 1 AND 24),
  missing TEXT NOT NULL CHECK (json_valid(missing) AND json_type(missing)='array' AND length(missing)<=400),   -- 빈칸 종류(고정 문구)
  places TEXT NOT NULL CHECK (json_valid(places) AND json_type(places)='array' AND length(places)<=600),       -- 찾아본 곳(호스트)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (question_id, turn_id)
);

CREATE TABLE ask_find_link (
  find_id INTEGER NOT NULL,
  seq INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 4),
  kind TEXT NOT NULL CHECK (kind IN ('usable','seen')),     -- 쓸 수 있는 자료 · 열어만 본 글
  url TEXT NOT NULL CHECK (length(url) BETWEEN 12 AND 300),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  org TEXT NOT NULL CHECK (length(org) BETWEEN 1 AND 60),
  evidence_id INTEGER,                                      -- 인용이 있으면 evidence_found.id
  PRIMARY KEY (find_id, seq)
);

CREATE TABLE ask_opinion_version (
  question_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('vote','note')),
  by TEXT NOT NULL,
  note_id INTEGER NOT NULL DEFAULT 0,        -- 메모면 ask_feedback.id, 표면 0
  version INTEGER NOT NULL CHECK (version >= 1),   -- 의견을 남길 때 보고 있던 답의 판
  PRIMARY KEY (question_id, kind, by, note_id)
);
