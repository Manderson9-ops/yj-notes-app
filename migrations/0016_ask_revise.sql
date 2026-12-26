-- T-K5 찾은 자료로 답 고치기(docs/03 §2-g4). 새 표만 만든다.
CREATE TABLE ask_revise (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  find_id INTEGER NOT NULL UNIQUE,
  question_id INTEGER NOT NULL,
  turn_id INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','working','done','kept','failed')),
  code TEXT CHECK (code IS NULL OR length(code) BETWEEN 1 AND 40),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_until TEXT,
  base_version INTEGER,
  version INTEGER,
  change TEXT CHECK (change IS NULL OR change IN ('action','fill')),
  changed TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(changed) AND json_type(changed) = 'array' AND length(changed) <= 1500),
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources) AND json_type(sources) = 'array' AND length(sources) <= 6000),
  after_turn_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_ask_revise_status ON ask_revise(status, id);
CREATE INDEX idx_ask_revise_question ON ask_revise(question_id, version);

CREATE TABLE evidence_hold (
  evidence_id INTEGER PRIMARY KEY,
  code TEXT NOT NULL CHECK (code IN ('earlier_consult','conflict')),
  created_at TEXT NOT NULL
);
