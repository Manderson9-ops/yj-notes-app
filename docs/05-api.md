# 05. API

- 기준: `https://<pages-domain>/api` · JSON(UTF-8) · 모든 응답 `Cache-Control: private, no-store`
- 인증: `/api/session`(POST/GET), `/api/health` 외 **전부 세션 필요**. 없으면 `401 {"error":"auth_required"}`
- 쓰기 요청: `Content-Type: application/json` 필수, `Origin` 이 자기 도메인이어야 함(아니면 `403`)
- 오류 형식: `{"error": "<code>", "message": "<사람이 읽는 한국어>"}` — 자료 내용·SQL·스택을 넣지 않는다
- 요청·응답 스키마의 정본(zod, R1-10 에서 실제 위치로 정정): 응답 모양은 `src/lib/schemas.ts`(세션)·`src/lib/notesSchemas.ts`(알림장·overview)·`src/lib/logs/schemas.ts`(가족 기록)·`src/features/library/api.ts`(자료실), 서버 입력 검증은 각 `server/routes/*.ts` 와 `server/logs/definition.ts`. 이 문서는 요약.

## 인증

| 메서드 | 경로 | 요청 | 응답 |
|---|---|---|---|
| POST | `/session` | `{pin}` | `204` + 쿠키 / `401 invalid_pin` / `429 locked {retryAfterSec}` |
| GET | `/session` | — | `{authenticated: bool, pinLength?: 4~12}` — `pinLength` 는 서버 `PIN_LENGTH` 가 유효할 때만, 세션 유무와 무관하게 포함(로그인 화면이 점 개수·자동 전송 시점에 사용). 없으면 클라이언트는 4~12자리 + '확인' 방식 |
| DELETE | `/session` | — | `204` (이 기기 로그아웃) |
| GET | `/health` | — | `{ok, version, lastIngestAt, updating}` — 자료 없음. `updating` 은 최근 적재가 `running`(6시간 이내)일 때만 true(R1-6) |

## 대시보드

| GET | `/overview` | 아래 「/overview 응답」 — 모든 숫자는 쿼리로(P3). 자료가 없으면 0·빈 배열·`null`(오류 아님) |

### /overview 응답 (T-C1 구현, 정본 `src/lib/notesSchemas.ts` `overviewSchema`)

```
{ noteDays, reports, comments,
  range: {from,to} | null,                       // 알림장 날짜 범위
  lastIngest: {at, status:'ok', commit} | null,  // 마지막 성공 적재(finished_at, 없으면 started_at)
  ingestState: 'idle'|'running'|'failed',        // R1-6: 가장 최근 ingest_run 상태(running 6시간 초과는 failed 로 본다)
  sync: {state:'none'|'ok'|'running'|'failed'|'missed'|'stuck', lastOkAt, lastAttemptAt, lastAttemptReceivedAt, newReports, lastNoteDate, code},  // T-S1: 알림장 자동 업데이트 상태(서버 판정, `09` §5-2). 날짜·시각은 null 가능, 본문 없음
  security: {lastGlobalLockAt: string | null},   // R1-3: 마지막 전체 잠금(ISO UTC)
  ask: {pending, worker:{online, seenAt}, medianTotalMs7d, redUnhandled},   // T-Q1: 답 기다리는 질문 수(T-Q5: 활성 대화 턴 포함)·워커 상태·7일 답 시간 중앙값(ms, 없으면 null)·카드를 만들지 못한 위급 턴 수
  feedback: {new, broken},                       // T-FB1: 앱 의견 중 status='new' 수 / 그중 kind='broken' 수(숫자만, 글 없음)
  milestones: {observed, unobserved},            // observation 에 나온 이정표 수 / 나머지
  recentNotes: [{date, ageMonths, firstLine, nComments}] ×3,   // 홈 카드용(문서 초안에 없던 필드)
  recentLogs: [{id, type, typeLabel, occurredOn, recorder, note}] ×5  // family_log, 삭제 제외
}
```

- 초안과 다른 점: `undetectable` 은 스키마에 근거 열이 없어 뺐다(꾸며낸 숫자 방지). `comments`·`recentNotes` 를 더했다.

## 알림장 (F4)

| 메서드 | 경로 | 파라미터 | 응답 |
|---|---|---|---|
| GET | `/notes` | `q`(≤40자), `from`, `to`, `class`, `cursor`, `limit`(기본 20, ≤50) | `{items:[{date, class, ageMonths, nReports, nComments, firstLine, hit?}], nextCursor}` |
| GET | `/notes/:date` | — | `{date, class, ageMonths, items:[{reportId, authorRole, direction, weather, postedAt, body, comments:[{id, who, postedAt, body}]}], prev, next}` |

