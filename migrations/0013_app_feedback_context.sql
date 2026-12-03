-- T-FB2 앱 의견 짚은 곳·화면 상태: 새 화면이 보낸 의견 하나에 한 행 (docs/03 §2-fb-2, 0013, ADR-0013).
-- anchor_id·trail 에는 서버 등록표(shared/feedback-anchors.ts)에 있는 고정 아이디만 들어간다. 의견 글과 같은 S1 취급이라 로그·오류에 쓰지 않는다.
-- 의견 행과 이 행은 D1 batch 하나로 함께 저장한다. 외래 키 때문에 의견 행을 지우려면 이 표의 행을 먼저 지운다.
CREATE TABLE app_feedback_context (
  feedback_id INTEGER PRIMARY KEY REFERENCES app_feedback(id),
  anchor_id TEXT CHECK (anchor_id IS NULL OR length(anchor_id) BETWEEN 1 AND 124),   -- 짚은 요소 아이디 또는 화면 아이디. NULL = 화면 전체, 또는 서버가 모르는 아이디라 버림
  trail TEXT NOT NULL DEFAULT '[]' CHECK (length(trail) BETWEEN 2 AND 600 AND json_valid(trail) AND json_type(trail) = 'array'),   -- 짚은 요소를 뺀 조상 아이디들의 JSON 배열(바깥 → 안쪽, 4개 이하)
  item_index INTEGER CHECK (item_index IS NULL OR item_index BETWEEN 0 AND 999),    -- 같은 아이디 요소 가운데 화면 뿌리 안 문서 순서로 몇 번째(0부터)
  theme TEXT NOT NULL CHECK (length(theme) BETWEEN 1 AND 16),                       -- 테마 id(서버 zod 가 FEEDBACK_THEMES 로 검사. 표는 길이만 본다)
  scheme TEXT NOT NULL CHECK (scheme IN ('light','dark')),                          -- 실제 적용된 밝기
  contrast INTEGER NOT NULL CHECK (contrast IN (0, 1)),                             -- 선명하게 보기
  large_text INTEGER NOT NULL CHECK (large_text IN (0, 1)),                         -- 큰 글씨
  viewport_h INTEGER NOT NULL CHECK (viewport_h BETWEEN 1 AND 10000),
  dropped INTEGER NOT NULL DEFAULT 0 CHECK (dropped BETWEEN 0 AND 5)                -- 서버가 모르는 아이디라 버린 개수(버린 값은 저장하지 않는다)
);
CREATE INDEX idx_app_feedback_context_anchor ON app_feedback_context(anchor_id);
