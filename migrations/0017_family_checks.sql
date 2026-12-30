-- T-U1 가족이 함께 보는 화면: 이정표 답과 알림장 반응(앱에서만 생기는 표, 자료 등급 S1).
-- 외래키를 두지 않는다: 밤 적재가 milestone·note_day 를 지웠다 다시 넣는다. 없어진 번호의 답은 화면에서 빠질 뿐 지우지 않는다.
CREATE TABLE milestone_check (          -- 이정표마다 가족의 답 하나(마지막 답이 남는다)
  evidence_id TEXT PRIMARY KEY CHECK (length(evidence_id) BETWEEN 1 AND 40),
  answer TEXT NOT NULL CHECK (answer IN ('seen','not_yet','unsure')),
  recorder TEXT NOT NULL CHECK (length(recorder) BETWEEN 1 AND 20),
  updated_at TEXT NOT NULL
);
CREATE TABLE note_reaction (            -- 알림장 하루에 한 사람당 하나
  date TEXT NOT NULL CHECK (length(date) = 10),
  recorder TEXT NOT NULL CHECK (length(recorder) BETWEEN 1 AND 20),
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 200),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (date, recorder)
);
-- 같은 기기의 늦게 온 앞 저장을 버리려고 (대상, 기기)마다 가장 최근 누른 때를 적는다. 답을 지워도 남아야 해서 따로 둔다.
-- 하루가 지나면 쓸 때 지운다. 아이 정보는 없다.
CREATE TABLE family_press (
  target TEXT NOT NULL,                 -- 'm:이정표 번호' 또는 'n:날짜:기록자'
  device TEXT NOT NULL CHECK (length(device) BETWEEN 8 AND 40),
  pressed_at INTEGER NOT NULL,          -- 기기 시각(ms). 같은 기기끼리만 견준다
  saved_at INTEGER NOT NULL,            -- 서버 시각(ms)
  PRIMARY KEY (target, device)
);