구현 메모 (T-C1, 정본 `src/lib/notesSchemas.ts`):
- 목록은 날짜 내림차순. `cursor` 는 직전 페이지 마지막 `date`(그보다 오래된 날부터). `nextCursor` 가 `null` 이면 끝.
- `q`: 본문과 댓글에서 부분 일치(D1 `LIKE ... ESCAPE '\'`, `%` `_` `\` 는 글자 그대로). 대소문자는 ASCII 만 무시. FTS5 는 D-05 스파이크 뒤로 미룸. 500일 합성 자료에서 검색 3회 합계 10ms 안팎(node:sqlite; 한도 1초는 테스트로 고정).
- `hit`: `{source:'body'|'comment', text, ranges:[[start,end]], cutStart, cutEnd}` — `text` 는 일치 주변 발췌(앞 24자·뒤 48자), `ranges` 는 `text` 안의 일치 구간(UTF-16 코드 단위), `cutStart/cutEnd` 는 앞뒤가 잘렸는지. 본문 일치가 있으면 본문, 없으면 댓글.
- 상세 `prev`(더 오래된 날)·`next`(더 최근 날)는 `note_day` 기준, 없으면 `null`. `ageMonths` 는 `note_day.age_months`(생일 설정 불필요, 마이그레이션 없음).
- 초안과 다른 점: `sourceUrls` 는 저장된 값이 없어 뺐다. `direction`·`weather`·댓글 `who`(parent/teacher)를 응답에 포함. 잘못된 쿼리·날짜는 `400 bad_request`, 없는 날은 `404 not_found`.

## 발달 이정표·가족 반응 (T-U1, `06` §2-6, 표 `03` §2-fam)

모두 세션이 필요하다. 정본: `server/routes/milestones.ts`·`server/routes/notes.ts`·`server/lib/family.ts`, 화면 스키마 `src/lib/milestoneSchemas.ts`·`src/lib/notesSchemas.ts`.

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/milestones` | `{ageMonths\|null, noteDate\|null, items:[{id, domain, ageMonth, text, source:{name,url\|null}, check:{answer,recorder,updatedAt}\|null, candidates:[날짜]}]}`. `ageMonths` 는 가장 최근 `note_day.age_months`, `noteDate` 는 그 날짜. `candidates` 는 알림장 관찰 날짜(최근 3개, `confidence='HIGH'`·`subject_near=1`, `note_day` 에 있는 날짜만) |
| PUT | `/milestones/:id` | `{answer:"seen"\|"not_yet"\|"unsure"\|null, recorder, device?, pressedAt?}` → `{check}`(저장돼 있는 값). `null` 은 지움. 없는 번호 `404`, 잘못된 값 `422`, 본문이 JSON 이 아니면 `400` |
| GET | `/home/today` | `{milestone, answeredToday, onThisDay:{date,label,firstLine}\|null}` |
| PUT | `/notes/:date/reaction` | `{recorder, note?, seen?, device?, pressedAt?}` → 저장돼 있는 반응(늦게 온 앞 누름인데 그사이 지워졌으면 `null`). `note` 를 생략하면 저장된 메모를 그대로 두고(이미 있는 반응은 `updatedAt` 도 바꾸지 않는다) `null` 은 지운다. 탭은 빈칸 하나로 바꾸고, 줄바꿈을 뺀 제어 문자와 폭 없는 공백(U+200B·U+FEFF)을 지운 뒤 앞뒤 공백을 자르고 센다. 보이는 글자가 없으면(U+3164·U+2800·U+00AD·U+2060·U+200D·U+180E 만 있는 것 포함) `null`(글 안의 이모지를 잇는 U+200D 는 남긴다), 200자 넘으면 `422`, 없는 날 `404`. 날짜 형식이 아니거나 본문이 JSON 이 아니면 `400` |
| DELETE | `/notes/:date/reaction?recorder=&device=&pressedAt=&seen=` | `204`(그날 알림장이 없어도 같다). 늦게 온 앞 취소이거나 못 본 메모가 있어 반응이 남아 있으면 `200` 과 그 반응. `device`·`pressedAt`·`seen` 은 선택. 날짜 형식이 틀리면 `400`, 잘못된 값 `422` |

- `GET /notes/:date` 에 `milestones:[{id,text,ageMonth}]`(그 날 후보, 최대 5)와 `reactions:[{recorder,note,updatedAt}]` 가 더해진다. 화면 스키마는 없으면 빈 배열로 읽는다.
- **오늘 하나**: 한국 날짜 기준. ① 지금 목록(월령 이하에서 가장 큰 목록 월령)의 답 없는 항목 ② 다음 목록의 답 없는 항목 ③ 두 목록의 「잘 모르겠어요」 가운데 비어 있지 않은 첫 묶음에서 날짜로 정한 번호 하나(같은 날 고정). 항목이 하나뿐인 월령은 목록으로 세지 않는다. 오늘 답한 것이 있으면 `answeredToday=true`, `milestone=null`. 월령을 모르면 `null`. 알림장 적재로 마지막 알림장의 월령이 경계를 넘거나, 가족이 전에 한 답을 지우거나 새로 답해 후보 수가 달라지면 같은 날에도 「오늘 하나」가 바뀔 수 있다.
- **작년 오늘**: 1·2·3년 전 같은 날, 없으면 6개월 전 가운데 알림장이 있는 첫 날짜. 그 달에 없는 날(2월 29일·31일)은 건너뛴다.
- **저장 순서**: `device`(이 기기에 저장한 임의 값, 영문·숫자·`-` 8~40자)와 `pressedAt`(누른 때, 같은 기기 안에서 늘 커지는 ms 정수)는 선택이다. 둘 다 있으면 (대상, 기기)의 가장 최근 누름을 `family_press` 에 적고 답 쓰기와 D1 batch 하나로 처리한다. 같거나 더 새 누름이 이미 있으면 쓰지 않고 `200` 으로 지금 값을 돌려준다. 화면의 `pressedAt` 은 기기 표시와 같은 곳(localStorage)에 두고 늘 커지게 해 시계를 되돌려도 줄지 않으므로, 적힌 누름보다 늦게 온 앞 저장은 그 순서 기록이 남아 있는 하루 안이면 버린다(하루 지난 기록은 지운다, `03` §2-fam). 메모를 싣지 않은 하트는 순서를 따로 적어, 먼저 누른 메모가 하트보다 늦게 와도 저장한다(늦게 온 앞 취소는 하트와도 견주어 버린다). 다른 기기끼리는 시각을 견주지 않는다. 둘 중 하나라도 없으면 그대로 쓰고, 모양이 틀리면 `422`.
- **못 본 메모 지키기**: `seen` 은 화면이 본 반응의 `updatedAt`(본 반응이 없으면 빈 글, 40자 이하, 넘으면 `422`)이다. 화면은 메모를 보내는 PUT 과 DELETE 에만 싣는다. `seen` 이 왔고, 저장된 행에 메모가 있고, 그 `updated_at` 이 `seen` 과 다르면 쓰지 않고 `200` 으로 지금 반응을 준다(쓰기 문장 하나의 조건이라 batch 안에서 함께 판정한다). `seen` 이 없으면 따지지 않는다(옛 화면). 메모 글은 주소에 넣지 않는다.
- 화면은 저장이 끝날 때마다 `/milestones` 와 `/home/today` 를 다시 읽는다(저장 전에 시작한 조회는 끊는다).
- 출처 주소는 `shared/milestone-source.ts` 가 목록 월령으로 정한다.

## 보고서·문서 (F1)

| GET | `/reports` | `{items:[{slug, title, kind, group, generatedAt, sourceCommit, verifyOk}]}` 최신순. `group` = `report`/`guide`/`wiki`(slug 첫 마디 규칙, docs/03). 본문 없음 |
| GET | `/reports/:slug` | 메타 + `rawPath`. 형식이 틀리거나 없으면 `404 not_found` |
| GET | `/reports/:slug/raw` | 마크다운: `text/markdown` 원문(기본 CSP). HTML: `text/html` + 보고서 전용 CSP(`reportCsp`), `sandbox="allow-scripts"` iframe 으로만 연다. 본문은 `report_doc.body`, 없으면 R2(`FILES`), 둘 다 없으면 `404` |

## 검진·성장 (F3)

| GET | `/checkups` | `{items:[{id, roundLabel, examDate, ageMonths, overall, remarks, devResult, imageUrl, measurements:[{id, measure, measuredOn, value, sheetPct, readStatus, note}]}]}` 최신순. 결과지 문구·백분위는 원본 그대로(판정 문구 생성 금지). 검진에 속하지 않은 가정 측정값은 제외. `imageUrl` 은 사진 지원 전까지 항상 `null` |
| GET | `/checkups/:id` | 위 항목 1건. 없으면 `404` |
| GET | `/growth?measure=height_cm\|weight_kg\|head_cm\|bmi` | `{measure, sex, referenceSource, points:[{id, date, ageMonths, value, sheetPct, recalcPct, readStatus, note, fromCheckup}], reference:[{ageMonth, p3, p50, p97}]}`. `ageMonths` = `app_setting.child_birth_date` 기준 만 개월(없으면 검진 회차의 개월 수, 그것도 없으면 `null`). `sheetPct` 는 결과지 값 그대로, `recalcPct` 는 기준표 L/M/S 로 다시 계산한 참고값(그 개월 행에 LMS 가 있을 때만, 아니면 `null`). 다른 `measure` 는 `400` |
| GET | `/files/*` | R2 객체 스트리밍(허용 접두어 `s2/checkup/` 만, 그 밖은 `404`). **Content-Type 허용 목록(R1-9)**: `image/jpeg`·`image/png`·`image/webp`·`application/pdf` 만 내보내고 그 밖(없음 포함)은 `415 unsupported_media_type`. 응답에 `Content-Disposition: inline; filename="<basename>"` 와 `nosniff`. R2(`FILES`) 바인딩이 없는 동안(M4 전)은 `501 not_implemented` |

## 가족 기록 (F2)

질문·선택지·경고 규칙은 `log_type.schema_json` 데이터가 정본이다(`03` §3). 서버(`server/logs/definition.ts`)가 그 정의로 입력을 검증하고 경고를 계산한다. 코드 배포 없이 종류를 더할 수 있다.

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| GET | `/log-types` | 사용 중인 종류만. `[{code, label, schema:{fields:[…], alerts:[{field,op,value,guide,message_ko?}], summary?:{highlight?, crosstabs?}}}]` |
| GET | `/logs` | `type`, `from`, `to`, `limit`(1~500, 기본 200) → `{items:[{id,type,occurredOn,recorder,payload,note,createdAt,updatedAt,deviceId,alerts}]}` (삭제 제외, `occurredOn` 내림차순). 날짜 형식이 틀리면 `422` |
| GET | `/logs/:id` | `{item}` / `404`(없음·삭제됨) — 수정 화면용 |
| PUT | `/logs/:id` | 생성·수정 겸용(**멱등**, id=클라이언트 UUIDv7). 요청 `{type, occurredOn, recorder, payload, note?, deviceId}` → `200 {item, alerts:[{field,message,guide}], week:{start,end,count}}` / `422 validation_error {fields}` / `409 deleted`(지운 기록에 다시 보냄) |
| DELETE | `/logs/:id` | 소프트 삭제 → `204`(이미 지웠어도 `204`, 없으면 `404`) |
| GET | `/logs/summary` | `type`, `from`, `to` → 아래 정의 |

**PUT 규칙**
- 같은 id 로 같은 내용을 다시 보내면 행·`updated_at`·이력이 그대로다(오프라인 재전송 안전). 내용이 다르면 갱신하고 이전 모습을 `family_log_history` 에 남긴다. 삭제도 이력을 남긴다.
- `type` 은 한 번 정하면 바꿀 수 없다(`422`). `payload` 는 정의에 있는 키만, 필수 키는 모두(`enum` 은 선택지 안, `int` 는 정수·범위 안, `text` 는 길이 안).
- `422` 의 `fields` 는 `{"payload.came":"목록에서 골라 주세요."}` 모양(키 = 필드 경로, 값 = 한국어 이유). 응답에 입력값은 넣지 않는다.
- `week` 는 `occurredOn` 이 속한 월~일 주에서 그 종류의 (삭제 제외) 기록 수다. 화면은 "이번 주 3번째 기록" 같은 사실만 보여 준다.
- 경고 `alerts` 는 정의의 규칙(`op`: `>= > <= < == !=`)에 걸린 것만. `guide` 는 가이드 경로(`guide/05#3-1`)이고 화면은 `/library/<guide>` 로 연결한다.

**`/logs/summary` 지표 정의** (기존 엑셀 기록표와 같은 정의, 숫자는 전부 기록에서 센다 — P3)
- 구간: `from`~`to`(없으면 가장 이른·늦은 기록일). 주차 = `from` 부터 7일씩 끊은 구간(1주차 = `from`~`from+6일`), 최대 53주.
- 주차별: `count`, 그리고 `type` 을 지정하면 `summary.highlight`(없으면 enum·int 전부) 필드마다 — enum: 값별 개수 `{kind:"enum",counts}`, int: `{kind:"int",n,sum,avg(소수 첫째 자리),max}`.
- 교차표: `summary.crosstabs` 의 (행 필드 × 열 필드) 개수. 저녁 식사는 식전 간식 × 먹은 양. 선택지 순서는 정의 순서.
- 경고: 정의의 규칙에 걸린 (기록, 규칙) 쌍의 목록(최신순)과 `alertCount`.
- `type` 을 생략하면 주차별 `count`·경고만(종류가 섞이므로 필드 지표 없음).
- 검증: `server/routes/logs.test.ts` 가 `fixtures/seed` 합성 기록(저녁 식사 5건)을 손으로 센 값과 대조한다.

## 물어보기 (T-Q1, `11`)

세션 API(가족). 정본: `server/routes/ask.ts`, 입력·답변 스키마 `shared/ask-schema.ts`, 화면용 응답 스키마 `src/lib/ask/api.ts`.

**부모 위기 안내(T-K1, `11` §3-12)** 가 아래 응답·거절에 더하는 것:

- `GET /ask/:id` 에 `crisis: CrisisKind[] | null` 과 `crisisOnly: boolean` 을 더한다. 지금 답이 있으면 `answer.crisis ?? null`, 없으면(기다리는 중·실패·못 읽음) 질문 글의 낱말 판정. 답이 있는데 `answer.crisis` 가 없고 질문 글의 판정이 `unclear` 뿐이면 `["unclear"]`(저장하지 않고 읽을 때 계산). `turns[].crisis` 도 같다(짧은 답이 있으면 `reply.crisis`, 그것이 없고 후속 글이 `unclear` 뿐이면 `["unclear"]`, 짧은 답이 없으면 후속 글의 판정). `crisisOnly` 는 첫 종류가 `unclear` 가 아니고 질문·위급 턴에서 걸린 위급 규칙이 17·18뿐일 때 참이다.
- `kind="crisis"` 답의 `level` 은 목록·상세·이력에서 숨긴다(`not_behavior` 와 같다).
- 뚜렷한 위기 종류(`shaken`·`violence`·`self`·`harm`)가 걸린 글(질문·후속·다시 답변 자유 글)은 위급이 아니어도 레이트리밋을 받지 않는다. `unclear` 만 걸린 글은 보통 한도를 받는다(위급 신호가 함께 있으면 위급 예외). 진행 중 턴·한도 잠금은 그대로다.
- `POST /ask/:id/research`: 지금 답에 `crisis` 가 있으면 `422` + `code:"crisis"`. `research` 는 `null`. 지금 답이 10단계면(위급 잠금이 아니어도) `422 redflag_level` 이고 `research` 는 `null`.
- `POST /ask/:id/reask` 의 `choice` 에 `「양육 질문으로 답 받기」`(자유 글 없음)를 더한다. 지금 답이 `kind="crisis"` 일 때만 받고 아니면 `409 not_crisis`. 위급 잠금이면 `422 redflag_level`.
- `GET /worker/ask/history` 는 `crisis` 가 있는 답을 넣지 않는다.

답 JSON(`answer`·`history[].answer`)의 선택 칸(T-K6, `11` §3·§3-13): `oneLine`, `tryNow[].why`, `sources`, `homeAsk`. 옛 답에는 없다. `sources` 와 `homeAsk` 는 코드만 채운다. 상세 응답은 `sealed` 가 아닌 `sources` 항목의 `status` 를 지금의 확인 여부로 다시 정하고, 관리자가 버린 주소의 항목은 링크·발췌 없이 돌려준다.

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/ask` | `{body(1~1000자), askedBy(1~12자)}` → `201 {id, status:"pending", redFlag, instant:{notes:[{date,snippet,id}], docs:[{slug,title}]}}`. instant = 알림장 본문·자료 제목/요약의 `LIKE` 검색(각 최대 5, AI 없음). `redFlag` 는 결정적 키워드 검사. 같은 질문자가 10분 안 10건(질문과 후속 턴을 합쳐 센다)을 넘기면 `429 too_many` — 위급 글은 이 한도를 건너뛴다(위급 판정이 먼저). 위급이면 `red_lock=1` 로 저장. `422` 검증 오류 |
| GET | `/ask?before=<id>` | 최신순 20개 `{items:[{id,askedBy,bodyPreview(80자),status,redFlag,level?,createdAt,votes:{up,down}}], nextBefore}` |
| GET | `/ask/:id` | `{question:{id,askedBy,body,createdAt}, status, redFlag, answer?:{level(not_behavior 답은 null), answer(AnswerSchema), createdAt, totalMs, reviewScore(0~10, 없으면 null)}, feedback:[{id,by,note,createdAt}](메모만), votes:[{by,helpful,reason,updatedAt}], history:[{version,level,createdAt,answer}](이전 답, 오래된 것부터. 최신 답은 `answer`), reask:{count,reason,by}}` / `404`(없음·삭제됨·번호 형식 오류). 화면이 5초마다 조회(완료·실패면 멈춤. 대화 중에는 `threadActive` 가 참이면 계속 — 아래 「대화」) |
| GET | `/ask/:id/instant` | `{notes, docs}` — 목록에서 연 질문의 즉시 결과 다시 보기(명세 보강: 폴링에 검색 쿼리를 싣지 않으려고 분리) |
| PUT | `/ask/:id/vote` | `{by, helpful: true|false|null, reason?(≤200, 👎 일 때만)}` → `200 {votes:[{by,helpful,reason,updatedAt}]}`. 사람당 질문당 한 표(upsert), `null` 이면 취소(없는 표 취소도 `200`). 끝난(`done`) 질문만 `409`, 서로 다른 12명 넘으면 `429`(이미 표가 있는 사람의 바꾸기는 통과). `422` 검증 오류 |
| POST | `/ask/:id/feedback` | `{by, note(1~500)}`(메모만. `helpful` 은 받지 않고 `422`) → `201 {id}`. 질문당 50건 한도 `429` |
| POST | `/ask/:id/reask` | `{by, choice: 「너무 일반적이에요」|「이미 해 봤어요」|「우리 상황과 달라요」|「더 자세히 알고 싶어요」, text?(≤280)}` → `200 {status:"done", reaskCount, id, seq}`. **호환용**(T-Q5): 질문을 `pending` 으로 되돌리거나 현재 답을 지우지 않는다. 카드만 만드는 `kind='reask'` 턴(짧은 답 없음, `card_status='pending'`)을 만들고 `reask_count`·`reask_reason`·`reask_by`·`reask_at` 을 같은 묶음으로 갱신한다. 검사·우선순위는 `/turn` 과 같다. 자유 글(`text`)에 위급 신호가 있으면 reask 가 아니라 위급 후속 턴을 만든다(`201`, `/turn` 응답 모양). 위급 잠금 질문은 `422 redflag_level`, 카드 갱신 3번을 다 쓰면 `429 card_limit` |
| DELETE | `/ask/:id` | 소프트 삭제 `204`(질문자 구분 없이 가족 누구나, 기록 삭제 정책과 같다) / `404` |

### 대화 — 후속 질문·짧은 답·카드 갱신 (T-Q5, `11`)

답 카드가 나온 질문(`done`)에 이어서 묻는다. 한 번에 한 건씩 처리하고(활성 턴이 있으면 입력 잠금), 필요할 때만 원래 카드를 새 버전으로 고친다. 질문 `status` 는 대화 내내 `done` 이다.

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/ask/:id/turn` | `{body(1~1000자), askedBy(1~12자)}` → `201 {id, seq, redFlag:false}`(일반 후속, 턴 `status='pending'`). 위급 후속(`detectRedFlag`) + 질문 `done` → `201 {id, seq, redFlag:true}`(잠금·카드 대기 턴, 아래). 위급 후속인데 질문이 `done` 이 아님 → 턴 없이 새 위급 질문(`origin_question_id` = 원 질문) `201 {newQuestionId, redFlag:true}` |

검사 우선순위(처음 걸리는 것): `422 validation_error`(본문 형식, DB 보기 전) → `404`(질문 없음·삭제) → `429 too_many`(레이트리밋 — 질문과 후속·reask 가 10분 10건을 나눠 쓴다. **위급이거나 뚜렷한 위기 종류면 건너뛴다**, 카운트에는 들어간다) → `409 question_busy`(질문이 `done` 이 아님) → `409 turn_active`(활성 턴 있음) → `422 redflag_level`(reask 만) → `429 turn_limit`(위급이 아닌 턴 10번 — 실패한 턴도 센다, 삭제된 턴은 뺀다) → `429 card_limit`(reask 만, 카드 갱신 3번 사용). 활성 턴 = 짧은 답 단계(`status` 가 `pending`·`claimed`·`answering`·`reviewing`)이거나 카드를 만드는 중(`card_status='pending'`). 「활성 턴 없음·턴 수 < 10」 검사와 INSERT 는 한 문장이라 동시에 두 가족이 보내도 한 건만 생긴다(나머지는 `409`).

위급 후속은 `409 question_busy`·`409 turn_active`·`429 turn_limit`·`too_many` 를 모두 건너뛴다. 한 묶음(트랜잭션)으로 질문 `red_lock=1` + 일반 턴의 카드 대기를 `card_status='none'`·`card_note='redlock'` 으로 정리 + 위급 턴(`red_flag=1`, `status='done'`, `reply_json` 없음, `card_status='pending'`)을 넣는다. 위급 턴은 `turnsUsed`·카드 갱신 횟수(`card_updates`)에 세지 않는다. 잠금은 이 질문에서 영구적이다(워커 `/card` 가 10단계가 아닌 카드를 `422 redflag_level` 로 거절).

`DELETE /ask/:id` 는 같은 묶음에서 그 질문의 턴도 `deleted_at` 을 채운다. 질문 응답의 `/ask/:id` 새 필드는 위 표의 `GET /ask/:id` 행에 더해진 것이다:

- `workerOnline` — seen 이 2분 안이거나, 리스가 살아 있는 작업(질문·턴 짧은 답 `lease_until >= 지금`, 턴 카드 `card_lease_until >= 지금`)이 하나라도 있으면 참(작업 중에는 claim 을 하지 않아 seen 이 끊기는 것을 보정). `/overview` 의 `ask.worker.online` 도 같은 함수다.
- 워커 상태(T-WS1): `workerSeenAt`(`string|null` — `workerOnline` 이 읽는 `ask_worker_seen_at` 그대로, 켜짐이어도 함께 온다), `claimedAt`(`ask_question.claimed_at`, 집기 전 `null`), `waitSince`(`reask_at ?? created_at` — 지금 상태의 대기를 세는 시작 시각), `progressAt`(`ask_question.updated_at` — 진행 보고 `POST /api/worker/ask/:id/progress` 와 claim 이 이 열을 갱신하므로 작업 중(`claimed`·`answering`·`reviewing`)일 때만 「집 PC 마지막 응답」 시각이다). `waitSince` 의 `reask_at` 갈래는 지금 도달하지 않는다: 다시 답변은 질문을 `done` 으로 둔 채 `reask_at` 만 쓰고, 「집 PC 상태」 구역은 끝나기 전(`done`·`failed` 아님)에만 그려지므로 그 구역이 `reask_at` 을 읽을 일이 없다(코드는 그대로 둔다). 화면은 이 시각들과 `/overview` 의 `medianTotalMs7d` 로 「기다린 시간」·「작성 시작 n분 전」·「보통 약 n분」을 계산한다(숫자는 API 값).
- `threadActive`(활성 턴이 하나라도 있음), `redLock`(`red_lock=1` 또는 `red_flag=1`), `cardUpdates:{used, max}`(`max` = `ASK_REASK_MAX` 3), `turnsUsed`, `originQuestionId`(`number|null`).
- `turns:[{id, seq, kind:'followup'|'reask', askedBy, body, reaskReason, redFlag, status, reply, reviewScore, cardStatus:'none'|'pending'|'done'|'failed', cardNote:'limit'|'redlock'|null, cardVersion, createdAt, repliedAt}]` — seq 오름차순, 삭제 안 된 턴 전부(위급 포함). `reply` = 후속 짧은 답(`FollowupSchema`: `{reply, say?, fromRecords, evidence, cardUpdate:{needed, reason}, limits?}`) 또는 `null`(reask·위급 턴 / 읽을 수 없는 JSON). `cardVersion` = 그 턴이 만든 카드의 번호(= 이력 이동 뒤 최신 이력 번호 + 1).

오류 코드 규칙: `429` = 횟수 한도(`turn_limit`·`card_limit`) 또는 레이트리밋(`too_many`), `409` = 진행 중 충돌(`turn_active`·`question_busy`·`conflict`), `422` + `code:"redflag_level"` = 위급 잠금 위반. 앱은 `error` 값으로 가른다.

`/overview` 에 `ask: {pending, worker:{online, seenAt}, medianTotalMs7d, feedback7d:{up,down,notes}, redUnhandled}` 가 더해진다(`pending` = 답 기다리는 질문 수 + 활성 대화 턴 수(삭제 안 된 질문의 것), `online` = `workerOnline`(위 「대화」), `redUnhandled` = 카드를 끝내 만들지 못한(`card_status='failed'`) 위급 턴 수, 중앙값은 최근 7일 `total_ms` — 창은 `ask_question.created_at` 기준(카드 갱신이 `ask_answer.created_at` 을 새로 쓰므로), `feedback7d` = 최근 7일 표(👍/👎)·메모 수: 숫자만, 설정 화면 한 줄).

### 워커 API (집 PC 전용, 세션 아님)

경로 접두사 `/api/worker/`. **인증은 `Authorization: Bearer <토큰>` 뿐**이다: 서버는 `ASK_WORKER_TOKEN_HASH`(토큰의 SHA-256 hex)와 상수 시간 비교한다. 세션 쿠키로는 들어올 수 없고, Bearer 로는 다른 `/api/*` 에 들어올 수 없다(`04` §3-2).
`ASK_WORKER_TOKEN_HASH` 가 없거나 형식이 틀리면 `503 worker_disabled`(fail closed). 토큰이 없거나 틀리면 `401`, 실패 10분 20회 초과 시 15분 `429`(PIN 시도와 별도 집계). Origin 이 있으면 자기 origin 이어야 한다(`403`).

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/worker/ask/claim` | 질문이면 `200 {type:"question", question:{id,body,askedBy,createdAt,redFlag}, reask?:{count,reason,by,previousAnswer}}`, 대화 턴이면 `200 {type:"turn", stage:"reply"|"card", cardUpdatesLeft, redLock, turn:{id,seq,kind,body,redFlag,reaskReason,askedBy,reply,cardReason,reask?}, thread:{question,card,turns:[{by,body,reply,kind,reaskReason}]}}`(**최상위 `question` 없음** — 옛 워커가 질문으로 오해해 시도를 태우지 않게) / `204`(없음). `reask` 는 옛 방식 다시 답변으로 대기 중이던 질문일 때만(이전 답=가장 최근 이력, 읽을 수 없으면 `previousAnswer: null`). 질문과 턴을 함께 보고 위급 우선 → 오래된 순 1건을 고른 뒤, 같은 대기 조건을 다시 건 UPDATE 로 원자적으로 집는다(`status='claimed'`, 리스 5분, `attempts+1`. 0행이면 한 번 더 시도). 서버 환경변수 `ASK_TURN_CLAIM`(선택, `"0"` 이면 턴을 고르지 않고 질문 응답 모양도 `type` 없이 T-Q5 이전과 같다 — 워커만 되돌릴 때 먼저 0 으로). 상세 아래 「대화 턴 claim」. 리스가 끝났는데 시도 3번이면 `failed(too_many_attempts)` |
| POST | `/worker/ask/:id/progress` | `{status:"answering"|"reviewing"}` → `204`, 리스 5분 연장 / `409`(진행 중이 아님) |
| POST | `/worker/ask/:id/answer` | `{level, answer, reviewScore(0~10), model, workMs}` → `200 {status:"done", totalMs}`. `422`: 스키마 위반·`level` 불일치(`level_mismatch`)·60KB 초과(`too_large`)·금지어(`forbidden_word`)·위급 질문인데 10단계가 아님(`redflag_level`). `409`: 진행 중이 아님·이미 답 있음 |
| POST | `/worker/ask/:id/fail` | `{code: [a-z0-9_]{1,40}}` → `200 {status}`: 시도가 남으면 `pending`, 아니면 `failed` |
| GET | `/worker/ask/history?limit=60` | `200 {items:[{id, body, askedBy, createdAt, level, tryNowActions:[string], votes:[{by,helpful,reason,updatedAt}], notes:[{by,note,createdAt}]}]}` — 최근 끝난(`done`) 행동 질문(최신순, `limit` 1~100 정수 아니면 `400`). **본문이 들어 있어 Bearer 전용·`Cache-Control: no-store`·로그 금지**, 응답은 **200KB 상한**(넘으면 오래된 항목부터 뺀다). 질문당 표 12·메모 10개까지. 워커가 claim 직후 받아 60초 캐시해 관련 이전 질문을 고른다(`11` §7, `04` §3-2) |
| GET | `/worker/family-logs?days=120` | `200 {items:[{type, on:"YYYY-MM-DD", values}]}` — 가족 기록의 고정 칸(T-K8, 아래 「가족 기록 읽기」). `days` 는 1~180 정수(기본 120), 틀리면 `400`. 읽기 전용, 워커 생존 표시는 갱신하지 않는다 |
| GET | `/worker/ping` | `204`(생존 표시 갱신) |
| POST | `/worker/sync/start` | `{startedAt: ISO8601(Z 또는 +09:00 같은 오프셋 표기, UTC 로 바꿔 저장)}` → `200 {id}`. `422`: 형식 위반·여분 키·서버 시각 −2일/+10분 밖. 이 호출이 90일 지난 `sync_run` 행을 지운다 |
| POST | `/worker/sync/:id/finish` | `{status:'ok'|'no_new'|'failed', stage?, code?, newReports?, newComments?, lastNoteDate?}` → `204`. zod 엄격(여분 키 거절): `stage` ∈ fetch·merge·build·verify·media·downstream·commit·ingest·report, `code` `^[a-z0-9_]{1,40}$`(`failed` 는 필수, `ok`·`no_new` 는 `needs_reading`·`guide_asof_due` 만), 건수 정수 0~10000(`no_new` 는 `newReports` 0), `lastNoteDate` YYYY-MM-DD. 진행 중(`running`)인 행만 한 번 끝낼 수 있다: 두 번째 보고·이미 끝난 행은 `409`, 없는 id 는 `404`, 검증 실패는 `422`. 본문·이름은 받지 않는다 |

#### 가족 기록 읽기 (T-K8)

`GET /worker/family-logs` 는 한국 시간 오늘까지 `days` 일 안의 지우지 않은 기록을 최신 순 500건까지 읽어 **아래 칸만** 내보낸다(정본 `shared/family-logs.ts`).

| `type` | 칸과 값 |
|---|---|
| `meal` | `came`(바로 옴·달래서 옴·안 옴), `amount`(많이·조금·안 먹음), `tantrum_min`, `aggression`(물건 던짐·사람 때림), `snack_before`(조금·많이), `sick`(O) |
| `cry` | `trigger`(밴드·잠자리·식사·분리), `minutes`, `soothed_by`(안아줌·주의 돌림·스스로), `place`(집·외출) |
| `skin_pick` | `when`(영상·차·잠자리), `hand_state`(거스러미·건조·상처) |
| `bandage_step` | `step`(0~5), `result`(성공·한 칸 내림·중단) |

- 목록에 없는 값과 0~120(`step` 은 0~5) 밖의 숫자는 그 칸만 뺀다. 남은 칸이 없거나 `payload` 가 깨진 기록은 건너뛴다. 다만 `skin_pick` 은 칸이 없어도 `values: {}` 로 보낸다(뜯은 날이라는 사실이 내용이다).
- 메모, 자유 글, 적은 사람, 기기, 번호, 시각, 기분, 「없음」·「기타」·「정상」 값은 내보내지 않는다.
- 응답이 100 KiB 를 넘으면 오래된 것부터 버린다. 내용은 로그와 오류에 쓰지 않는다.

#### 대화 턴 (T-Q5)

한 claim 은 한 단계만 한다. 짧은 답을 확정(`reply`)하면 워커는 claim 을 끝내고 루프로 돌아가며, 카드가 필요하면 다음 claim 이 카드 단계(`stage:"card"`)로 같은 턴을 다시 집는다(그 사이 들어온 위급 건을 먼저 집을 수 있게). 짧은 답 단계와 카드 단계는 시도·리스 회계가 따로다(`attempts`·`lease_until` / `card_attempts`·`card_lease_until`).

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/worker/ask/turn/:tid/progress` | `{stage:"reply", status:"answering"|"reviewing"}` → `204`, 턴 `status`·`lease_until` 갱신(수락: `claimed`·`answering`·`reviewing`). `{stage:"card"}` → `204`, `card_lease_until` 만 연장(`status` 는 `done` 으로 둔다. 수락: `status='done' AND card_status='pending'`). 수락 못 하면 `409`, 턴·부모 질문이 없거나 지워졌으면 `404`. 워커 생존 표시 갱신 |
| POST | `/worker/ask/turn/:tid/reply` | `{reply:FollowupSchema, reviewScore(0~10 숫자만), model, workMs, cardWanted, cardSkip:"limit"|"redlock"|null, cardReason(≤160)}` → `200 {status:"done", cardStatus:"none"|"pending"}`. 서버가 같은 UPDATE 에서 잠금을 다시 봐서(질문 `red_lock`·`red_flag` 이고 이 턴이 위급이 아님) `cardWanted` 여도 `none`+`card_note='redlock'` 으로 둘 수 있다. `card_note` 에는 `cardSkip` 을 그대로 저장. `422`: 스키마 위반(`reviewScore: null` 포함 — 미검토 확정은 T-Q4b)·금지어(`forbidden_word`)·크기(`too_large`). `409`: 진행 중이 아님·이미 확정. `404`: 지워진 질문·없는 턴. 워커 생존 표시 갱신 |
| POST | `/worker/ask/turn/:tid/card` | `WorkerAnswerSchema` 본문(질문 `/answer` 와 같은 검증) → `200 {status:"done", cardVersion}`. 한 묶음: ① 현재 `ask_answer` 를 `ask_answer_history` 로 옮기고(`reask_count` 조건 없음) ② `ask_answer` 를 새 카드로 UPDATE(DELETE 없음 — 카드가 비는 순간이 없다. `level`·`answer_json`·`review_score`·`model`·`created_at` 만 바꾸고 `wait_ms`·`work_ms`·`total_ms` 는 첫 답 값) ③ 위급이 아닌 턴이면 `card_updates+1` ④ 턴 `card_status='done'`·`card_version`·`card_work_ms`. 모든 문장이 수락 조건을 다시 건다. 응답 순서: `404`(부모 삭제) → `409`(`card_status` 가 `pending` 이 아님) → `422 validation_error`(본문 형식) → `422 redflag_level`(위급 잠금인데 10단계가 아님. 위급이 아닌 턴이면 `card_status='none'`·`card_note='redlock'` 기록) → `429 card_limit`(위급이 아닌 턴인데 `card_updates >= 3`, `card_note='limit'` 기록) → 그 밖의 `422`(`level_mismatch`·`too_large`·`forbidden_word`). 잠금 뒤 일반 턴이 10단계 카드를 올리면 묶음 조건에서 `409`. 워커 생존 표시는 갱신하지 않는다 |
| POST | `/worker/ask/turn/:tid/fail` | `{stage:"reply"|"card", code:[a-z0-9_]{1,40}}` → `200 {status, cardStatus}`. `reply`: 질문 `fail` 과 같은 규칙(`attempts>=3` 이면 `failed`, 아니면 `pending`, `lease_until` 비움 — 냉각 없이 바로 다시 집힌다). `card`: `card_attempts>=3` 이면 `card_status='failed'`+`card_fail_code`, 아니면 `pending`(`card_lease_until` 비움 — 짧은 답은 유지). 수락 못 하면 `409` |

**대화 턴 claim**: 짧은 답 단계 후보 = `(status='pending' OR (status IN 진행 상태 AND lease_until < 지금)) AND attempts < 3`, 카드 단계 후보 = `status='done' AND card_status='pending' AND card_attempts < 3 AND (card_lease_until IS NULL OR card_lease_until < 지금) AND (부모 잠금 아님 OR 위급 턴)`(둘 다 턴·부모 `deleted_at IS NULL`). 집을 때 짧은 답 단계는 `status='claimed'`·`lease_until`·`attempts+1`, 카드 단계는 `card_lease_until`·`card_attempts+1`. 응답의 `thread` 는 claim UPDATE **뒤에** 읽는다(`question` = 원 질문, `card` = 현재 카드 또는 `null`, `turns` = 지금 턴 앞의 최근 10턴 seq 순 — 위급·reask 포함). 카드 단계면 `turn.reply`(확정된 짧은 답)·`turn.cardReason` 이 오고, reask 턴이면 `turn.reask:{count, reason, by, previousAnswer(현재 카드)}` 가 온다. claim 앞에서 정리 세 가지를 한 묶음으로 한다 — ① 잠긴 질문의 일반 턴 카드 대기를 `card_status='none'`·`card_note='redlock'`(먼저) ② 카드 시도 3번이 끝난 턴을 `card_status='failed'`·`card_fail_code='too_many_attempts'` ③ 짧은 답 시도 3번이 끝난 턴을 `status='failed'`·`fail_code='too_many_attempts'`.

- `ask_worker_seen_at` 은 claim·ping·턴 `progress`·턴 `reply` 가 갱신한다(60초에 한 번만 D1 에 쓴다. 질문 `progress`·`answer`·`fail` 과 턴 `card`·`fail` 은 갱신하지 않는다). 오류 응답에 질문·답 본문을 넣지 않는다.
- 경로가 정식 형태(`/api/worker/...` 소문자, 퍼센트 인코딩·이중 슬래시·끝 슬래시 없음)가 아니면 `404`.

## 앱 의견 (T-FB1, `06` §2-3, 표 `03` §2-fb)

가족이 화면마다 헤더 「앱 의견」 버튼으로 남기는 의견과 그 처리 상태. 정본: 서버 `server/routes/feedback.ts`(세션)·`server/routes/worker-feedback.ts`(워커, `server/routes/worker.ts` 가 등록해 이중 Bearer 대조 뒤에 붙는다), 입력 스키마 `shared/feedback-schema.ts`(열거값·한도·정규식은 도구도 쓰도록 `shared/feedback-enums.ts`), 기록자 목록 `shared/recorders.ts`(`src/lib/logs/ids.ts` 의 `RECORDERS` 를 옮기고 그 파일은 다시 내보낸다).

### 세션 API (가족)

기존 세션 가드 아래다. Bearer 만 준 GET 은 `401`(Authorization 헤더는 무시되고 세션이 없으므로), 변경 요청은 Origin 이 없으면 가드가 먼저 `403`.

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/feedback` | `{kind:"broken"\|"awkward"\|"wish", body(앞뒤 공백을 뺀 1~280자), by(RECORDERS 값), deviceId(1~64자), route(`?`·`#` 부터 자른 뒤 `^/[A-Za-z0-9/_.~%-]{0,199}$`), appVersion(`^[0-9A-Za-z.+-]{1,32}$`), build(`^([0-9a-f]{7})?$` — 빌드 환경값이 없으면 빈 값), viewportW(정수 1~10000)}` → `201 {id, status:"new"}`. zod 엄격(여분 키 `422`). `route` 는 서버가 첫 `?`·`#` 부터 잘라 저장한다(화면은 `location.pathname` 만 보낸다). `body` 에 제어 문자(`\p{Cc}`, 줄바꿈 포함)·보이지 않는 방향·폭 문자(U+061C, U+200B, U+200E, U+200F, U+202A~U+202E, U+2066~U+2069)가 있거나 `by` 가 목록 밖이면 `422 validation_error`. 한도: 같은 `deviceId` 최근 24시간 20건, 전체 최근 24시간 60건 → `429 too_many`(기기 한도는 클라이언트가 밝히는 값이라 우회할 수 있다, `04` §3-2). 검사 순서: `422` → `429` |
| GET | `/feedback?by=<기록자>` | 그 기록자가 보낸 의견 최신순 50건 `{items:[{id, kind, body, status, wontReason, reopenCount, confirm, createdAt, updatedAt, anchorId(T-FB2)}]}`. `by` 가 없거나 목록 밖이면 `422`. 공용 PIN 이라 가족 누구나 볼 수 있다(물어보기 가족 표와 같은 수준) |
| GET | `/feedback/notice?device=<deviceId>&by=<기록자, 선택>` | 반영 안내 대상 1건 `{item:{id, kind, body, updatedAt} \| null}`: `status='done' AND done_seen_at IS NULL AND (device_id = device OR by = by)` 중 `updated_at` 이 가장 이른 것. `device` 형식 오류·`by` 목록 밖은 `422` |
| POST | `/feedback/:id/seen` | `{}` → `204`. 안내 상자를 보였을 때 `done_seen_at` 이 비어 있으면 지금으로 채운다(이미 있으면 그대로 `204`). `done` 이 아니면 `409 not_done`, 없으면 `404` |
| POST | `/feedback/:id/confirm` | `{confirm:"ok"\|"still"}` → `200 {status, reopenCount}`. `done` 일 때만(`WHERE status='done'` 을 건 UPDATE, 0행이면 `409 not_done`, 없으면 `404`). `ok`: `confirm='ok'`, `done_seen_at` 이 비었으면 지금, `updated_at`=지금. `still`: `status='new'`, `reopen_count+1`, `done_seen_at=NULL`, `confirm=NULL`, `updated_at`·`family_at` = 지금 |

- `/overview` 의 `feedback: {new, broken}` 는 `status='new'` 인 행 수와 그중 `kind='broken'` 인 행 수다(P3).
- 로그·오류 응답에 `body`·`by` 를 쓰지 않는다. 오류는 일반 코드뿐이다(`422` 의 `fields` 는 키와 한국어 이유만, 입력값 없음).

### 워커 API (집 PC, Bearer)

기존 `/api/worker/*` 영역 안이다. 가드·라우트 이중 대조, 실패 제한, Origin 규칙은 위 「워커 API」와 같다(`04` §3-2). 인증 코드·가드 경로 규칙은 바꾸지 않는다.

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| GET | `/worker/feedback?after_at=<family_at>&after_id=<id>` | `(family_at, id) > (after_at, after_id)` 인 의견을 `family_at, id` 순으로 최대 100건 `200 {items:[{id, kind, body, route, appVersion, build, viewportW, status, wontReason, card, reopenCount, confirm, createdAt, updatedAt, familyAt, context(T-FB2)}], next:{afterAt, afterId} \| null, more}`. 두 파라미터는 함께 주거나 함께 뺀다(처음부터). 하나만 있거나 `after_at` 이 24자 ISO UTC(`YYYY-MM-DDTHH:MM:SS.sssZ`)가 아니거나 `after_id` 가 `^[0-9]{1,9}$` 가 아니면 `400`. `next` = 마지막 행의 두 값(행이 없으면 요청 커서 그대로, 처음이면 `null`). 응답은 **200KB 상한**: 넘으면 **뒤쪽(나중) 행부터** 빼서 커서가 건너뛰는 행이 없게 한다. `more` = 100건이 찼거나 상한으로 뺐는지. 한 행은 글 280자라 수 KB 를 넘지 않으므로 행이 있으면 적어도 한 행은 늘 담긴다. 쓰기 직전에 잡은 시각과 실제 저장 순서가 어긋나 커서가 행을 건너뛰지 않게, `family_at` 이 지금보다 5초 이상 지난 행만 준다(방금 보낸 의견은 다음 조회에 온다). `by`·`device_id` 는 내보내지 않는다(정리에 필요 없음). `Cache-Control: no-store`, 본문을 로그·오류에 쓰지 않는다. 워커 생존 표시는 갱신하지 않는다 |
| POST | `/worker/feedback/:id/status` | `{status:"queued"\|"doing"\|"done"\|"wont", wont_reason?:"dup"\|"exists"\|"scope"\|"later", card?:^T-[A-Z0-9-]+$(≤32자)}` → `200 {id, status}`. zod 엄격: 열거값 밖·여분 키·`wont` 인데 사유 없음·`wont` 가 아닌데 사유 있음·카드 형식 오류 → `422 validation_error`. `:id` 가 정수가 아니거나 없는 의견이면 `404`. 한 UPDATE 에서 `status`·`wont_reason`(`wont` 가 아니면 `NULL`)·`card`(주지 않으면 그대로)·`updated_at`=지금. `done` 이 아니던 의견을 `done` 으로 바꿀 때만 `done_seen_at`·`confirm` 을 비운다. `family_at` 은 바꾸지 않는다. 자유 글을 받는 칸이 없어 토큰으로 가족 화면에 글을 쓸 수 없다 |

- 커서 의미: 「아직 안 돼요」는 `family_at` 을 바꾸므로 다시 열린 의견은 다음 조회에 잡힌다. 워커가 상태만 바꾼 의견은 `family_at` 이 그대로라 다시 오지 않는다. `family_at` 이 같은 두 행은 `id` 로 갈라 커서 경계에서 빠지지 않는다.
- 이 경로를 쓰는 도구는 집 PC 의 `tools/admin/feedback.ts`(`09` §5-3)다.

### 짚은 곳·화면 상태 (T-FB2, 표 `03` §2-fb-2, 화면 `06` §2-4, ADR-0013)

- **`POST /feedback` 의 선택 칸 `context`**: `z.strictObject({anchorId?, trail, itemIndex?, theme, scheme, contrast, largeText, viewportH})`.
  - `anchorId`: 아이디 하나. 「화면 전체」면 뺀다.
  - `trail`: 아이디 배열, 0~4개. 짚은 요소를 뺀 조상 아이디를 바깥 → 안쪽 순서로 둔다.
  - `itemIndex`: 정수 0~999. 같은 아이디 요소가 여럿일 때만 준다.
  - `theme`: `FEEDBACK_THEMES` 값(`shared/feedback-enums.ts`). `scheme`: `"light"|"dark"`. `contrast`·`largeText`: boolean. `viewportH`: 정수 1~10000.
  - 아이디는 화면 아이디(`^[a-z][a-z0-9-]{0,23}$`) 또는 요소 아이디(`^[a-z][a-z0-9-]{0,23}(\.[a-z0-9-]{1,24}){1,4}$`, 124자 이하)다.
- **`context` 가 없는 요청**(캐시된 T-FB1 화면): 지금처럼 의견만 저장하고 화면 상태 행은 만들지 않는다.
- **형식 오류**: 위 형식·개수·열거값·범위가 틀리면 `422 validation_error` 다(`fields` 는 키와 이유만).
- **모르는 아이디**: 형식은 맞지만 등록표(`shared/feedback-anchors.ts`)에 없는 아이디는 버리고 의견은 `201` 로 저장한다. `anchorId` 가 모르는 것이면 `anchor_id` 를 NULL 로 두고, `trail` 가운데 모르는 것은 뺀다. 버린 개수를 `dropped` 에 적는다. `retired` 아이디는 아는 것으로 친다.
- **화면 쪽 자르기**: 정상 화면이 범위 때문에 `422` 를 받지 않게, 화면은 보내기 전에 값을 맞춘다. `trail` 은 가장 가까운 4개만 보내고, `itemIndex` 가 999 를 넘으면 빼고, `viewportH` 는 1~10000 으로 자른다.
- **함께 저장**: 의견 행과 화면 상태 행은 D1 `batch` 하나로 저장한다(`last_insert_rowid()`). 한쪽이 실패하면 둘 다 없다. 처음 쓰는 패턴이라 구현 PR 이 로컬 D1(`npm run dev:api`)에서 확인해 PR 에 적는다. 한도(기기 20·전체 60)와 검사 순서(`422` → `429`)는 그대로다.
- **로그**: 지금처럼 경로·상태코드만 남긴다. `context` 도 쓰지 않는다.
- **`GET /feedback?by=`**: 각 항목에 `anchorId` 를 더한다(LEFT JOIN, 화면 상태 행이 없거나 NULL 이면 `null`). 화면은 등록표 이름 맵으로 이름을 풀고, 모르는 아이디면 짚은 곳 줄을 그리지 않는다.
- **`GET /worker/feedback`**: 각 항목에 `context: {anchorId, trail, itemIndex, theme, scheme, contrast, largeText, viewportH, dropped} | null` 을 더한다. `trail` 은 배열로 풀어 준다. 상한(100건·200KB)과 뒤쪽 행부터 빼는 규칙은 그대로다(한 행의 `context` 는 1KB 미만).
- **테마 목록**: `FEEDBACK_THEMES` 는 `src/lib/theme.ts` 의 `THEMES` id 와 같아야 하고, 단위 시험이 둘을 묶는다. 이것은 ADR-0007 「테마 id 를 아는 곳」의 좁은 예외다(ADR-0013).
- 목업 `vite-plugins/mock/feedback.ts` 도 `context` 를 받고 목록에 `anchorId` 를 준다.

## 앱 안 자료 찾기 (T-G2, `11` §3-11, ADR-0015)

정본(구현 뒤): 서버 `server/routes/research.ts`(세션 API)·`server/routes/worker-research.ts`(워커 API), 공용 `shared/research-schema.ts`(zod·상수), 화면 `src/features/research/`. 표는 `03` §2-g2, 보안은 `04` §3-4. 이 절의 길은 모두 `app_setting.research_ui` 가 `1` 일 때만 열린다(아니면 아래 각 행의 「꺼짐」 응답).

### 세션 API (가족)

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| GET | `/research/me` | `{deviceTag, admin, enabled, domains}`. `domains` 는 `[값, 이름][]` 로 관리자 기기이고 켜져 있을 때만 채운다(서버가 이름을 준다 — 화면 번들을 줄이려고 글을 서버에 둔다). `deviceTag` 는 **서버가 이 요청의 서명된 세션 쿠키에서 꺼낸 기기 값**을 SHA-256 으로 바꾼 글자의 앞 12자(`04` §3-4 ①). `admin` 은 그 값이 `app_setting.admin_device_tags` 에 있는지. `enabled` 는 `research_ui`. 켜져 있지 않아도 응답한다(관리자가 등록할 표시값을 보려고). 쿠키를 풀지 못하면 `deviceTag: null`·`admin: false`. 켜져 있지 않아도 표시값은 항상 준다 |
| POST | `/ask/:id/research` | 요청 본문은 `{}`(**자유 입력 없음**, 여분 키는 `422`). → `201 {id, status:"waiting"}`. 검사 순서: `404`(잘못된 질문 번호) → `422`(본문) → `403 device_unknown`(표시값을 못 만듦) → `404`(질문 없음·삭제) → `409 research_off`(꺼짐) → `422 redflag_level`(위급 잠금 질문) → `409 question_busy`(질문이 `done` 이 아님) → `409 research_busy`(이 질문에 `waiting`·`working` 요청이 있음) → `429 research_limit`(같은 기기 24시간 3건 또는 전체 24시간 5건, `source='family'` 만 센다). 기기는 본문이 아니라 **쿠키에서 서버가 만든 표시값**으로 센다. 검사와 INSERT 는 조건부 한 문장이라 동시에 눌러도 한 건만 생긴다 |
| GET | `/ask/:id` | 위 「물어보기」 표의 응답에 `research` 를 더한다. 꺼짐이면 `null`. 켜짐이면 `{request: {id, status, code, createdAt, line} \| null, needs: [{domain, gapKind, status, label}], found: [{id, title, org, url, host, state: "unconfirmed"\|"confirmed", tag}], canReask}`. `request.line`(상태 줄)·`needs[].label`(「확보할 자료: 영역 · 빈칸 종류 — 상태」 한 줄)·`found[].tag`(「관리자가 확인하지 않은 자료」·「관리자가 읽고 확인한 자료」)는 서버가 만든 화면 글이다. `request` 는 이 질문의 가장 최근 요청. `found` 는 이 질문의 요청이 가져온 `evidence_found` 행을 먼저 싣고 남은 자리만 이 질문 `ask_need` 의 같은 (주제 영역, 빈칸 종류) 행, 또는 이 질문의 요청이 `found`·`recent` 로 끝나며 저장한 같은 (영역, 종류) 행으로 채운 것 가운데(`other` 영역은 두 경우 모두 넓혀 찾기에서 뺀다. `empty`·`timeout` 등으로 끝난 요청은 넓혀 찾지 않는다) `discarded` 가 아닌 것(`research_show_unconfirmed=0` 이면 `confirmed` 만). 같은 주소가 다른 질문에서 먼저 찾혀 `UNIQUE` 로 무시된 경우에도 이 질문 카드에 보이게 하려는 것이다(표를 더하지 않고 `0014` 한 파일 그대로). 최대 10건, `fetched_at` 최신순. `host` 는 서버가 `url` 에서 만든 ASCII 호스트로 화면이 링크 옆에 함께 보인다. **인용·요약은 이 응답에 없다**(B5). `needs` 는 `ask_need` 행(글 없음). `canReask` = 질문이 `done` 이고 `needs` 에 `secured` 가 있고, 대화에 활성 턴이 없고, 위급 잠금이 아니고, 카드 갱신 횟수가 남았다 |
| POST | `/ask/:id/reask` | 기존 호환 경로에 `choice` 값 하나를 더한다: 「새 자료로 다시 답 받기」(`text` 는 받지 않고 `422`). 이 값은 `research_ui` 가 켜져 있고 `ask_need` 에 `secured` 가 있을 때만 받는다(아니면 `409 no_new_material`). 나머지 검사·우선순위·응답은 기존 `/reask` 와 같다(카드 갱신 3번 한도 `429 card_limit` 포함). 이유는 `ask_question.reask_reason` 에 그 문구로 남는다 |
| GET | `/research/found?status=unconfirmed\|confirmed\|discarded` | **관리자 기기만**(검사 순서: 꺼짐 `404` → 관리자 아님 `403 not_admin` → 질의 `422`). 최근 50건 `{items:[{id, researchId, domainLabel, url, title, org, domain, gapKind, quotes:[string], summary, status, fetchedAt, decidedAt, movedAt}]}`. 인용·요약이 보이는 유일한 세션 경로. 「다」 호스트의 행은 `quotes: []`·`summary: null` 이다(T-K3) |
| POST | `/evidence-found/:id/decision` | **관리자 기기만**(검사 순서: 꺼짐 `404` → `403 not_admin` → 본문 `422` → `404`(없는 자료) → `409 moved`). `{decision: "confirm"\|"discard"}` → `200 {id, status}`. `unconfirmed`→둘 다 가능, `confirmed`→`discard` 가능, `discarded`→`confirm` 가능. `moved_at` 이 있으면 `409 moved`. `confirm` 인데 「다」 호스트이거나 인용이 빈 자료면 `409 no_quote`(「글을 저장하지 않는 자료라 근거로 넣을 수 없어요.」, 이미 `confirmed` 인 행도 같다. `discard` 는 된다, T-K3). 같은 상태로 다시 보내면 `200`(바뀐 것 없음, 이력도 안 쌓음). 상태 바꿈과 `research_audit` 한 줄(`detail` = `이전>새` 상태 코드값, 예 `unconfirmed>confirmed`)은 `batch` 하나로 저장한다 |
| POST | `/research/by-url` | **관리자 기기만**(검사 순서: 꺼짐 `404` → `403 not_admin` → 본문 `422` → `429`). `{url, domain}`: `url` 은 서버가 `new URL` 로 다시 읽어 https·300자 이하·포트·`user@`·조각(`#`) 없음·IP 모양 호스트 아님·`href` 가 입력과 같음(`04` §3-4 ②), `domain` 은 주제 영역 26개 값 중 하나(`other` 포함 — 모양 검사만 한다). → `201 {id, status:"waiting"}`. 서버는 저장소 안 상수 허용 호스트 목록(`shared/research-hosts.ts` 의 `RESEARCH_HOSTS`·`RESEARCH_HOSTS_DENY`, `12` §9-2 의 첫 목록과 같은 값, 호스트 이름과 그 하위 도메인에 맞고 `DENY` 가 우선)으로도 검사해 목록 밖이면 `422 validation_error`(`url`)로 거절한다. 집 PC 목록은 이 상수 안에 든 것만 실리므로 서버 검사가 위쪽 경계다. 집 PC 목록이 더 좁아 목록 밖이면 워커가 받아오기 전에 `none`·`code='not_allowed'` 로 끝낸다. 관리자 주소 넣기는 24시간 10건까지(가족 요청 상한과 따로 센다, `429 research_limit`) |

- 오류: `403 not_admin`(표시값을 못 만드는 경우는 `403 device_unknown`) · `409 research_off` · `409 research_busy` · `409 no_new_material` · `409 moved` · `409 no_quote` · `429 research_limit` 외에는 기존 코드(`401`·`403 bad_origin`·`404`·`422 validation_error`)를 쓴다. 본문에 질문 글·자료 글·기기 값을 싣지 않는다. 가족 화면 문구는 `11` §3-11.
- 위 경로는 모두 세션 가드를 그대로 받는다(`functions/_middleware.ts`·`server/http/guard.ts` 는 바뀌지 않는다). **관리자 판단은 가드가 아니라 각 라우트 안**에서 `server/research/admin.ts` 의 한 함수가 한다(`04` §3-4 ①).

### 워커 API (집 PC, Bearer)

| 메서드 | 경로 | 요청/응답 |
|---|---|---|
| POST | `/worker/research/claim` | 꺼짐이면 `204`. 가장 오래된 `waiting` 요청 한 건을 같은 조건을 다시 건 UPDATE 로 원자적으로 집는다(`status='working'`, 리스 15분, `attempts+1`). 집기는 `batch` 두 문장이다: ① 질문이 지워졌거나(`deleted_at`) 위급 잠금인 `source='family'` 의 `waiting` 요청을 `none`·`code='gone'` 으로 끝낸다(「찾아봤지만 없음」인 `empty` 와 구별되는 전용 값이고 화면에는 「이번엔 찾지 못했어요」로 그린다. 워커의 `finish` 는 이 값을 보내지 못한다) ② 그다음 가장 오래된 `waiting` 요청을 집는다. 그래서 지운 질문 글이 질문 확장·검색으로 가지 않는다. 이미 집은 뒤에 지워진 건은 그 한 번을 막지 못한다(`04` §3-4 ③). `200 {id, source, attempts, question?:{id, body}, limits?:string, url?, domain?}` / `204`. `source='family'` 면 `question` 과 그 질문의 답 카드의 **한계 줄**(`limits`, 없으면 생략)을 싣는다 — 둘 다 집 PC 에서 빈칸 종류를 고르는 데만 쓴다(`12` §10-2). `source='admin'` 이면 `url`·`domain` 만. 리스가 끝났는데 시도가 3번이면 `none`·`code='error'`. **본문이 들어 있어 Bearer 전용·`no-store`·로그 금지** |
| POST | `/worker/research/:id/progress` | `204`, 리스 15분 연장. 본문 `{attempts?}` 가 있으면 claim 때 받은 시도 번호와 같아야 한다(어긋나면 `409`). `working` 이 아니면 `409`, 가족 요청의 질문이 지워졌거나 위급 잠금이면 같은 `batch` 로 `none`·`gone` 으로 닫고 `409` — 워커는 찾기를 멈춘다 |
| POST | `/worker/research/:id/finish` | `{attempts?, code, domain?, gapKind?, sources:[{url, title, org, domain, gapKind, quotes:[string](0~3), summary:string\|null, useClass?:"가"\|"나"\|"다", fetchedAt}](0~2)}` zod 엄격(여분 키 거절). 서버는 호스트와 `useClass` 로 등급을 다시 정한다(`04` §3-4): 「다」는 인용 `[]`·요약 null 로, 「나」는 요약 null 로 저장하고, 「다」가 아닌데 인용이 비면 그 출처만 버린다(T-K3). `200 {status}`. `found` 가 아니면 `sources` 는 비어 있어야 한다. 서버는 글을 다시 정리·검사한다(`04` §3-4 ②): 형식이 틀리면 `422`, 일부 출처만 틀리거나 주소가 서버 허용 호스트 목록 밖이면 그 출처만 버리고 나머지를 저장한다(버린 개수만 응답 `dropped`). `working` 이 아니면 `409`. `ask_research` 갱신과 `evidence_found` 삽입은 `batch` 하나 |
| POST | `/worker/research/needs` | `{items:[{questionId, domain, gapKind, status:"searching"\|"secured"\|"notfound"}]}`(1~50개, 엄격). `204`. (질문, 주제 영역, 빈칸 종류)마다 upsert 하고 `changed_at` 은 상태가 바뀔 때만 갱신한다. **없는 질문·지워진 질문은 건너뛴다.** 꺼짐이어도 받는다(켜기 전에 쌓이게 — `04` §3-4 ⑤). 글·열쇠 칸이 없다 |
| GET | `/worker/research/approved` | `{enabled, items:[{id, url, title, org, domain, gapKind, quotes:[string], decidedAt}]}`. 꺼짐이면 `{enabled:false, items:[]}`. 켜짐이면 `confirmed` 이고 `moved_at` 이 없는 자료를 **결정 시각 내림차순**(같으면 id 내림차순) 100건까지(`?discarded=1` 로 물으면 `discarded:[url]` 을 함께 싣는다. 버린 주소, 새 결정부터 200개, 꺼짐이어도 싣는다. 묻지 않는 옛 워커의 응답은 그대로다, T-K5), 응답 **200KB 상한**(넘으면 오래된 결정부터 뺀다. 방금 확인한 자료가 빠지지 않게 하려는 것이다). 요약은 싣지 않는다. 「다」 호스트이거나 인용이 빈 행은 싣지 않는다(T-K3). 구역에 실릴 순서(`11` §3-11)가 정해져 있도록 항목에 `decidedAt` 을 싣는다. 워커가 질문·턴을 집은 직후 불러 집 PC 미러 파일을 다시 쓴다(`12` §10-3) |

- 워커 경로는 토큰 하나(`ASK_WORKER_TOKEN`)로 열린다. 새 권한은 위 다섯 가지뿐이다: 요청 집기·끝내기, 질문별 확보할 자료 올리기, 확인된 인용 읽기. 토큰이 새면 더 열리는 것: 자료 행 삽입(글은 서버가 다시 정리·길이 제한), 존재하는 질문 번호에 대한 `ask_need` 행(고정 목록의 값만), 확인된 인용 읽기. 관리자 결정은 토큰으로 할 수 없다(`04` §3-4 ③).
- Q-SEC 자동 수집(`tests/security/route-guard.test.ts`)에 새 라우트가 잡혀 무세션 `401` 이어야 한다.

### 동시에 찾기 (T-K4, `11` §3-10, 표 `03` §2-g3, ADR-0016)

- 워커 `POST /worker/ask/find`(Bearer). `status:"check"` 는 「아직 찾아도 되는가」만 묻는다(`sources` 는 빈 배열). 아무것도 쓰지 않고, 닫혔으면 설정과 상관없이 `409` `closed`, 열려 있으면 `200 {enabled}`. 본문(엄격) `{questionId, turnId, status:"check"|"searching"|"found"|"none"|"deferred"|"failed", code, domain, missing:[빈칸 종류], places:[호스트], sources:[{kind:"usable"|"seen", url, title, org, gapKind, quotes(0~3), summary, useClass?, fetchedAt}](0~4)}`. `found` 는 `usable` 1~2개, `none` 은 `seen` 만, 나머지는 빈 배열. 어기면 `422`. 켜는 값(`research_ui`·`research_show_unconfirmed`) 가운데 하나라도 꺼졌으면 `200 {enabled:false}`. 질문이 지워짐·위급 잠금·지금 답 10단계·부모 위기(지금 답이나 지워지지 않은 턴)거나 턴이 살아 있지 않으면 `409` `code:"closed"`. 그 밖은 `200 {enabled:true, status}`(저장된 상태). 서버는 주소·등급을 다시 정하고, 「다」는 인용을 비운다. 쓸 링크가 모두 버려지면 `none` 으로 저장한다.
- `GET /ask/:id` 에 `find` 를 더한다: `{status, line, missing, links:[{url,title,org,host,tag}], places, ask, updatedAt}` 또는 `null`(두 설정이 꺼짐·행 없음·잠금·지금 답 10단계·부모 위기(지금 답이나 턴)·가장 새 행이 `closed`). `line` 등 문구는 서버가 만든다(`server/research/labels.ts`). `searching` 이 15분 넘게 안 바뀌면 `failed` 로 준다. 인용·요약·주제 문구는 싣지 않는다.
- `GET /ask` 목록 항목에 선택 칸 `note`: 미뤘다가 찾은 자료(`code="later"`)가 7일 안이면 「자료를 찾았어요」.
- `PUT /ask/:id/vote`·`POST /ask/:id/feedback` 에 선택 칸 `version`(1~999, 보고 있던 답 번호). 1 이상 지금 판 이하면 그 값, 아니면 지금 판으로 저장한다.
- `GET /worker/ask/history`: 표·메모에 선택 칸 `version`, 항목에 선택 칸 `versions:[{version, actions}]`(의견이 가리키는 옛 판의 할 일, 최대 5).

### 찾은 자료로 답 고치기 (T-K5, `11` §3-10, 표 `03` §2-g4, ADR-0017)

- `POST /worker/ask/find` 본문에 선택 칸 `revise:"yes"|"no"`(`status:"found"` 에만). 서버는 같은 묶음에서 `ask_revise` 행을 만든다(`yes` 는 `waiting`, `no` 는 `kept`·`not_usable`). 칸이 없으면 행을 만들지 않는다.

| 메서드 | 경로 (Bearer) | 요청/응답 |
|---|---|---|
| POST | `/worker/ask/revise/claim` | 정리(닫기·시도 소진) 뒤 한 건을 집는다. 없으면 `204`. 있으면 `{id, attempts, questionId, turnId, baseVersion, question:{body, askedBy}, turnBody, answer, discarded, known}`(`discarded` = 관리자가 버린 주소: 워커가 쓰지 않는다. `known` = 지금 답까지 고쳐 쓰기로만 이어진 앞 판 출처의 `{ref, url}`). 지금 답에 부모 위기 표시 칸이 있으면(`unclear` 만 있어도) 집지 않고 `closed` 로 닫는다. 지워지지 않은 턴에 `unclear` 아닌 위기(글의 낱말 또는 짧은 답)가 있어도 같다(progress·finish 는 `409 closed`). 본문이 들어 있어 `no-store`·로그 금지 |
| POST | `/worker/ask/revise/:id/progress` | `{attempts}` → `204`(리스 5분 연장) / `409` |
| POST | `/worker/ask/revise/:id/finish` | `{attempts, result:"revised"\|"kept"\|"failed"\|"release", code, answer?, model?, workMs?, sources?, holds}` → `200 {status}`. `sources` = `[{ref, org, url, grade, use:"basis"\|"brief", quote}]`, `holds` = `[{url, code}]`. `409`: 시도·리스·질문 상태가 안 맞음(`closed`), 보낸 출처가 관리자가 버린 주소(`closed`, 행은 `kept`·`discarded`) 또는 지금 답의 판이 바뀜·활성 턴 처리 중(`stale`, 행은 `waiting` 으로 돌아가고 시도 하나를 돌려준다). `422`: 아래 서버 검사 위반(행은 `failed` 규칙) |

- `revised` 의 서버 검사: 답 스키마·크기·금지어, `kind="behavior"`, `fromRecords` 가 지금 답과 같음, 단계가 지금 답 이상 9 이하, `basis`·근거 ref 가 지금 답의 값·「일반 권고」·`sources[].ref` 가운데 하나, `use="brief"`·「다」 등급·글을 저장하지 않는 호스트의 ref 는 할 일의 근거가 아님, 주소가 허용 호스트, 출처의 ref 가 앞 판 출처나 함께 보낸 출처와 같으면 주소도 같음. 상세의 `revisions[].sources[].url` 은 관리자가 버린 자료면 `null`(꼬리표 「관리자가 뺀 자료」, 발췌 `null`). `research_show_unconfirmed=0` 이면 확인 전 출처도 `url`·`quote` 가 `null` 이고, 답(`answer`·`history`)의 `sources` 에서 `unconfirmed` 항목은 주소·제목·발췌가 없는 `link` 다. 그 밖의 찾은 자료는 저장한 `link` 를 등급에 따라 `full`·`excerpt` 로 바꿔 인용 한 줄(`quote`)을 싣는다(T-U3, `11` §3-13). 보류(`holds`)는 아직 정하지 않은(`unconfirmed`) 행에만 건다. 바뀜(`change`·`changed`)은 서버가 다시 계산한다. 가족의 카드 갱신 횟수는 올리지 않는다.
- `GET /ask/:id` 에 `revisions:[{version, afterTurnId, lines, changed, sources:[{ref, tag, url, quote}]}]`(끝난 것만. `sources` 는 그 판에서 넣은 출처와, 앞 판의 출처 가운데 그 판의 답이 아직 할 일·근거에 쓰는 것. 사이에 가족의 다시 답변이 끼면 이어받지 않는다). `find.status` 에 `revising` 을 더한다(고치는 중, 30분 안. 정식 DB 를 못 읽어 쉬는 동안은 `found`). `GET /ask` 목록의 `note` 는 미뤘다가 찾아 고친 건이면 「답을 고쳤어요」.
- `GET /research/found` 항목에 선택 칸 `hold`(서버가 만든 화면 문구). `POST /evidence-found/:id/decision` 은 같은 묶음에서 보류를 지운다.

## 관리

관리 기능(적재·세션 무효화·**관리자 기기 등록·앱 안 자료 찾기의 켜고 끄기**)은 **웹 API 로 노출하지 않는다.** 관리자 PC 의 `tools/ingest`·`tools/admin` 이 wrangler 로 D1 에 직접 실행한다(공격 표면 축소).

- **좁은 예외(T-G2, ADR-0015)** — 이 세 경로뿐이다: 등록된 관리자 기기에서 「찾은 자료」 **확인 목록 읽기**(`GET /research/found`, 인용·요약을 본다)와 그 목록의 **근거로 넣기·버리기**(`POST /evidence-found/:id/decision`)와 **허용 기관 주소 넣기**(`POST /research/by-url`). 결정과 주소 넣기는 자유 글을 받지 않고(고르기와, 주소 하나·주제 영역 하나), 워커가 모아 검사한 인용 사이에서 고르거나 워커가 검사할 주소를 하나 넘기는 일뿐이다. 관리자 기기는 웹으로 만들 수 없다. **설정 변경·기기 등록·상한 변경·자료 글 고치기·지우기를 웹에 더하려면 새 ADR 이 필요하다.**
- **주소는 저장·받아오기에만 쓴다**: 서버·워커는 주소 글자를 프롬프트·가족 화면 문구에 넣지 않는다(경로·질의 300자에 임의 글이 들어갈 수 있기 때문, `04` §3-4 ②). 화면에는 워커가 받아온 마지막 주소만 링크로 나간다.

## 한도 대응
- D1 일일 한도 초과 시 D1 이 오류를 낸다 → API 는 `503 {"error":"quota_exceeded"}` 와 "내일 오전 9시(KST) 이후 다시" 안내.
