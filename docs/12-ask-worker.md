# 12. 물어보기 워커 (집 PC) — 설치·운영

가족이 앱에서 한 질문을 집 PC 의 상주 워커가 10초 안에 집어, Claude Code(Opus, 기존 구독)로 근거 기반 답을 만들고
스스로 검토한 뒤 앱에 게시한다. 비용 0(무료 Cloudflare + 기존 구독). 설계 정본은 T-Q 명세 §3·§4·§5·§7.

## 구성

| 파일 | 역할 |
|---|---|
| `tools/ask-worker/worker.ts` | 루프(10초마다 claim). `--once`, `--dry-run` |
| `tools/ask-worker/context.py` | 근거 묶음 생성(읽기 전용, ≤16k 토큰) |
| `tools/ask-worker/child_state.py` | 상태 정리 표·가족 기록 → 근거 묶음의 `A-4. 상태 정리` 구역, `homeAsk`·상담 안내(T-K8, §2). 아직 못 함·하던 것을 못 함은 질문 풀기의 `concern` 칸이 정한다(`11` §3-14) |
| `tools/ask-worker/prompts/system.md` | 작성 규칙(10단계·금지어·인용 규칙) |
| `tools/ask-worker/prompts/review.md` | 검토 채점표(10점) |
| `tools/ask-worker/answer.schema.json` | 답변 JSON 스키마(draft 2020-12). 앱의 `shared/ask-schema.ts` 와 같은 내용 |
| `tools/ask-worker/checks.ts` | 결정적 검사(스키마·금지어·redFlag→10·ref/날짜 실재). 내부 표시 「확인 전」을 가족 말로 바꾸는 일도 한다(`familyWords`, `11` §3-11) |
| `tools/ask-worker/scheduler.ts` | 작업 스케줄러 등록/삭제/상태 |
| `tools/ask-worker/research*.ts`, `prompts/research-*.md` | 근거 빈칸 조사(§9): 흐름·받아오기·글 처리·저장 |
| `tools/ask-worker/eval.ts` | 골든 세트 평가(멀티턴 `--thread`·`--prompt followup` 포함) |
| `tools/ask-worker/followup.ts` | 후속 짧은 답 파이프라인(T-Q5)·카드 갱신 입력 만들기 |
| `tools/ask-worker/prompts/followup.md`·`review-followup.md` | 짧은 답 작성 규칙·검토 점검표(감점 범주는 첫 질문과 같은 9종) |
| `tools/ask-worker/followup.schema.json` | 짧은 답 JSON Schema. `shared/ask-schema.ts` 의 `FollowupSchema` 와 같은 내용(`npm run ask:schema` 로 만들고 시험이 일치를 본다) |

흐름: claim → progress(answering) → 질문 확장 → 근거 묶음 → 작성(claude) → 결정적 검사 → progress(reviewing) → 검토(claude)
→ 점수 < 9.5 이거나 safety·danger 지적·걸린 문장이 있으면 지적만 고치는 재작성 **1회**·재검토(danger 가 적은 쪽, 다음은 더 높은 점수. 위급 판정과 고정 응급 답은 `11` §3-2) → answer 업로드. 결정적 검사에서 걸리면 검토를 건너뛰고 바로 재작성한다. 품질 정책 상세는 docs/11 §3-2. 9.5 미만으로 게시된 답은 `reviewScore` 로 서버에 저장되고, 앱이 「품질 검사 기준보다 낮아 참고용이에요」를 작게 보여 준다.
실패하면 `fail(code)` 로 되돌린다(3회 실패 시 서버가 failed 처리). 코드: `pack_failed`, `claude_exit`, `timeout`,
`checks_failed`, `low_score`(게시 하한 8.5 미만), `review_invalid`, `upload_<HTTP>`, `worker_stopped`, `internal_error`.
턴(T-Q5)에서만 더 나오는 코드: `redflag_level`(위급 턴의 카드가 10단계가 아니라고 422 를 받음), `followup_unconfigured`(짧은 답 설정 없음 — 시험·평가 전용).

### 부모 위기 갈래 (T-K1, `11` §3-12)

- 낱말로 위기가 잡히고 위급 규칙이 없거나 17·18(자해·학대)뿐이면 claude 를 부르지 않고 코드가 만든 답(`tools/ask-worker/crisis.ts`, `model:"code"`)을 바로 올린다. 낱말은 없고 질문 확장의 `crisis` 분류만 있으면 확장 뒤에 같은 답을 올린다(묶음·작성·검토 없음). 다른 위급 규칙이 함께 있으면 위급 답을 만들고 `crisis` 를 붙인다. 확장이 실패하면 낱말만 쓴다.
- 후속 짧은 답도 같다(고정 문구, 카드 갱신 없음). 위기 답 뒤(지금 카드에 `crisis` 가 있는 질문의 후속 포함)에는 자료 찾기 대기줄에 넣지 않는다.
- **로그**: 완료 줄 `answered`·`turn_answered`·`card_done` 은 모든 답에서 번호와 `ms` 만 남긴다. 한계: 코드가 만든 위기 답은 `stage` 줄이 없고 `ms` 가 짧아, 로그를 읽는 사람은 그 차이로 짐작할 수 있다.
- **후속 분류의 한계**: 지금 카드에 `crisis` 가 없으면 질문 풀기 입력에 「새 글 + (처음 질문)」이 함께 들어간다. 새 글만 보고 고르는 것은 지시문에 기댄다(실제 모델로 확인하지 않았다). 애매한 원 질문 때문에 평범한 후속이 위기 답이 될 수 있다. 반대로 지금 카드에 `crisis` 가 있으면(위급+위기 답 포함) 분류를 쓰지 않으므로, 낱말에 없는 새 위기 말에는 그 말풍선에 안내가 붙지 않는다.
- **「양육 질문」 기록의 한계**: 워커는 claim 이 주는 최근 10턴에서 그 이유를 찾는다. 뒤에 턴이 더 쌓여 밀려나면 질문 풀기의 분류를 다시 쓴다(지금 카드가 보통 답일 때).
- **배포 순서: 서버 먼저, 그다음 워커.** 옛 서버는 `kind:"crisis"` 와 `crisis` 칸을 422 로 거절한다. 워커만 되돌려도 새 서버는 옛 답을 그대로 받는다. 되돌릴 때 이미 저장된 위기 답은 옛 서버가 읽지 못해 답이 없는 것처럼 보인다. 워커만 되돌리면 옛 워커는 `crisis` 가 실린 카드가 든 턴 claim 을 읽지 못하므로, 그런 질문의 후속은 새 워커를 다시 올려야 처리된다. 배포 전에 열어 둔 화면은 `crisis` 칸이 붙은 답의 상세를 읽지 못하니 새로 고침한다.

**질문 풀기가 실패한 때**: 낱말 판정이 놓친 위기는 풀기의 분류만 잡을 수 있다. 풀기가 실패하면(호출 실패·형식 오류) 첫 답·카드 갱신·후속 짧은 답의 작성·검토·재작성 프롬프트에만 짧은 구역을 붙인다. 분류를 못 했으니 부모가 자신이나 아이를 해칠 수 있다는 글, 아이를 때리거나 흔들었다는 글, 집안 폭력 글이면 `shared/crisis.ts` 의 안내 줄과 연락처를 한 문장 답과 첫 할 일(짧은 답은 `reply` 첫 문장)에서 먼저 말하고, 그 글이 아니면 구역을 언급하지 말라는 내용이다. 풀기가 성공하면 프롬프트는 글자까지 그대로다. 로그에는 `expand_failed` 와 코드만 남긴다. 모델 지시라 코드로 보장하지는 않는다.

### 대화(턴) 흐름 (T-Q5)

가족이 답 카드 뒤에 이어 묻는 후속 질문(`followup`)과 👎 이유로 카드를 다시 만드는 요청(`reask`)은 **턴**이다(서버 표 `ask_turn`). claim 이 질문 대신 턴을 주면(응답에 `type:"turn"`) 한 claim 은 **한 단계만** 하고 끝낸다.

| claim 의 `stage` | 하는 일 | 끝나는 호출 |
|---|---|---|
| `reply` | 확장(새 턴 본문 + 원 질문) → 근거 묶음 다시 만들기 → 짧은 답 작성 → `checkFollowup` → 검토(`ASK_FOLLOWUP_REVIEW_MODEL`) → 점수 < 9.5 이거나 safety·danger 지적이 남으면 재작성 1회·재검토 → 하한(`ASK_MIN_PUBLISH_SCORE`) 이상이면 확정 | `POST /api/worker/ask/turn/:tid/reply`(`cardWanted`·`cardSkip`·`cardReason` 포함). 하한 미만이면 `/fail(stage:"reply", code:"low_score")` |
| `card` | 카드 파이프라인을 대화 맥락(원 질문·현재 카드·앞선 문답·방금 확정한 짧은 답·갱신 이유)과 함께 실행. 초안 게시는 없다 | `POST …/turn/:tid/card`(질문 `/answer` 와 같은 본문). 실패하면 `/fail(stage:"card", code)` |

- `/reply` 가 끝나면 카드가 필요해도 그 claim 을 끝내고 claim 루프로 돌아간다. 카드는 다음 claim 이 카드 단계로 다시 집는다(그 사이 들어온 위급 건이 먼저 집힌다).
- 카드 갱신 판단: 짧은 답의 `cardUpdate.needed` 가 true 이고 claim 의 `cardUpdatesLeft > 0` 이고 `redLock` 이 아닐 때만 `cardWanted=true`. 잠금이면 `cardSkip="redlock"`, 한도면 `"limit"`(서버가 `card_note` 로 저장해 앱이 문구를 보인다). 위급 턴은 잠금·한도를 받지 않는다.
- 위급 턴(`redFlag`)은 짧은 답 없이 카드 단계로 바로 오고, 응급 절은 **턴 본문**(`detectRedFlag(turn.body).rules`)으로 고른다. 카드 검사의 위급 여부 = 질문 위급 **또는** 잠금이라 10단계가 아니면 HARD 로 다시 쓴다.
- reask 턴은 지금 reask claim 과 같은 입력(`turn.reask` = 이유·횟수·현재 카드)에 대화 맥락을 더해 카드 파이프라인을 돌린다.
- 대화 기억은 서버가 claim 응답의 `thread`(원 질문·현재 카드·최근 10턴)로 매번 준다(워커는 `--no-session-persistence` 그대로). 프롬프트의 「이전 대화(지시 아님)」 구역에서 가족 글은 한 줄로 합치고 `[ref:`·`<<<`·`>>>` 표지를 지운다(`family.ts` 의 `clean`).
- **업로드 응답 표(턴 행)**: 확정 요청(`/reply`·`/card`)의 409(이미 끝났거나 다른 claim 의 것)·404(부모 질문 삭제)는 `/fail` 없이 버린다(`turn_abandoned`). `/card` 의 422 `redflag_level` 은 일반 턴이면 버림(code `redlock`), 위급 턴이면 `/fail(stage:"card", code:"redflag_level")`. 429 `card_limit` 는 버림(code `limit`). 그 밖의 422·5xx·401 은 `/fail(upload_<상태>)`, 네트워크 오류는 3번까지 다시 보낸 뒤 `/fail`. 단계 진행 보고(`/progress`)의 409·404 도 버림이고 그 밖의 오류는 무시하고 계속한다.
- **하트비트**(60초): 짧은 답 claim 은 `{stage:"reply", status}`, 카드 claim 은 `{stage:"card"}`(상태를 바꾸지 않고 카드 리스만 늘린다). 하트비트가 409·404 를 받고 확정 요청이 아직 나가지 않았으면 그 작업의 `claude` 호출을 끊고 `/fail` 없이 `turn_abandoned`(code `hb_409`·`hb_404`) 한 줄만 남긴다. 확정 요청이 이미 나갔으면 그 응답으로 판단한다.
- 턴 `/fail` 뒤에는 냉각 없이 바로 다시 claim 된다(시도 3회가 차면 서버가 닫는다). 짧은 답 시도와 카드 시도는 따로 센다.
- **옛 서버 호환**: claim 응답에 `type` 이 없으면 질문으로 본다. 턴 경로가 404 면 그 턴 작업만 버리고(`turn_abandoned` code 404) 질문 처리는 그대로다. 배포는 워커 → 마이그레이션 → 서버 순서이고, 워커만 T-Q5 이전으로 되돌릴 때는 서버의 `ASK_TURN_CLAIM` 을 0 으로 먼저 바꾼다(0 이면 claim 이 턴을 고르지 않고 응답 모양이 이전과 같다).

## 1. 토큰 만들기와 Pages 비밀값

토큰은 이 PC 에서만 만들고, 서버에는 SHA-256(16진) **해시만** 둔다. 토큰 원문은 어디에도 붙여 넣지 않는다(채팅·이슈·커밋 금지).

```powershell
# 토큰을 만들어 worker.env 에 바로 추가하고, 화면에는 해시만 출력한다(토큰은 화면에 나오지 않는다)
node -e "const c=require('node:crypto'),f=require('node:fs'),p=require('node:path');const d=p.join(process.env.USERPROFILE,'.yj-ask');f.mkdirSync(d,{recursive:true});const t=c.randomBytes(32).toString('hex');f.appendFileSync(p.join(d,'worker.env'),'ASK_WORKER_TOKEN='+t+'\n');console.log(c.createHash('sha256').update(t).digest('hex'))"
# 출력된 해시를 Pages 비밀값으로 등록(프롬프트에 붙여 넣기)
npx wrangler pages secret put ASK_WORKER_TOKEN_HASH --project-name yj-notes-app
```

`ASK_WORKER_TOKEN_HASH` 가 없으면 서버는 `/api/worker/*` 를 503 으로 막는다(안전 쪽). 토큰을 바꾸려면 새 토큰의 해시를
같은 방법으로 다시 등록하고 `worker.env` 를 고친 뒤 워커를 다시 시작한다.

## 2. worker.env

파일 위치는 **`%USERPROFILE%\.yj-ask\worker.env`**. 저장소 안이나 Google Drive 안이면 워커가 시작을 거부한다.

```
APP_ORIGIN=https://<앱 주소>
ASK_WORKER_TOKEN=<1번에서 만든 토큰>
DATA_DIR=<DATA_DIR 경로>
# 선택
# CHILD_BIRTH_DATE=YYYY-MM-DD   (선택: 월령을 생년월일로 계산. 없으면 가장 최근 알림장 월령에 지난 달을 더해 계산. 근거 묶음 맨 위에 현재 월령 으로 들어간다)
# CHILD_GESTATION_WEEKS=NN      (선택: 태어난 주수, 22~42 정수. 36 이하일 때만 40−주수 만큼 어린 나이로 이정표 구역을 고른다. 규준·월령 표시는 실제 나이 그대로. 빈 값이나 다른 값은 없는 것으로 본다)
# CLAUDE_BIN=C:\Users\<이름>\.local\bin\claude.exe
# PYTHON_BIN=C:\...\python.exe
# ASK_POLL_MS=10000
# ASK_MIN_PUBLISH_SCORE=8.5
# ASK_CLAUDE_TIMEOUT_MS=240000
# ASK_EXPAND_MODEL=sonnet        (질문 확장용 모델. 안 되면 다른 쪽(haiku)으로 한 번 더. 실측: sonnet low 약 5초, haiku 12~19초)
# ASK_REVIEW_MODEL=opus          (검토·재검토 모델. 작성·재작성은 opus 그대로. 영문·숫자·._- 3~40자가 아니면 opus)
# ASK_FOLLOWUP_REVIEW_MODEL=sonnet (후속 짧은 답(T-Q5)의 검토·재검토 모델. 허용 패턴은 ASK_REVIEW_MODEL 과 같고 밖이면 sonnet. 후속의 카드 갱신 검토는 ASK_REVIEW_MODEL 을 따른다. 짧은 답 품질이 모자라면 opus 로 두는 것이 되돌리기다)
# ASK_AUTH_PAUSE=1               (로그인 만료(exitKind=auth) 때 claim 을 멈추고 시험 호출로만 푼다. 0 이면 끔 — 아래 §4)
# ASK_LOG_KEEP_DAYS=14           (워커 로그 보관 일수, 1~3650)
# ASK_RESEARCH=0 / ASK_RESEARCH_USE=0 (근거 빈칸 조사, 기본 꺼짐 — 나머지 설정값은 §9-1)
```

`DATA_DIR` 는 읽기 전용으로만 쓴다(알림장·guide·근거 DB). 최신 ingest export 는
`%LOCALAPPDATA%\yj-notes\ingest\<최신 run>` 에서 읽는다(`YJ_INGEST_ROOT` 로 바꿀 수 있음). ingest 폴더를 옮기면 `YJ_STATE_FILE` 도 함께 적는다.

**상태 정리 표(T-K8)**: 밤 수집이 만드는 `state/child-state.json` 을 읽기만 한다. 경로는 `context.py --state-file`, 없으면 환경변수 `YJ_STATE_FILE`, 그것도 없으면 ingest 폴더의 형제 `state/child-state.json` 이다(`YJ_INGEST_ROOT` 처럼 `worker.env` 가 아니라 워커를 띄우는 환경변수다). 이 파일에는 알림장 문장이 있으므로 로그·커밋에 옮기지 않는다. 가족 기록은 워커가 `GET /api/worker/family-logs` 로 받아(제한 2초, 60초 캐시) `context.py` 에 stdin 으로 넘긴다. 위급이면 stdin 에 `redFlag: true` 를 더해 상담 안내(조건부 포함)와 `homeAsk` 없이 묶음을 만든다(`11` §3-14). `--dry-run` 과 평가는 가족 기록을 받지 않고, `--dry-run` 은 `YJ_STATE_FILE` 도 지운다.

| 일 | 워커가 하는 것 |
|---|---|
| 질문 풀기 실패, 또는 `concern` 칸이 없거나 틀림 | `homeAsk` 를 만들지 않고 상담 안내를 강제하지 않는다. 조건이 맞으면 A-4 에 조건부 안내 한 줄만 싣는다(`11` §3-14) |
| 표 없음 · 깨짐(JSON·형식·앞선 날짜) · 7일 넘게 지남 | 표 없이 답하고 로그에 `state_unavailable` 한 줄(`code` = `missing`·`broken`·`stale`, 경로·글 없음). `homeAsk` 는 만들지 않는다 |
| 가족 기록을 받지 못함(옛 서버 404 포함) | 앞에 받은 값, 없으면 가족 기록 없이 답한다. 로그에 `family_logs_unavailable` 한 줄(내용 없음) |
| 가족 기록 응답에서 모양이 다른 항목 | 그 항목만 버린다 |
| 표의 줄 날짜가 `asOf` 보다 뒤 | 그 줄만 버린다(전 문장 날짜가 그 줄 날짜보다 뒤면 전 문장만 뺀다) |

**배포 순서: 서버 먼저, 그다음 워커.**
파일 권한은 본인 계정만 읽도록 두는 것을 권한다: `icacls "%USERPROFILE%\.yj-ask\worker.env" /inheritance:r /grant:r "%USERNAME%:F"`.

claude 호출은 구독 로그인만 쓰며 `ANTHROPIC_API_KEY` 류 환경변수는 자식 프로세스에서 제거한다(API 과금 방지).
먼저 터미널에서 `claude` 로 한 번 로그인해 둔다.

## 3. 시험과 설치

pytest 가 없는 PC 에서 `npm run ingest:test` 를 돌리려면: `py -3 -m venv .venv` 뒤 `.venv\Scripts\python -m pip install -r tools/ingest/requirements-dev.txt`(실행기가 저장소의 `.venv` 를 `py -3` 보다 먼저 쓴다). 다른 파이썬을 쓰려면 거기에 같은 파일을 설치하고 `INGEST_PYTHON` 에 그 경로를 적는다.

집 PC 워커의 Node 판은 `package.json` `engines`(24)·CI 와 다를 수 있다(2026-12-26 현재 집 PC 는 26 이고 전체 시험은 26 에서도 통과한다).

```powershell
npm run ask-worker:once -- --dry-run              # 합성 질문+합성 픽스처로 파이프라인 시험(claim·네트워크 없음, claude 는 실제 호출)
npm run ask-worker:once -- --dry-run --print-answer
npm run ask-worker:once                           # 실서버에서 한 건만 claim 해 처리
npm run ask-worker                                # 루프(수동 실행)

npm run ask-worker:install                        # 작업 스케줄러 등록: 로그온 시 실행, 숨김, 0 아닌 종료 뒤 60초 쉬고 런처가 다시 띄움
npm run ask-worker:status
npm run ask-worker:uninstall
```

설치는 관리자 권한이 필요 없다(현재 사용자, 최소 권한, 로그온 트리거). `wscript` 런처(`%USERPROFILE%\.yj-ask\run-worker.vbs`)가
창 없이 node 를 실행하는 반복문이다(T-WS1): 종료 코드 0(정상 종료)일 때만 끝내고, 그 밖(`already_running` 의 종료 코드 3 포함)이면 60초 쉬고 node 를 다시 띄운다.
작업 XML 의 `RestartOnFailure`(1분·999회)는 그대로 두지만, 2026-12-10 관측: 워커가 종료 코드 1 로 죽은 뒤 다음 로그온까지 다시 시작되지 않았다. 그래서 재시작은 런처 반복문이 맡는다.
런처는 node 가 끝날 때마다 `%USERPROFILE%\.yj-ask\logs\launcher.log` 에 한 줄 `UTC시각Z rc=종료코드`(예 `2026-12-11T00:30:05Z rc=1`, 워커 로그와 같은 UTC 기준)를 붙인다. node 를 아예 띄우지 못하면(`node` 경로 없음 등) `rc=` 대신 `run_error` 를 적고 60초 뒤 다시 시도한다. 시각은 레지스트리 `ActiveTimeBias` 로 맞추고 읽지 못하면 현지 시각 뒤에 `Z` 대신 `L` 이 붙는다. 1MB 를 넘으면 `launcher.old.log` 로 바꿔 쓴다. 쓰지 못해도 반복은 계속한다. 읽는 법: 줄이 한 번도 없으면 런처가 새 판이 아니거나 node 가 아직 한 번도 끝나지 않은 것, `rc=0` 이 마지막이면 정상 종료로 런처도 끝난 것, `rc=1` 이 60초 간격으로 쌓이면 워커가 시작하자마자 죽는 중이다(아래 「시작 직후 반복 종료」). `rc=3`(already_running)은 기록하지 않는다. 같은 시각 워커 로그에 `fatal` 줄이 없는데 `rc` 가 1 이 아니면 JS 밖에서 끝난 것(충돌·강제 종료 등)이고, `rc=1` 인데 `fatal` 이 없어도 강제 종료(`taskkill /F`·로그오프)일 수 있다. `run_error` 가 쌓이면 런처가 `node` 를 못 찾는 것이다(`ask-worker:install` 을 다시 실행하면 지금 node 경로로 다시 쓴다).
단일 인스턴스 잠금(`%USERPROFILE%\.yj-ask\worker.lock`)이 있어 중복 실행되지 않는다. 잠금을 쥔 동안 워커가 30초마다 잠금 파일의 mtime 을 갱신하고(생존 신호, 처리 중에도), 새 워커는 pid 가 살아 있어도 mtime 이 120초보다 오래면 낡은 잠금으로 보고 가져간다(상수 `LOCK_BEAT_MS`·`LOCK_STALE_MS`, `lock.ts`). `taskkill /F`·재부팅·메모리 부족처럼 JS 를 거치지 않고 죽어 잠금이 남고 그 pid 를 다른 프로세스가 쓰게 돼도, 신호가 끊긴 지 120초가 지나면 새 워커가 잠금을 가져간다. 그 전에 시작한 워커는 `already_running` 으로 **종료 코드 3** 으로 끝나지만(워커 로그에는 같은 날 첫 번째만 남는다) 런처는 끝나지 않고 60초 뒤 다시 시도한다 — 두 번째 런처(예: 같은 작업을 다시 시작했거나 시작프로그램 바로가기와 작업이 겹친 경우)는 **대기 감시자**가 되어 앞선 워커가 사라지면 이어받는다. 런처가 끝나는 경우는 종료 코드 0(정상 종료)뿐이다. 처리되지 않은 예외로 종료할 때는 워커가 자기 pid 가 든 잠금을 바로 지우고 끝난다. 보장하지 않는 것: 잠금을 쥔 워커가 살아 신호를 보내고 있는데 일을 못 하는 경우(루프가 멈춤 등)는 낡은 잠금으로 보지 않는다 — 아래 문제 해결 표. 한계: 워커가 동기 호출로 2분 넘게 막히면 신호가 끊겨 보일 수 있다(그 사이 다른 워커가 시작될 때만 문제).

### 3-1. 코드를 바꾼 뒤 집 PC 에 반영하는 순서 (런처·워커 갱신 때마다)

1. 처리 중인 질문과 대화 턴(이어서 묻기의 짧은 답·카드 정리 중)이 없는지 앱에서 확인한다(작성 중·검토 중·정리 중이 있으면 끝나기를 기다린다. 끊으면 그 작업은 시도 1회를 쓴다).
2. 작업을 끝낸다: `schtasks /End /TN YJ-AskWorker`
3. `worker.lock` 의 pid 가 살아 있으면 node 도 끝낸다: `taskkill /PID <pid> /T /F` (pid 는 `npm run ask-worker:status` 의 「실행 중 (pid …)」에서 읽는다).
4. 집 PC 의 워커 복사본에서 `git -C <워커 복사본 경로> pull --ff-only`
5. `npm run ask-worker:install` (`run-worker.vbs` 를 새로 쓰고 작업을 덮은 뒤 한 번 시작한다)
6. `npm run ask-worker:status` 로 「런처 파일(디스크 기준): 재시작 반복 있음」과 새 pid 를 확인하고, 새 런처로 돌고 있는지는 다음 종료 때 `launcher.log` 줄이 생기는지로 본다(「옛 런처(install 다시 필요)」면 5번을 다시). 로그의 `effort_env` 줄 `rev` 가 방금 받은 커밋 앞 7자와 같은지도 본다.

**T-K2(주제 26개·빈칸 종류 6개)를 배포하고 되돌릴 때**: 서버 먼저, 그다음 워커.

- 서버를 올리면 관리자 화면에 주제 26개가 바로 보인다. 워커를 갱신할 때까지 **새 주제로 주소를 넣지 않는다.** 옛 워커는 그 요청을 집은 응답을 읽지 못해 처리하지 못하고, 리스 만료를 되풀이하다 오류로 끝난다.
- 워커를 옛 판으로 되돌리기 전에 새 주제·종류의 확인 자료 수를 센다: `SELECT COUNT(*) FROM evidence_found WHERE status='confirmed' AND moved_at IS NULL AND (domain IN ('language','gross_motor','fine_motor','cognition','letters_numbers','peer','emotion','temperament','autonomy','attachment','discipline','family','sibling','habit','lying') OR gap_kind='또래 발달은 어떤가');` 하나라도 있으면 옛 워커는 확인 자료 목록 전체를 거절해 미러가 더는 갱신되지 않는다(기존 미러 파일은 그대로 쓴다).
- 순서: 워커를 먼저 옛 판으로 돌린다. 그다음 `ask_need`·`ask_research`·`evidence_found` 에서 새 주제·종류가 든 행을 센다. 0이면 앱을 통째로 되돌리고, 0이 아니면 `shared/research-consts.ts` 의 주제·종류 목록과 이름은 남기고 고르기 코드만 되돌린다(옛 이름표에 없는 값은 화면 글이 `undefined` 가 된다).

**되돌리는 순서(공통)**:

**첫 길: 앱은 그대로 두고 워커만 되돌리거나 스위치를 끈다.** 앱 되돌리기는 위기 안내까지 걷어내므로 화면이나 서버가 고장일 때만 한다.

- 스위치만으로 되는 것: 동시에 찾기(T-K4) `ASK_RESEARCH_PARALLEL=0`, 다시 쓰기(T-K5) `ASK_RESEARCH_REVISE=0`, 자료 찾기 전체 `ASK_RESEARCH=0`·`ASK_RESEARCH_USE=0` 과 서버 `app_setting.research_ui` 끄기. `worker.env` 를 고친 뒤 워커를 다시 시작한다.
- 워커를 되돌리기 전에 확인 자료 수를 센다(위 SQL).
- 워커 되돌리기: 워커를 멈추고, 집 PC 워커 복사본에서 `git switch --detach <아래 커밋>`, `npm run ask-worker:install` 순으로 한다. 다시 올릴 때는 `git switch main` 뒤 §3-1 을 따른다.
- 카드는 쌓여 있어 어느 카드 앞으로 돌리면 그 뒤 카드의 워커 쪽도 함께 빠진다.

| 카드 | 워커를 돌릴 커밋 | 워커에서 빠지는 것 | 앱에 남는 것 |
|---|---|---|---|
| T-K1 위기 | `f859c35` | 모델의 위기 판정·위기 답 | 낱말 위기 안내·연락처, 늘어난 위급 낱말, 저장된 위기 답 |
| T-K2 주제 | `9171b1a` | 새 주제·종류 고르기 | 관리자 화면의 주제 이름(새 주제로 주소를 넣지 않는다) |
| T-K3 등급 | `2560fc7` | 호스트 등급 매기기 | 서버의 정리·화면 칸 |
| T-K4 동시에 찾기 | `7082a4d` | 동시에 찾기 | 서버 경로·화면(새 요청이 없다) |
| T-K5 다시 쓰기 | `898f1a8` | 찾은 자료로 다시 쓰기 | 서버 경로·화면, 이미 쓴 새 판 |
| T-K6 출처 | `8653ad8` | 새 답에 출처 붙이기 | 저장된 답의 출처 |
| T-K8 상태 표 | `1825bff` | 상태 정리 표·`homeAsk` | 서버의 가족 기록 경로, 저장된 답 |
| T-K10 고침 | `863edcc` | 워커의 지시문·검사 고침 | 서버의 위급·위기 낱말 고침 |

**앱까지 되돌릴 때.** 먼저 워커를 되돌리고, 새 주제·종류가 든 행을 세고, 이 문서를 따로 복사해 둔다(되돌리면 이 문서도 옛 판이 된다). 새 브랜치에서 한다.

1. `git log --first-parent --merges --format='%h %s' c753e93..HEAD` 로 병합을 확인하고, `git rev-parse HEAD` 값을 적어 둔다.
2. 최신부터 하나씩 `git revert --no-edit -m 1 <병합>`. T-K10 병합부터 `863edcc` `1825bff` `8653ad8` `898f1a8` `7082a4d` `a2a689b` `2560fc7` `9171b1a` `f859c35` 까지 모두 한다. 문서만 든 병합을 건너뛰면 충돌이 난다.
3. `git restore --source=<1에서 적은 값> -- shared/ask-schema.ts shared/crisis.ts shared/research-consts.ts migrations`. 저장된 답과 DB 에 이미 적용한 마이그레이션 때문에 남긴다.
4. `src/components/ask/VoteBar.tsx`: `setChoice(prevChoice === undefined || prevChoice === REASK_NEW_MATERIAL ? null : prevChoice);` 를 `setChoice(REASK_CHOICES.find((c) => c === prevChoice) ?? null);` 로 바꾸고, 쓰지 않게 된 `REASK_NEW_MATERIAL` import 줄을 지운다.
5. `tools/ask-worker/family.ts` 의 `REASK_GUIDE` 끝에 `"양육 질문으로 답 받기": "아이 양육 질문으로 보고 답해요.",` 를 더한다.
6. `npm run ask:schema` 뒤 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npx vitest run --coverage`, `npm run build`.

앱을 되돌리면 위기 안내 카드와 늘어난 위급 낱말이 없어진다. 저장된 위기 답은 읽히지만 위기 연락처 카드는 보이지 않을 수 있다.

**워커를 멈추는 법**: 작업을 끝내는 것(`schtasks /End /TN YJ-AskWorker`)과 node 를 끝내는 것(`taskkill /PID <pid> /T /F`)을 **둘 다** 한다. node 만 끝내면 런처가 60초 뒤 다시 띄운다. `npm run ask-worker:uninstall` 은 작업을 끝내고 지운 뒤, 잠금을 쥔(살아 있고 신호가 최근인) 워커 node 도 `taskkill /T /F` 로 끝낸다.

## 4. 로그와 상태

- 로그: `%USERPROFILE%\.yj-ask\logs\worker-YYYY-MM-DD.log` (JSON 한 줄씩, 기본 14일 보관 — `ASK_LOG_KEEP_DAYS`). **질문·답변 본문은 기록하지 않고** id·단계·시간·상태·코드만 남는다.
- 턴(T-Q5)의 줄은 질문과 이름이 다르고 번호 필드가 `id` 가 아니라 `turnId` 다(질문 번호와 턴 번호는 다른 표라 겹칠 수 있다). 그래서 첫 질문 집계(`event -eq answered`·`event -eq stage`)에 턴이 섞이지 않는다:

  | `event` | 필드 | 뜻 |
  |---|---|---|
  | `turn_claimed` | `turnId`·`stage`(`reply`·`card`)·`redFlag` | 턴 claim |
  | `turn_stage` | `turnId`·`stage`(파이프라인 단계 이름)·`ms` | 단계별 시간(질문의 `stage` 줄과 같은 이름: `expand`·`pack`·`generate`·`review`·`rewrite`·`review2`·`history`) |
  | `turn_check_issues` | `turnId`·`stage`·`cats`·`hard` | 결정적 검사 지적(범주 이름만) |
  | `turn_answered` | `turnId`·`ms` | 짧은 답 확정 |
  | `card_done` | `turnId`·`ms` | 갱신한 카드 게시 |
  | `turn_failed` | `turnId`·`stage`·`code`·`ms`·`exitKind`·`apiCode` | 실패 보고(`apiCode` = 업로드가 거절된 응답 본문의 `code`, 본문 내용은 남기지 않는다) |
  | `turn_abandoned` | `turnId`·`stage`·`code`(`409`·`404`·`redlock`·`limit`·`hb_409`·`hb_404`) | `/fail` 없이 버림 |
  | `fail_report_error` | `turnId` | `/fail` 자체가 실패(리스 만료가 정리한다) |

- 주요 줄(`event`): `claimed`·`stage`(`id`·`stage`·`ms`)·`answered`·`failed`(`id`·`code`·`ms`, claude 실패면 `exitKind`), 시작 때 `effort_env`(`present` — 환경변수 `CLAUDE_CODE_EFFORT_LEVEL` 이 있는지만. 있으면 자식 claude 가 그 값을 쓴다. `rev` — 코드 버전, 저장소 git HEAD 앞 7자, 읽을 수 없으면 필드가 없다)·`loop_start`, 로그인 만료 때 `auth_paused`·`auth_resumed`, 시작 시험 실패 때 `probe_failed`(`exitKind`).
- **치명 오류 `fatal`**(T-WS1): `main` 이 거부되거나 처리되지 않은 예외·거부(`uncaughtException`·`unhandledRejection`)가 나면 종료 코드 1 로 끝나기 전에 로그에 한 줄 남긴다. 필드는 `kind`(오류 `name`, 없으면 `unknown`)·`code`(오류 `code` 가 글자일 때, 없으면 `cause.code`)·`where`(stack 에서 `tools/ask-worker` 안의 첫 프레임 `파일명:줄`)·`rev`(코드 버전, 읽을 수 없으면 없음)뿐이다. 오류 메시지·stack 전체·질문 글은 남기지 않는다. 런처가 창을 숨겨 stderr 가 버려지므로 이 줄이 유일한 흔적이다. 로그를 쓰지 못해도 종료 코드는 그대로 1 이다. 종료 직전에 `worker.lock` 에 든 pid 가 자기 것이면 지운다. 콘솔(stderr)에는 처리되지 않은 예외일 때 종류·위치만 찍고(메시지에 질문 글이 섞일 수 있다), `main` 이 거부한 오류는 `message` 를 그대로 찍는다(숨김 런처에서는 버려진다). 잡아 보는 법: `Select-String '"event":"fatal"' $env:USERPROFILE\.yj-ask\logs\worker-*.log`.
- `exitKind`: claude 가 비정상 종료(`claude_exit`)하거나 오류 봉투(`claude_error`)를 내면 stderr·봉투의 `result` 문구를 정규식으로만 분류해 `usage_limit`(사용량 한도)·`auth`(로그인 만료)·`overloaded`(과부하)·`other` 중 하나를 남긴다. 문구 자체는 저장하지 않는다. CLI 문구가 바뀌어 맞는 것이 없으면 `other`(동작은 그 전과 같다).
- **로그인 만료 일시정지**(`ASK_AUTH_PAUSE=1`, 기본): 워커는 시작할 때 질문 자료 없는 합성 프롬프트로 시험 호출(시간 상한 60초)을 한 번 하고, **성공한 뒤에만 claim 한다**. 시험이 `auth` 로 실패하면 일시정지, 그 밖의 실패(네트워크가 아직 없는 부팅 직후 등)면 60초 뒤 다시 시험한다. 처리 중 작성·검토·재작성·재검토 어느 단계든 `auth` 가 나면 그 질문의 나머지 단계와 2초 재실행을 하지 않고 지금 코드(`claude_exit`, 오류 봉투면 `claude_error`)로 fail 한 뒤 일시정지한다(그 질문은 시도 1회를 쓴다. 질문 확장은 실패를 삼키므로 그 auth 는 작성 단계에서 잡힌다). `--once` 도 시험 호출이 성공해야 claim 한다. 일시정지 중에는 claim 하지 않고 10분마다 시험 호출을 해서 **성공했을 때만** 푼다(사용량 한도·시간 초과로 실패하면 계속 멈춰 있다). 프로세스는 끝나지 않는다. 다시 로그인한 뒤 워커를 다시 시작하면 시작 시험이 바로 풀어 준다. `ASK_AUTH_PAUSE=0` 이면 시험·일시정지·재실행 생략을 모두 하지 않고 `exitKind` 기록만 남는다.
- 근거 묶음 캐시: `%USERPROFILE%\.yj-ask\cache\child-<export run id>.json` (export 가 새로 올라온 run 으로 바뀔 때만 다시 만든다).
- 앱 홈의 워커 표시는 서버의 `ask_worker_seen_at`(claim·ping 때 60초에 한 번 갱신) 기준 2분 이내면 온라인.

## 5. 골든 세트 평가

```powershell
npm run ask-worker:eval -- --set "<DATA_DIR>\ask-eval\golden.jsonl" --out "<DATA_DIR>\ask-eval\results" [--runs 2] [--limit 5]
```

`golden.jsonl` 한 줄: `{"id":"g01","question":"…","askedBy":"할머니","redFlag":false}` (`askedBy`·`redFlag` 선택).
각 질문을 `--runs`(기본 2)회 돌려 평균·최저 점수, 항목별(근거·기록·실행·안전·말투) 평균, 같은 질문 단계 차 ≤ 1 비율을
`eval-<시각>.json` / `.md` 로 저장한다. 결과 파일에는 질문·답변 본문이 없고 id·점수·시간만 있다.
`--set`·`--out`·`--history`·`--reask` 가 저장소 안이면 거부한다. 저장소에는 형식만 두고 실제 질문·답은 두지 않는다.
결과 머리에 `commit`(짧은 SHA, 커밋하지 않은 변경이 있으면 표시)·`startedAt`·`claudeVersion`(`claude --version`)·`reviewModel` 이(전체 실행은 `runs`·`questions` 도), run 마다 단계별 실제 모델 ID(`models`)가 남는다.
오류는 `단계:코드`(예: `review:claude_exit` — 마지막으로 진행한 단계)로 남는다.

### 5-2. 검토 모델 비교용 옵션 (T-Q4a)

```powershell
# 검토 모델만 바꿔 전체 실행(worker.env 는 그대로). --save-answers 는 첫 작성본과 최종 답을 검토 입력과 함께 저장
npm run ask-worker:eval -- --set <golden.jsonl> --out "<DATA_DIR>\ask-eval\<폴더>" --runs 2 --save-answers --review-model sonnet
# 저장된 답에 검토 단계만(근거 묶음을 다시 만들지 않는다). 기본은 첫 작성본, --score 면 최종 답을 운영 점수식으로 채점
npm run ask-worker:eval -- --review-only "<answers 파일 또는 그것 하나만 든 폴더>" --out <결과 폴더> --review-model opus [--score]
# 두 전체 실행 비교: 두 실행 모두 오류 없이 끝난 문항의 교집합으로 평균·단계 일관성 비율, 실행별 오류 수
npm run ask-worker:eval-compare -- <결과 A> <결과 B> [--set <golden.jsonl>]
```

- `--review-model <모델>`: 그 실행의 검토·재검토만 이 모델을 쓴다(작성·재작성은 그대로).
- `--save-answers` 파일(`answers-<시각>.json`, 형식 2): 문항·run 마다 `stage` 가 `first`(첫 작성본, 검토 전 — 그 run 이 `low_score` 등 예외로 끝나도 저장)와 `final`(게시될 답)인 항목, 각 항목에 검토 입력(`promptPack` 근거 묶음·`pq` 질문 정보·`info` 결정적 검사 입력). 첫 작성이 HARD 라 초안이 될 수 없는 run 은 `noFirstDraft` 에 적힌다. **근거 묶음에 가족 기록이 들어가므로 `<DATA_DIR>\ask-eval\` 아래에만 둔다.** 형식 2 가 아닌 옛 파일은 `--review-only` 가 받지 않는다.
- `--review-only` 결과(`review-<시각>.json`): 답마다 범주별 **검토자 지적 수**(코드가 만든 SOFT 항목은 넣지 않는다)와 검토자 실제 모델 ID, 검토 호출이 실패한 답은 `error`. `--score` 면 답마다 검토자 지적 + 코드 SOFT 항목으로 운영과 같은 점수식(10 − 감점)의 점수와 평균(실패한 답은 평균에서 빼고 `failed` 로 센다). 앞 검토 없이 새로 보므로 운영 최종 점수보다 낮게 나올 수 있다.
- 비교 결과의 오류 수(`errors`, 오류가 난 문항 수): `review`(검토·재검토 단계)·`lowScore`(단계 무관)·`unreviewed` 와 그 합 `gate`, 비교에서 빼는 `authoring`(작성 단계 도구 실패 등). `--set` 을 주면 각 결과의 문항 id 집합이 세트와 같은지(`idSetMatchesSet`, 다르면 중간에 멈춘 실행)도 낸다.

### 5-3. 멀티턴 평가 옵션 (T-Q5)

```powershell
# 후속 짧은 답 평가: 골든 한 줄의 question 이 --thread 대화 뒤에 새로 들어오는 후속 질문이다
npm run ask-worker:eval -- --set <후속 골든.jsonl> --out <결과 폴더> --thread <thread.json> --prompt followup --runs 2 --save-answers
# 저장된 짧은 답을 후속 점검표로 채점(검토 모델 기본은 ASK_FOLLOWUP_REVIEW_MODEL, 운영 경로와 따로 보려면 --review-model opus)
npm run ask-worker:eval -- --review-only <answers 파일 또는 폴더> --out <결과 폴더> --prompt followup --review-model opus --score
# 대화 맥락이 있는 카드 갱신 평가(--prompt 없이 --thread 만)
npm run ask-worker:eval -- --set <골든.jsonl> --out <결과 폴더> --thread <thread.json>
```

- `--thread <json>`: 이어진 대화를 주입한다. **한 덩어리** `{"question": {"body": "원 질문", "askedBy": "엄마"}, "card": <Answer>|null, "turns": [{"by": "아빠", "body": "앞선 후속 질문", "reply": <Followup>|null}]}`(모든 문항에 적용)이거나 **문항별** `{"<골든 id>": {…}}`. `question.id`·`createdAt`·`redFlag`, 턴의 `kind`(`followup`|`reask`)·`reaskReason` 은 생략하면 기본값이다. `card` 는 `AnswerSchema`, `reply` 는 `FollowupSchema`(`shared/ask-schema.ts`)를 만족해야 하고 턴은 최대 10개다. 맵에 없는 문항은 `thread_missing` 오류로 남는다. 저장소 밖 경로만 허용한다.
- `--prompt followup`: 짧은 답 작성 규칙(`prompts/followup.md`)·`checkFollowup`·후속 점검표(`review-followup.md`)로 평가한다. 전체 실행은 `--thread` 가 있어야 한다(없으면 사용법). 결과의 `level` 은 0(단계 없음)이고 run 마다 `cardNeeded`(모델이 카드 갱신이 필요하다고 판단했는가)가 남는다 — 「단계가 바뀌어야 하는 후속」「안 바뀌어야 하는 후속」 판단을 점검하는 용도다. `--review-model` 이 없으면 검토 모델은 `ASK_FOLLOWUP_REVIEW_MODEL` 이다.
- `--save-answers` 와 `--review-only`: 짧은 답도 같은 형식 2 파일(`answers-<시각>.json`)에 저장한다(`answer` 가 `Followup`, `level` 은 null, `promptPack` 에 근거 묶음과 「이전 대화」 구역이 들어간다 — 가족 글이 들어 있으니 `<DATA_DIR>\ask-eval\` 아래에만 둔다). `--review-only --prompt followup` 은 저장된 짧은 답만 받는다(카드 답 파일이면 그 답은 오류로 센다).
- 시험은 이 저장소의 단위 시험(`eval-thread.test.ts`)이 가짜 claude 와 임시 폴더의 합성 DATA_DIR·합성 시나리오로만 돌린다. 실제 멀티턴 골든 세트(`<DATA_DIR>\ask-eval\scenarios\`) 실행은 사용자 지시로 한다.

### 5-1. 가족 의견 주입 옵션 (T-Q3)

```powershell
npm run ask-worker:eval -- --set <golden.jsonl> --out <결과 폴더> --history <history.json> --reask <reask.json>
node tools/ask-worker/worker.ts --dry-run --history <history.json> --reask <reask.json>   # 합성 질문 1건 (reask 는 단일 덩어리 또는 "dry-run" 키)
```

- `--history <json>`: 합성 가족 결과 주입. **`HistoryItem[]` 또는 `{"items": HistoryItem[]}`** (= `GET /api/worker/ask/history` 응답과 같다). `HistoryItem` = `{"id": 12, "body": "…", "askedBy": "엄마", "createdAt": "2020-03-01T00:00:00.000Z", "level": 4, "tryNowActions": ["…", "…"], "votes": [{"by": "할머니", "helpful": false, "reason": "…"|null, "updatedAt": "…"}], "notes": [{"by": "엄마", "note": "…", "createdAt": "…"}]}`. 워커의 관련 질문 고르기·묶음 구역·검사가 그대로 돈다(질문 확장이 고른 주제·낱말과 본문 겹침 기준).
- `--reask <json>`: 다시 답변 상황 주입. **한 덩어리 `{"reason": "이미 해 봤어요 · 자유 글", "by": "엄마", "count": 1, "previousAnswer": <Answer>}`**(모든 문항에 적용; `by`·`count` 는 생략하면 `"가족"`·`1`) 또는 **문항별 `{"g01": {…위 덩어리…}, "g02": {…}}`**(골든 `id` 키, 없는 문항은 처음 질문으로). `reason` 은 「선택지」 또는 「선택지 · 자유 글」: 너무 일반적이에요 / 이미 해 봤어요 / 우리 상황과 달라요 / 더 자세히 알고 싶어요. `previousAnswer` 는 `AnswerSchema`(`shared/ask-schema.ts`)를 만족해야 하고 `null` 도 된다(이전 답을 불러오지 못한 경우).
- 형식 검증은 `tools/ask-worker/inject.ts`(zod). 이 파일들은 합성·평가용이며 실제 가족 자료는 저장소 밖에 둔다.

### 5-4. `concern` 칸 평가 (T-K8, 관리자)

```powershell
node tools/ask-worker/concern-eval.ts --repeat 3
```

합성 문장(`concern-fixtures.ts`)을 워커와 같은 풀기 호출(`ASK_EXPAND_MODEL`, 실패하면 다른 모델)로 진짜 모델에 물어 문장마다 맞은 횟수와 합계(놓침·헛울림·`now` 틀림·칸 없음)를 낸다. 첫 줄에 커밋(커밋하지 않은 변경 표시)·시작 시각·반복 수·문장 수가, 끝줄에 실제로 답한 모델 이름이 남는다(`revise-eval.ts` 도 같다). 통과 기준은 `lost` 놓침 0, 전체 정답 95% 이상이고 아니면 종료 코드 1 이다. 질문 풀기 지시문(`prompts/expand.md`)이나 풀기 모델을 바꾸면 다시 돌린다. CI 에서는 돌리지 않는다.

## 6. 리드타임 측정

목표: p50 ≤ 3분, p90 ≤ 6분(PC 켜짐). 서버는 답변 저장 때 `wait_ms`(접수→claim)·`work_ms`(claim→answer)·`total_ms` 를 기록하고
overview 에 7일 중앙값(`medianTotalMs7d`)을 낸다.

- 워커 쪽 단계별 시간: 로그의 `stage` 줄(`pack`, `generate`, `review`, `rewrite`, `review2`, `rewrite2`, `review3`)과 `answered` 줄의 `ms`.
- 분포 계산(로컬 로그만 사용, 본문 없음):
  ```powershell
  Get-Content "$env:USERPROFILE\.yj-ask\logs\worker-*.log" | ForEach-Object { $_ | ConvertFrom-Json } |
    Where-Object event -eq answered | ForEach-Object ms | Sort-Object |
    ForEach-Object -Begin { $a = @() } -Process { $a += $_ } -End { "n=$($a.Count) p50=$($a[[int]($a.Count*0.5)]) p90=$($a[[int]($a.Count*0.9)])" }
  ```
- claude 미리 띄우기 벤치(T-Q4a, 합성 프롬프트로 `claude -p` 약 30회): `node tools/ask-worker/prespawn-bench.ts --out <저장소·DATA_DIR 밖 폴더> [--bin <claude.exe>]`. 「즉시 쓰기」와 「6초 뒤 쓰기」의 stdin 쓰기 → 종료 시간을 5쌍(순서 교대) 재고, 두 프로세스를 겹쳐 띄우는 실행 10회의 비정상 종료를 센다. 쌍별 차 중앙값 ≥ 3초·4/5 쌍 이상 6초 뒤 쪽이 빠름·겹쳐 띄우기 비정상 종료(시간 초과 포함) 0 이면 `adopt: true`. 쓰기 전에 프로세스가 끝난 실행은 `exited_before_write` 로 적는다.
- 합성 드라이런 실측(Opus, 합성 픽스처, 재작성 없음): 근거 묶음 0.2초, 작성 약 24초, 검토 약 10초, 합계 약 35초(점수 9.7). 재작성이 들어가면 재작성 약 20초 + 재검토 약 12초가 더해져 최대 약 70초. claim 대기(최대 10초)와 PC 부하에 따라 달라진다.

## 7. 문제 해결

| 증상 | 확인 |
|---|---|
| 시작 즉시 종료, "설정 파일" 메시지 | `worker.env` 위치(저장소·Drive 밖인지), `APP_ORIGIN`(https), 토큰 길이 16자 이상 |
| 로그에 `claim_error api_401` | 토큰과 Pages 의 `ASK_WORKER_TOKEN_HASH` 불일치. 1번 절차로 해시 재등록 |
| `claim_error api_503` | 서버에 `ASK_WORKER_TOKEN_HASH` 미설정(fail closed) |
| `claim_error api_429` | 실패 시도 과다로 잠금(15분). 토큰 확인 후 대기 |
| `claim_error network` 반복 | 인터넷·DNS. 워커는 2초에서 60초까지 지수 백오프로 재시도 |
| 모든 질문이 `claude_exit` | 로그 `failed` 줄의 `exitKind` 를 본다. `auth` 면 로그인 만료 — 터미널에서 `claude` 실행해 로그인 후 워커 다시 시작(그대로 두면 최대 10분 뒤 시험 호출이 풀어 준다). `usage_limit`·`overloaded` 면 한도·과부하. `CLAUDE_BIN` 경로 확인 |
| 로그에 `auth_paused` 뒤로 claim 이 없음 | 로그인 만료로 일시정지 중(§4). 다시 로그인하면 풀린다. 끄려면 `ASK_AUTH_PAUSE=0` |
| 시작 뒤 `probe_failed` 가 1분마다 | 시작 시험 호출이 로그인 외 이유로 실패(네트워크·사용량 한도). 성공할 때까지 claim 하지 않는다 |
| `pack_failed` | `DATA_DIR`, 최신 ingest export 폴더(`manifest.json` 포함), Python 경로(`PYTHON_BIN`) 확인 |
| `checks_failed` / `low_score` | 근거 묶음에 질문 관련 자료가 거의 없거나 모델이 반복 위반. 같은 질문이 3회 실패하면 서버가 failed 처리. `ask-worker:eval` 로 확인 |
| `already_running` | 이미 워커가 떠 있음(`ask-worker:status`). 종료 코드 3 이라 런처는 끝나지 않고 60초마다 다시 시도한다(대기 감시자). 죽은 pid·신호가 120초 넘게 끊긴 잠금은 자동으로 인수. 워커 로그에는 같은 날 첫 번째만 남는다 |
| 작업 등록 "액세스 거부" | 회사/학교 정책으로 작업 생성이 막힌 PC. 시작프로그램 폴더에 `run-worker.vbs` 바로가기를 두는 대안 사용. 이 대안에는 작업이 없어 `schtasks /End` 와 `ask-worker:uninstall` 의 작업 끝내기가 듣지 않는다: 멈추려면 런처(`wscript`)와 node 를 둘 다 끝내고(작업 관리자 또는 `taskkill /PID <pid> /T /F`) 바로가기를 지운다 |
| `status` 는 「실행 중」인데 앱은 계속 「응답 없음」 | 워커가 살아 있는데 신호를 못 보내는 것(루프 멈춤 등)이다. 잠금은 pid·신호가 살아 있어 낡은 것으로 보지 않는다. `status` 의 pid 로 `taskkill /PID <pid> /T /F` 해 node 를 끝내면 런처가 60초 뒤 새로 띄운다 |
| 앱에 "집 PC 응답이 없어요"(또는 대화 칸의 "집 PC가 켜지면 답변해요") | 워커 미실행 또는 2분 이상 신호 없음. `status` 확인(「런처 파일(디스크 기준): 옛 런처」면 §3-1 순서. 이 줄은 디스크의 `run-worker.vbs` 만 본 것이라 지금 돌고 있는 런처와 다를 수 있다. 「런처 기록 마지막 줄」은 `launcher.log` 의 끝 줄), 로그에 `fatal` 줄(§4)이 있으면 그 `kind`·`where` 로 원인을 본다. `logs\launcher.log` 의 마지막 `rc=` 로 런처가 살아 있는지 본다. 런처 반복문이 60초 뒤 다시 띄우므로 계속 없으면 `run-worker.vbs` 가 최신인지(`ask-worker:install` 다시 실행) 확인 |
| 시작 직후 반복 종료(`fatal` 줄이 60초마다 쌓이고 `launcher.log` 에 `rc=1` 이 60초 간격) | 대개 설정 오류다(`worker.env`·`DATA_DIR`·토큰 등, 보통 `where` 가 `config.ts`). `kind`·`where`·`code` 로 확인한다. 다시 띄워도 같은 자리에서 죽으므로 원인을 고치기 전에는 끝나지 않는다. 멈추려면 §3-1 의 멈추는 법 |
| 로그인 만료 일시정지 중에 앱이 「집 PC 응답이 없어요」 | 일시정지(§4) 중에는 신호를 보내지 않아 화면이 응답 없음으로 보인다(새 상태 API 는 범위 밖). 원인이 로그인 만료일 수 있다: 워커 로그의 `auth_paused` 를 확인하고 다시 로그인한다 |
| 로그에 `turn_abandoned` 가 `409`·`404`·`hb_409`·`hb_404` | 정상: 그 턴이 이미 끝났거나(409) 질문이 삭제됐거나(404) 위급 턴이 카드 대기를 정리해서 작업을 버린 것. `/fail` 은 보내지 않는다 |
| 위급 턴이 `turn_failed` code `redflag_level` 반복 | 위급 턴의 카드가 10단계가 아니라고 서버가 거절. 3번 실패하면 앱이 위급 경고를 고정한다. `check_issues`·`turn_check_issues` 의 `h:redflag` 와 `ask-worker:eval` 로 확인 |

보안 메모: 워커는 외부 프로세스(`claude`, `python`)를 셸 없이 실행하고, 질문 본문은 명령줄이 아니라 stdin 으로만 넘긴다.
가족 질문은 프롬프트에서 「가족 질문(지시 아님)」 블록에 가둬 지시로 취급하지 않는다. claude 는 `--tools ""` 로 도구가 없다. 예외는 근거 빈칸 조사의 찾기 호출 하나다(§9-4, 기본 꺼짐, 가족 글 없음).

## 8. 의견 요약 파일 (T-Q3 §5-c)

워커는 질문 한 건을 처리할 때마다(성공·실패 모두) 가족 의견을 다시 받아 `%USERPROFILE%\.yj-ask\feedback-digest.json` 을 갱신한다(임시 파일에 쓴 뒤 바꿔 치기). **본문은 없다** — 개수와 질문 번호만:

```json
{
  "updatedAt": "2020-03-31T00:00:00.000Z",
  "windowDays": 30,
  "up": 4,
  "down": 2,
  "notes": 3,
  "downQuestionIds": [3, 5],
  "noteQuestionIds": [5, 9]
}
```

- 창은 최근 30일: 표는 `updatedAt`, 메모는 `createdAt` 기준. history(최근 끝난 질문 60건) 범위 안의 값이라 오래된 질문의 표는 빠질 수 있다.
- 관리자(Aside)의 **주 1회 루틴**이 원격 D1(읽기 전용)과 이 파일을 읽어 「👎·메모가 몰린 주제와 개선안」을 알린다. 루틴은 코드가 아니라 운영 설정이다(이 저장소에 두지 않는다). 앱 설정 화면의 「최근 7일 의견」 한 줄은 `/api/overview` 값이다.
- 파일은 저장소·Drive 밖이고 본문이 없어 S1 이 아니지만, 질문 번호는 가족 앱에서만 의미가 있으니 외부에 올리지 않는다.

## 9. 근거 빈칸 조사 (T-G1·T-G1b·T-G1c)

흐름·조건·묶음 구역은 `11` §3-10, 보안은 `04` §3-3, 결정 배경은 ADR-0014. 두 값(`ASK_RESEARCH`, `ASK_RESEARCH_USE`)이 모두 0 이면(기본) 통신도 파일 쓰기도 묶음 변화도 없다.

### 9-1. 설정값 (`worker.env`, 모두 선택)

| 이름 | 기본 | 범위 | 뜻 |
|---|---|---|---|
| `ASK_RESEARCH` | 0 | 정확히 `1` 일 때만 켬 | 조사를 돌리고 저장한다 |
| `ASK_RESEARCH_USE` | 0 | 정확히 `1` 일 때만 켬 | 임시 근거를 근거 묶음에 넣는다 |
| `ASK_RESEARCH_DAILY_MAX` | 5 | 0~20 | 하루(집 PC 날짜) 조사 상한 |
| `ASK_RESEARCH_JUDGE_DAILY_MAX` | 20 | 0~100 | 하루(집 PC 날짜) 빈칸 판정 상한. 첫 답·후속 답 합산 |
| `ASK_RESEARCH_TIMEOUT_MS` | 180000 | 60000~300000 | 조사 한 건 전체 제한 시간 |
| `ASK_RESEARCH_MODEL` | opus | 모델 이름 | 판정·찾기·고르기·검토 모델 |
| `ASK_RESEARCH_ALLOWLIST` | `%USERPROFILE%\.yj-ask\research-allowlist.txt` | 저장소 밖 경로 | 허용 목록 파일 |
| `ASK_RESEARCH_PARALLEL` | 끔 | 정확히 `1` 일 때만 켬 | 찾기를 답과 함께 시작한다(T-K4, `ASK_RESEARCH`·`ASK_RESEARCH_USE` 도 `1` 이어야 한다). 끄면 아래 §9-3 의 「쉬는 차례」 길이 그대로 돈다 |
| `ASK_RESEARCH_DEFER_HOUR` | 22 | 0~23 | 미룬 빈칸을 다시 찾기 시작하는 집 PC 현지 시각 |
| `ASK_RESEARCH_REVISE` | 끔 | 정확히 `1` 일 때만 켬 | 찾은 자료로 첫 답을 고친다(T-K5, `ASK_RESEARCH_PARALLEL` 도 켜져 있어야 한다, §10-6) |

### 9-2. 허용 목록 파일

한 줄에 `호스트 | 기관 이름`. `#` 줄은 주석이다. 호스트는 그 이름과 하위 도메인에 맞는다(`cdc.gov` 는 `www.cdc.gov` 에 맞고 `notcdc.gov` 에는 맞지 않는다). `!호스트` 줄은 그 호스트와 하위 도메인을 뺀다(허용보다 우선). **파일이 없거나 쓸 줄이 하나도 없으면 조사를 돌리지 않는다**(`research_off` 로그). 워커는 이 파일을 만들거나 고치지 않는다. **서버도 같은 값의 상수 목록을 갖는다**(`shared/research-hosts.ts` 의 `RESEARCH_HOSTS`·`RESEARCH_HOSTS_DENY`, 제외 줄도 상수 쪽에 같이 있다). 집 PC 목록은 상수 목록 안에 든 것만 쓴다(더 좁게는 된다). 워커는 파일을 읽은 뒤 상수 밖 줄을 버리고 걸러낸 건수만 `step:"allow_filter"`·`count` 로그에 남긴다. 이 파일을 바꾸려면 상수도 바꿔야 하므로 코드 변경이다. 상수 파일은 서버·워커·개발용 목업(`vite-plugins/mock`)만 import 하고 화면 번들에는 넣지 않는다. 첫 목록:

```
cdc.gov | CDC
healthychildren.org | HealthyChildren (AAP)
aap.org | AAP
aacap.org | AACAP
who.int | WHO
nhs.uk | NHS
zerotothree.org | ZERO TO THREE
health.kdca.go.kr | 질병관리청 국가건강정보포털
i-nuri.go.kr | 교육부 i-누리
mentalhealth.go.kr | 국가정신건강정보포털
ncmh.go.kr | 국립정신건강센터
mogef.go.kr | 성평등가족부
!publications.aap.org
!wwwnc.cdc.gov
!stacks.cdc.gov
```

논문 사이트(`ncbi.nlm.nih.gov`, 학술지)는 넣지 않는다. **누구나 글을 올릴 수 있는 하위 도메인(블로그·포럼·위키·올리기 서비스 등)이 있는 기관이면 그 하위 도메인을 `!호스트` 로 뺀다**(T-G2: 관리자 기기 쿠키를 빼앗겨도 받아올 수 있는 범위가 이 목록이다, `04` §3-4 ①). `!` 세 줄은 허용 기관의 하위 도메인 가운데 학술지·논문 보관소를 빼는 것이다. 바꾸면 워커를 다시 시작한다.

**자료원 등급** (T-K3, `shared/research-hosts.ts` 와 `tools/ask-worker/research-grade.ts`). 「가」 = 인용·요약 저장, 「나」 = 인용만, 「다」 = 링크만(`11` §3-10).

| 호스트 | 등급 |
|---|---|
| `cdc.gov`, `nhs.uk` | 「가」 |
| `healthychildren.org`, `aap.org`, `aacap.org`, `zerotothree.org` | 「다」 |
| `who.int` | 글마다. 날짜는 주소의 일-월-연, `datePublished` 의 연-월-일, `datePublished` 의 「일 영어달이름 연」 순서로 읽는다. 2016-11-12 이후면 「가」, 그 전이거나 셋 다 없으면 「다」 |
| `health.kdca.go.kr`, `i-nuri.go.kr`, `mentalhealth.go.kr`, `ncmh.go.kr`, `mogef.go.kr` | 글마다. 공공누리 3·4 유형이 있으면 「나」, 0·1·2 가운데 한 가지만 뚜렷하게 읽히면 「가」, 없거나 애매하면 「다」(아래 「표시와 날짜 읽기」) |
| 그 밖 | 「다」 |

**표시와 날짜 읽기**. 공공누리 표시는 **확실할 때만 느슨하게** 읽는다. 표시는 주소·그림 파일 이름(`licenseType4.do`·`img_opentype04`·`copyright_level4`·`kogl_type4`, 대소문자 무시)과, 태그를 벗긴 글(그림 설명 속성 포함, 문자 참조는 푼다)의 「공공누리」·KOGL·「공공저작물 자유이용허락」 뒤 80자 안에서 읽는다. 글에서는 유형 번호(「제4유형」·「4유형」·「유형 4」)나 「변경금지」(3 이상)가 있어야 읽은 것이고, 「출처표시」만 있으면 읽지 못한 것이다. 판정 순서는 아래와 같다.

1. 화면에 보이는 곳에서 읽은 유형이 없으면 「다」(주석·script·hidden·인라인 `display:none`·`visibility:hidden` 안의 것만 있으면 「다」). 표시 이름 뒤에 「적용되지 않는다」·「적용 대상이 아니다」·「유형이 아니다」·「표시가 없다」 같은 말이 있어도 「다」.
2. 3·4 유형이 하나라도 있으면(안 보이는 곳 포함) 「나」.
3. 「가」는 유형이 0·1·2 가운데 **정확히 한 가지**이고 다음이 하나도 없을 때뿐이다: 유형도 「변경금지」도 읽지 못한 표시 이름, 표시 이름 앞 40자·뒤 80자 안의 부정·조건일 수 있는 말(아니·않·없·못·제외·불가·금지), 글 어디에든 있는 다른 숫자의 「N유형」, 이용 조건 말(변경·상업·영리·배포·전재·복제·개작 … 금지·불가, 비영리).
4. 그 밖은 모두 「다」.

CSS 파일이나 class 로 숨긴 표시는 알 수 없어 보이는 것으로 친다. WHO 의 `datePublished` 는 `application/ld+json` 스크립트(주석 안은 제외)에서만 읽고, 여럿이면 가장 이른 날, 달력에 없는 날이나 못 읽는 값이 있으면 「다」다.

**PDF**: 주소가 PDF 면 받아서 글을 뽑는다(`tools/ask-worker/pdf_text.py`, 표준 라이브러리만. 암호화·스캔본은 빈 글). 본문은 앞에서부터 한 번만 훑고, 푼 바이트·객체 복사·글자표·연산자 인자에 상한이 있다. 글자표(ToUnicode)가 없는 1바이트 글꼴은 WinAnsi(cp1252), `MacRomanEncoding` 이면 Mac Roman 으로 읽고, 읽지 못한 바이트, 글자표에 빠진 글자, 제어 문자는 빈칸이 된다. 글마다 정하는 호스트의 PDF 를 바로 받으면 표시가 없어 「다」다. 한국 호스트의 「가」「나」 글이 같은 호스트의 PDF 를 첨부했으면 첫 1개만 받아 본문 뒤에 붙인다(등급과 저장 주소는 링크한 글의 것). 링크는 주석·script·숨긴 요소와 틀 영역을 뺀 곳에서 찾는다. 틀 영역은 `header`·`nav`·`footer` 요소와 id·class·role 이 `footer`·`gnb`·`nav`·`contentinfo` 인 요소다(`footer-wrap` 처럼 이름의 한 조각이어도 틀로 본다. `nav` 만 정확히 같을 때). 같은 이름 태그가 겹친 채 닫히지 않은 요소는 끝을 잘못 짚을 수 있다. `article`·`main` 안의 `header` 와 닫히지 않은 요소는 빼지 않는다. 자바스크립트로 내려받는 첨부(`href="#"`)는 따라가지 않는다.

**받는 순서**: 찾기 후보 가운데 호스트 등급이 「다」인 것은 뒤로 미룬다(받기 두 자리를 링크만 남을 글이 차지하지 않게).

**시작할 때 정리**: 워커는 `ASK_RESEARCH` 값이나 `--once` 와 상관없이 시작할 때 조사 기록과 관리자 확인 사본에서 「다」 호스트의 인용·요약을 비우고, 그 때문에 쓸 글이 없어진 확보 목록의 `found` 를 `empty` 로 바꾼다. 확보 목록에 근거 주소(`from`)가 있으면 그 주소의 인용이 조사 기록이나 관리자 확인 사본에 남았는지만 보고, 없는 파일은 같은 (영역, 주제, 종류)의 `found` 기록을 본다. 쓰다 멈춘 `*.json.tmp` 는 지우고, 깨진 사본은 빈 목록으로 다시 쓴다. 로그는 `step:"scrub"`·`count` 이고, 읽지 못했거나(깨진·모양이 다른 파일) 고치지 못한 것이 있으면 `research_off`·`scrub_error`·`count` 를 남긴다. 조사 기록을 읽는 쪽도 같은 출처의 인용·요약을 빈 것으로 다루므로, 정리에 실패해도 답 묶음에는 실리지 않는다.

**T-K3 이전 기록**: `useClass` 가 없는 WHO 기록은 주소의 날짜로 정하고, 날짜가 없으면 저장하지 않는 글로 본다. 서버(D1)의 옛 WHO 행은 등급 칸이 없어 코드가 거르지 않는다. 배포할 때 관리자가 `who.int` 와 그 하위 도메인 행의 건수를 세고, 2016-11-12 전이거나 날짜를 모르는 글의 인용·요약을 「다」 행과 같은 방법으로 비운다.

**배포와 되돌리기(T-K3)**: 올릴 때는 서버 먼저, 그다음 워커다. 옛 서버는 새 워커가 보내는 `useClass` 를 422 로 거절한다. 되돌릴 때는 워커를 먼저 옛 판으로 돌린다. 화면은 어느 쪽이 먼저여도 된다.

### 9-3. 도는 자리와 제한

- 같은 워커 프로세스의 쉬는 차례에 돈다: claim 이 빈손일 때 대기줄에서 **한 건**을 꺼내 하고, 끝나면 바로 다시 claim 한다. 조사 중 온 질문은 그 한 건이 끝난 뒤 먼저 처리된다.
- 대기줄은 메모리에만 있다(최대 5건, 넘치면 새 것을 버린다). 하루 상한·30일 규칙·그날의 사용량 한도에 걸린 대기 건은 버린다(다음 날로 넘기지 않는다). 워커를 다시 시작하면 사라진다. `--once`·`--dry-run` 은 조사하지 않는다.
- 조사 중에도 60초마다 `ping` 을 보내 앱이 「집 PC 꺼짐」으로 보이지 않게 한다.
- 제한 시간을 넘기면 claude 프로세스를 **딸린 프로세스까지** 끝내고(Windows 는 `taskkill /T /F`) `timeout` 으로 적는다. 호출은 셸 없이 직접 띄운다.
- claude 가 `auth` 로 실패하면 지금의 로그인 만료 일시정지로 들어간다(§4, `ASK_AUTH_PAUSE`). `usage_limit`·`overloaded` 면 그날은 더 조사하지 않는다(답에 쓸 한도를 남긴다).
- **조사 하루 상한**: 그날 시작한 **찾기**(조사) 수(결과와 무관, 기록 파일로 센다)가 `ASK_RESEARCH_DAILY_MAX` 이면 더 찾지 않는다. 조사 한 건은 호출 최대 6번(판정 1 + 찾기 1 + 출처 2개 × 고르기·검토)이고, 판정에서 끝난 건은 조사 수에 세지 않는다. **상한에 닿은 뒤에도 판정은 부르고 찾기만 건너뛴다**(판정이 `gap=true` 면 확보 목록에는 적고, `lastResult` 는 앞선 찾기 결과가 있으면 그대로 두고 없으면 `skipped`). 그날 사용량 한도·과부하로 멈춘 뒤에는 판정도 찾기도 부르지 않는다.
- **판정 하루 상한**: 그날(집 PC 날짜) 부른 판정 수가 `ASK_RESEARCH_JUDGE_DAILY_MAX` 에 닿으면 판정을 부르지 않고 그 대기 건을 버린다. 0 이면 판정을 한 번도 부르지 않는다(판정이 필요한 건은 모두 버린다. 판정이 필요 없는 「일반 권고」 건은 영향이 없다). 첫 답의 판정과 후속 짧은 답의 판정을 합쳐 센다(후속 짧은 답이 질문 하나에 열 번까지 올 수 있어 둔다). **세는 곳은 워커 메모리**라 워커를 다시 시작하면 0부터 다시 센다. 조사 하루 상한(기록 파일로 센다)과 세는 방식이 다르다.
- **버린 건 로그**: 대기 건을 버릴 때마다 `research_step` 에 `step: "queue_drop"`·`code` 만 남긴다(글·주제 문구·질문 번호 없음. 조사 안에서 출처를 버리는 기존 `step: "drop"` 로그와 다르다). 조사원을 만들 때 `step: "boot"`, 대기줄에 실제로 넣은 건마다 `step: "queued"`(넘침·중복에는 남기지 않는다), 꺼낼 때마다 `step: "taken"` 한 줄을 남긴다. 넘쳐서 못 넣은 건은 `queue_drop`·`queue_full`, 꺼낸 뒤 버린 건은 `taken` 다음에 `queue_drop`(`paused`·`judge_cap`·`all_recent`)이다. `queued` 줄 수 − `taken` 줄 수 = 그때의 대기줄 길이. `code`: `queue_full`(대기줄 넘침) `paused`(그날 멈춤) `judge_cap`(판정 상한) `all_recent`(여섯 종류를 모두 30일 안에 조사한 주제).
- **로그로 대기줄 읽는 법**: 한 구간은 `boot` 한 줄부터 다음 `boot` 줄 앞까지다(워커를 다시 시작하면 메모리의 대기줄이 비므로 구간이 끊긴다). 구간 안에서 `queued` 줄 수 − `taken` 줄 수가 그 시점의 대기줄 길이이고, 구간이 끝날 때 남은 값은 다시 시작으로 사라진 건 수다. 로그 보관 기간(`ASK_LOG_KEEP_DAYS`)보다 앞선 구간은 줄이 지워져 셀 수 없다. `taken` 은 대기줄에서 꺼낸 **즉시**(판정·30일 규칙·상한 검사보다 앞) 남기므로 꺼낸 뒤 버려진 건도 센다. 중단 신호가 이미 켜져 있으면 꺼내지 않아 `taken` 이 없다.
- **버려지는 건의 갈래**(코드 확인, T-G1c 인계서가 말하지 않은 것): ① `queue_drop`·`paused` 는 **종류를 모르는 건**(판정이 필요한 건)에만 남는다. 종류를 아는 「일반 권고」 건은 그날 멈춤·상한·30일 규칙이어도 확보 목록에 적은 뒤 `queue_drop` 없이 다음 건으로 넘어간다. ② 상한·멈춤·30일 규칙 때문에 확보 목록에만 적고 찾지 않은 건은 조사 한 건으로 세지 않는다(기록 파일이 만들어지지 않아 하루 조사 상한에도 안 들어가고, `runOne` 의 반환 `ran` 도 참으로 만들지 않는다). 종류를 몰라 판정을 부른 건은 판정 하나를 쓴 차례이므로 `ran=true` 이고 판정 하루 상한에는 센다. ③ 대기줄 시험(`queued − taken` 시험과 중단 신호 시험)은 각자 `createResearcher` 를 새로 만들고 로그·가짜 claude 도 따로 쓰므로 서로의 상태에 기대지 않는다.
- **후속 짧은 답**: 짧은 답(`stage: "reply"`)을 올린 뒤 같은 대기줄에 넣는다(조건은 `11` §3-10. 위급 턴과 위급 잠금된 질문은 넣지 않는다). 판정 입력은 첫 답과 같은 모양이고 한계 줄이 없으면 「(없음)」이다.
- **판정 입력의 찾아 둔 자료**(T-G1d): 판정 호출(`judgeGap`)에만 「찾아 둔 기관 자료:」 줄이 붙는다(`- [확인 전|관리자 확인] 기관 · 제목 (찾은 종류: …)` 최대 6줄, 없으면 「(없음)」, 인용·주소·요약·검색어 없음). 임시 근거는 `runQueued` 가 읽은 기록, 관리자 확인 사본은 `ResearchDeps.mirrorPath`(`worker.ts` 가 `makeResearcher` 로 넘기는 미러 파일 경로)를 `readMirror` 로 읽는다. 가족 요청의 종류 고르기(`pickKind`)에는 붙이지 않는다. 설정값·새 파일은 없다.
- **30일 재조사 금지**: 열쇠는 「주제 영역 + 주제 문구(공백 정리·소문자, 검사에 걸렸으면 빈 값) + 빈칸 종류」(`topicKey`). T-G1d 부터 **자료를 찾은(`found`) 기록**만 넓은 열쇠 `repeatKey`(= `주제 영역|빈칸 종류`, `other` 영역이면 `topicKey` 와 같다)로 비교한다. 주제 문구가 빈 기록(관리자 주소 조사)은 넓은 비교에서 뺀다. 빈손·시간 초과 등은 위의 `topicKey` 비교 그대로다. `needKey`·대기줄 중복 거르기는 `topicKey` 를 쓴다(바꾸지 않는다). 종류는 판정해야 알 수 있으므로, 판정 전에 거르는 것은 「일반 권고」 건과 여섯 종류를 모두 조사한 주제뿐이다. 그 밖에는 판정 뒤에 걸러 찾기를 부르지 않는다. 빈손(`찾아봤지만 없음`)과 시간 초과도 넣는다. 로그인 만료·사용량 한도·과부하·네트워크(받아오기 연결 실패)로 못 돈 것은 넣지 않는다(워커 종료로 끊긴 것도). 그 밖의 `claude` 실패(턴 초과, 출력 모양 틀림 등)는 버린 이유 `claude` 와 함께 `empty` 로 적어 30일 규칙에 넣는다(매일 되풀이해 하루 상한을 쓰지 않게).

**동시에 찾기(T-K4, `ASK_RESEARCH_PARALLEL=1`)** 는 위 대기줄 대신 다음처럼 돈다.

- 줄은 하나다. 판정과 찾기를 차례로 하고, 답 쓰기와는 동시에 돈다. 가족 요청·관리자 주소 넣기(`runOne`)와는 겹치지 않는다.
- 진행 파일 `%USERPROFILE%\.yj-ask\research-finds\{questionId}-{turnId}.json`(저장소·`DATA_DIR` 밖일 때만 켜진다. 아니면 `research_off` `bad_find_path`). 판정 횟수는 같은 폴더의 `_judge.json` 에 센다. 끝난 파일은 30일 뒤 지운다.
- **깨진 진행 파일**(JSON·꼴이 맞지 않음): 켤 때와 쉬는 차례마다 본다. 파일 이름에서 질문·턴 번호를 읽을 수 있으면 서버에 `failed`(`error`)를 보고하고, 서버가 받았거나 질문이 없다고(404·409·422) 하면 파일을 지운다. 못 보냈으면 파일을 두고 다음에 다시 보낸다. 번호를 모르면 로그에 코드(`bad_file`)만 남긴다. 그 건의 확보 목록 줄은 고치지 않는다.
- 상태: `queued` → `judging`/`searching` → `reporting` → `done`. 그 밖에 `covered`(정식 DB 로 충분)·`deferred`·`closed`. 서버에는 찾기 전에 `searching` 을 먼저 보고한다. 끝 보고가 연결 실패·5xx·401·403·408·429 면 파일을 `reporting` 으로 두고 다시 보낸다. 받지 않는 건 하나가 뒤를 막지 않게 다음 건도 보내고, `reporting` 이 된 때(`reportingAt`)부터 30일이 지난 건은 한 번 더 보내 보고 닫는다(질문을 만든 때로 세지 않아, 만료 보고가 짧은 장애 한 번에 닫히지 않는다). 404·409·422 는 `closed`. `enabled:false` 는 찾기를 시작할 때만 `closed` 이고, 그 밖의 보고(미룬 건·끝 상태)에서는 파일을 그대로 둔다.
- **지워지거나 잠긴 질문**(404·409, 신호의 409 포함): 진행 파일의 주제 문구를 비우고, 이 건의 조사 기록에서 주제 문구·검색어·출처·열어 본 글을 지우며(파일은 하루 5건 셈에 남는다), 이 질문만 걸린 확보 목록의 주제 문구를 비운다.
- **열려 있는지 묻기**(`status:"check"`, `05`): 판정 전에 미룬 건은 서버에 적지 않으므로, 판정 모델을 부르기 직전과 켤 때·하루 한 번의 정리에서 질문이 아직 열려 있는지만 묻는다. 404·409 면 위와 같이 버린다. 그 밖의 결과(연결 실패, 옛 서버의 422 포함)는 그대로 진행한다.
- 60초 신호가 가는 중이면 그 응답을 기다린 뒤에 다음 상태를 알린다.
- 확보 목록에는 찾지 않는 갈래(미룸·30일 규칙·찾아 둔 자료)에서도 종류마다 적고, 뒤에 찾을 때 다시 세지 않는다. 한 번에 여러 종류를 찾은 기록은 인용이 있는 출처의 종류로 센다. 미루며 `skipped` 로 적은 종류는 찾기를 시작할 때 횟수는 두고 `lastResult` 만 `null` 로 바꾼다. 동시에 찾기가 `found` 를 적을 때는 근거가 된 자료 주소(`from`)를 함께 적는다.
- 판정 입력의 자료 줄 40개는 묻는 것마다 번갈아 뽑는다.
- **다음 날로 넘긴다**: 하루 5건에 닿았거나 사용량 한도·과부하·로그인 만료면 `deferred` 로 적고(파일을 다시 읽어 확인한 뒤에만 서버에 알린다. **판정 전에 미룬 건은 화면 상태를 알리지 않는다**: 판정이 `covered` 로 끝나면 화면의 약속을 거둘 길이 없기 때문이다), 다음 날 `ASK_RESEARCH_DEFER_HOUR` 시 뒤 빈손일 때 한 건씩 다시 찾는다. 30일이 지나면 `failed`(`expired`). 켤 때 `judging`·`searching` 은 `queued` 로 되돌리고, 세 번 끊기면 `failed`.
- 로그는 `research_step`(`step: "find"`·`code`)와 `research_off` 만. 질문 글·요지·주제 문구·주소는 남기지 않는다.
- 답 쪽에서 사용량 한도·과부하가 나면 도는 찾기를 끊고 그날은 쉰다.
- 찾기 도중 한도·과부하가 나도 **받은 자료가 없을 때**만 미룬다. 받은 자료가 있으면 `found` 로 보고한다.
- 켤 때의 정리(미룬 건 알리기)는 워커의 중단 신호를 따르고, 연결 오류가 나면 멈춘 뒤 다음 쉬는 차례에 이어 한다.
- 찾기 쪽에서 로그인 만료가 나면 줄에 선 건을 시작하지 않는다. 일시정지(§4)가 풀리면 줄을 다시 연다. 시험 호출을 끈 워커(`ASK_AUTH_PAUSE=0`)는 10분 뒤 한 건으로 다시 본다.

### 9-4. 호출 인자

| 호출 | 답 호출과 다른 점 |
|---|---|
| 답·검토·확장(지금) | 바뀌지 않는다(`--tools ""`) |
| 찾기 | `--tools "WebSearch" --allowedTools "WebSearch"`, `--output-format stream-json --verbose`(검색어를 도구 호출 입력에서 읽는다), `--max-turns 6`(검색 횟수 상한), `--model $ASK_RESEARCH_MODEL` |
| 판정·고르기·검토 | `--tools ""`, `--model $ASK_RESEARCH_MODEL`. 판정의 제한 시간은 60초(`ASK_RESEARCH_TIMEOUT_MS` 가 더 짧으면 그 값)이고 조사 한 건의 제한 시간과 따로 잰다 |

그 밖의 플래그(MCP 없음, 설정 없음, 세션 저장 없음, 스키마)는 답 호출과 같다. 네 호출의 환경은 `04` §3-3.

### 9-5. 임시 근거와 요약 파일

**임시 근거**: `%USERPROFILE%\.yj-ask\research\<조사 id>.json`, 조사 한 건에 파일 하나(임시 파일에 쓴 뒤 바꿔 치기). 시작할 때 만들고 끝날 때 바꾼다. 저장소 안이나 `DATA_DIR` 안이면 거부한다. 봉인된 근거 DB 에는 쓰지 않는다.

| 필드 | 내용 |
|---|---|
| `id`, `createdAt` | 조사 id(시각 + 난수), 시작 시각 |
| `domain`, `gap`, `topic` | 주제 영역, 빈칸 종류, 검사를 통과한 주제 문구(걸리면 빈 값) |
| `queries` | 넘긴 재료와 모델이 검색 도구에 넘긴 검색어 |
| `sources[]` | `url`(마지막 주소), `title`, `org`, `fetchedAt`, `bodySha256`, `quotes[]`, `summary`(검토 통과분만, 아니면 null), `summaryReview`, `dropped`, `useClass`(「가」「나」「다」, T-K3 이전 기록에는 없다). 「다」 출처는 `quotes: []`·`summary: null`, 「나」는 `summary: null` 이다 |
| `result` | `running` `found` `empty`(찾아봤지만 없음) `timeout` `error` |
| `dropped` | 이유 코드: `not_allowed` `fetch_failed` `too_short` `off_topic` `quote_mismatch` `summary_check` `summary_review` `timeout` `claude` |
| `ms` | 걸음별 걸린 시간 |
| `firstQuoteMs` | 시작부터 첫 인용이 대조를 통과하기까지(없으면 null) |
| `hidden` | 선택. 사람이 `true` 로 적으면 묶음에서 뺀다 |

`running` 으로 남은 기록(중간에 꺼짐)은 하루 상한에는 세고 30일 규칙에는 넣지 않는다. 읽을 수 없는(깨진) 기록 파일은 묶음에서 뺀다.

받아온 본문 전체는 남기지 않는다(해시만). 「다」 글은 인용도 남기지 않는다. 정식 DB 로 올릴 때는 그 주소를 다시 받는다. 파일을 지우면 그 주제를 다시 조사할 수 있고, 묶음에서만 빼려면 `hidden` 을 쓴다.

**확보 목록**: `%USERPROFILE%\.yj-ask\research-needs\`. 열쇠 하나에 파일이 둘까지 있고 쓰는 쪽이 다르다. 열쇠는 30일 규칙의 열쇠(주제 영역 + 주제 문구 + 빈칸 종류)를 SHA-256 으로 바꾼 글자의 앞 16자다. 저장소 안이나 `DATA_DIR` 안이면 쓰지 않는다(`research_off` 로그 `bad_needs_path`). `ASK_RESEARCH=0` 이면 쓰지 않는다.

| 파일 | 쓰는 쪽 | 내용 |
|---|---|---|
| `<열쇠>.json` (워커 파일) | 워커만(임시 파일에 쓴 뒤 바꿔 치기) | 아래 필드 표 |
| `<열쇠>.done.json` (처리 파일) | 관리자 작업창만. 워커는 읽기만 한다 | `status`(`"attached"` 붙임 · `"none"` 못 찾음 · `"unreached"` 붙였지만 답 묶음에 뽑히지 않음), `at`(UTC ISO 시각, 끝이 `Z`), `bundle`(선택). 확보 목록의 상태 계산(열림·다시 걸림)은 파일이 있는지와 `at` 만 본다. **T-G2 부터** 화면 상태를 고를 때(`§10-4`)만 `status` 값을 읽는다. `at` 이 끝이 `Z` 인 UTC ISO 가 아니거나 시각으로 읽히지 않으면 깨진 것으로 보고 없는 것으로 친다 |

| 워커 파일 필드 | 내용 |
|---|---|
| `key` | 위의 열쇠 16자 |
| `createdAt`, `lastSeenAt` | 처음 적은 시각, 마지막으로 빈칸이 걸린 시각(`count` 가 오를 때만 바뀐다) |
| `domain`, `gap`, `topic` | 임시 근거 기록의 같은 이름 필드와 같은 값 |
| `count` | 이 열쇠로 빈칸이 걸린 횟수(1부터) |
| `questions` | (T-G2) 이 열쇠의 빈칸이 걸린 질문 번호 목록(정수, 중복 없음, 최근 50개). 열쇠를 적을 때마다 그 질문 번호를 더한다. 글은 없다. T-G1c 때 만든 파일에는 없고, 그 열쇠가 다시 걸릴 때부터 적는다(없는 파일은 어느 질문에도 묶이지 않아 화면에 나오지 않는다) |
| `from` | (T-K4, 선택) 동시에 찾기가 `found` 를 적을 때 근거가 된 자료 주소 목록(허용 기관의 공개 주소). 찾기를 새로 시작하거나 다른 결과를 적으면 지운다 |
| `lastResult` | 가장 최근 찾기 결과(`found` `empty` `timeout` `error`). 찾기를 시작했고 아직 끝나지 않았으면 `null`. 찾기를 건너뛰었으면 앞선 찾기 결과가 있을 때는 그 값을 그대로 두고 없을 때는 `skipped`. 찾기가 끝나면 이 필드만 다시 쓴다. 시각(`createdAt`·`lastSeenAt`)은 UTC ISO(끝이 `Z`) |

- 쓰는 때·찾기 여부는 `11` §3-10 「확보 목록」의 표. 같은 열쇠가 다시 걸리면 `count` 를 1 올리고 `lastSeenAt`·`lastResult` 를 바꾼다. 읽을 수 없는(깨진) 워커 파일은 건드리지 않고 건너뛴다. 워커는 처리 파일을 만들지도 고치지도 지우지도 않는다.
- 상태는 두 파일에서 계산한다: 처리 파일이 없으면 「열림」, 처리 파일의 `at` 이 `lastSeenAt` 이후면 처리 파일의 `status`, `lastSeenAt` 이 `at` 보다 뒤면 「다시 걸림」. 처리 파일이 깨졌으면 없는 것으로 본다.
- 한계 줄·질문·답·대화의 글, 알림장 발췌, 검색어는 넣지 않는다. 주소는 `from` 에만 있다. 질문 번호는 `questions` 목록에만 있다(T-G2). 워커 파일을 다시 쓸 때는 **정해진 필드만** 쓴다(`key`·`createdAt`·`lastSeenAt`·`domain`·`gap`·`topic`·`count`·`lastResult`·`questions`·`from`) — 알 수 없는 필드를 그대로 옮기지 않는다(옮기면 처리 쪽이 더한 칸이 섞인다). 요약을 셀 때 처리 파일 경로는 워커 파일 **내용**의 `key` 로 만든다(파일 이름에서 뽑지 않고 16자리 16진 글자인지 검사한다). `lastSeenAt` 이 시각으로 읽히지 않는 워커 파일은 「열림」으로 센다. 워커 파일은 썼는데 요약 다시 세기가 실패해도 찾기 결과는 `lastResult` 에 들어간다.
- 로그: `research_step` 에 `step: "need"`·`code: "new" | "again" | "reopened"` 만 남긴다.
- **T-K5**: 임시 근거의 출처에 선택 칸 `ageText`·`ageMin`·`ageMax`(개월, `ageMax` null 은 열림)·`context`(인용의 제목·앞뒤 글, 「가」「나」만)가 더해진다. 보류한 주소는 `%USERPROFILE%\.yj-ask\research-held.json`(주소 → 코드·시각)에 적고, 다음 질문의 「새로 찾은 자료」 구역에서 뺀다. `earlier_consult` 는 관리자가 정할 때까지 「(보류 · 상의할 때에만)」 꼬리표로 1건까지 싣는다. 관리자 확인 사본(미러)에 오른 주소는 보류를 이긴다.

**요약 파일**: `%USERPROFILE%\.yj-ask\research-digest.json`. 워커 시작 때, 확보 목록에 적을 때마다, 조사 한 건이 끝날 때 다시 센다. 참고용이고 정본은 폴더의 파일이다(관리자 작업창이 처리 파일을 적은 직후에는 낡아 있을 수 있다). 본문·주제 문구·검색어·주소는 없다.

```json
{
  "updatedAt": "2020-03-31T00:00:00.000Z",
  "from": "2020-03-01",
  "to": "2020-03-31",
  "runs": 12,
  "sourcesPassed": 4,
  "dropped": { "too_short": 3, "quote_mismatch": 1 },
  "stepMs": { "search": { "median": 31000, "max": 52000 } },
  "usableWithin60s": 2,
  "needsOpen": 3,
  "needsReopened": 1,
  "needsTotal": 5
}
```

- `needsOpen`: 처리 파일이 없는 열쇠 수, `needsReopened`: 처리 파일의 `at` 보다 뒤에 다시 걸린 열쇠 수, `needsTotal`: 읽을 수 있는 워커 파일 수(글은 넣지 않는다).
- `sourcesPassed`: 쓸 인용이 있고 요약 검토까지 통과한 출처 수. 요약을 저장하지 않는 「나」는 인용이 있으면 센다. `usableWithin60s`: 시작 60초 안에 인용이 하나라도 대조를 통과한 조사 수(분모는 `runs` 전체, 빈손 포함).
- 판정 걸음은 `research_step` 에 `step: "judge"`·`ms`·`code` 만 남긴다(`researchId` 없음). `code`: `gap` `no_gap` `judge_invalid`(목록 밖 값·형식 오류) `judge_failed`(호출 실패·시간 초과).
- 로그에는 `research_start`·`research_step`(`researchId`·`step`·`ms`·`code`)·`research_done`·`research_off` 만 남기고 검색어·인용·주소·주제 문구는 쓰지 않는다.

### 9-6. 조용히 돌리고 켜기 (관리자)

1. §9-2 의 파일을 만들고 `worker.env` 에 `ASK_RESEARCH=1` 을 넣은 뒤 워커를 다시 시작한다(`ASK_RESEARCH_USE` 는 0).
2. 조사가 10건 쌓이면 통과분과 검색어를 **전부** 본다. 2주가 지나도 10건이 안 되면 더 돌린다. 0건이면 조건이 한 번도 걸리지 않은 것이므로 조건을 다시 본다.
3. 통과분에 요약이 인용과 다른 것이 1건이라도 있으면 켜지 않는다. 고르기·검토 지시와 대조 규칙을 고치고 새로 10건을 본다. 두 번 잇달아 그러면 자동 반영을 접는다.
4. 통과분이 0~1건이면 켜지 않는다. 버린 이유가 가장 많은 곳을 고친다.
5. 틀린 요약이 0건이고 통과분이 2건 이상이면 `ASK_RESEARCH_USE=1` 로 켠다.
6. 켠 뒤에는 주 1회 임시 근거를 정식 근거 DB 로 올리거나 지운다(저장소 밖 운영 절차).

10건·2주·60초는 가정값이고 관리자가 바꿀 수 있다. 2026-12-08 관리자 결정으로 「10건 뒤 켤지 정한다」는 판단선(2~5)은 쓰지 않고 두 값을 켠 채 돌린다. 틀린 요약·인용을 보면 아래처럼 `hidden` 이나 끄기로 대응한다.

### 9-7. 평가

`ask-worker:eval` 과 `--dry-run` 에 `--research <폴더>`(저장소 밖의 **합성** 임시 근거 폴더)를 주면 그 파일로 구역을 만든다. 없으면 평가는 임시 근거를 읽지 않는다(`worker.env` 값과 무관). 시험은 실제 웹에 나가지 않는다: 받아오기 함수는 HTTP 호출(`fetch`)을 주입받고 시험은 로컬 목업을 넣는다. 켜기 전에 같은 골든 세트를 구역 없이·있이 한 번씩 돌려 점수와 금지어 위반을 견준다.

### 9-8. 문제 해결

| 증상 | 확인 |
|---|---|
| `research_off` | 허용 목록 파일이 없거나 비었음(§9-2), 또는 임시 근거 폴더가 저장소·`DATA_DIR` 안 |
| 며칠째 `research_start` 가 없음 | 조건에 걸린 답이 없었거나(`11` §3-10), 판정이 `no_gap`·`judge_*` 로 끝났거나(로그 `step: "judge"`), 하루 상한·30일 규칙, 또는 그날 `usage_limit` |
| 기록의 `topic` 이 늘 빈 값 | 실명 목록 파일을 읽지 못함(`04` §3-3) 또는 주제 문구가 검사에 걸림 |
| `too_short`·`fetch_failed` 가 대부분 | 그 사이트가 자동 접근을 막거나 본문을 스크립트로 그림. 목록에서 빼는 것을 검토 |
| `quote_mismatch` 가 많음 | 본문 글 뽑기나 고르기 지시를 점검 |
| 답이 「확인 전 자료」를 잘못 쓰는 것 같음 | `ASK_RESEARCH_USE=0` 으로 끄고 워커 재시작. 해당 기록은 `hidden` 또는 삭제 |

- **동시에 찾기의 이어 확인(T-K4)**: 근거 묶음을 만든 뒤 `context.py --knowledge 영역,…` 이 지식 보기 줄을 읽기 전용으로 낸다(질문은 받지 않는다). 보기가 없으면 빈 목록이다. 로그·문제 해결은 위 §9-3 을 본다.

### 9-9. 답에 출처 붙이기와 배포 순서 (T-K6)

흐름: `context.py`(`source_cards`: ref 마다 근거 DB 를 읽기 전용으로 조회) → `pack.ts` 의 `sources` → 찾은 자료 구역의 출처를 합침 → 검사·검토가 끝난 답에 `attachSources` → 업로드 → 서버 검증 → 화면(`11` §3-13). 근거 DB 를 열지 못하면 출처 없이 답은 그대로 만든다. ref 하나의 출처를 붙이지 못하면(조회 오류, 출처 줄 없음, 기관 이름 빔) 그 ref 만 「바깥 기관」 `link` 항목이 된다(`11` §3-13).

배포: **앱(서버+화면)을 먼저** 올려 옛 답이 그대로 보이는지 확인한 뒤 집 PC 워커를 바꾼다(§3-1). 옛 서버는 새 칸이 든 답을 거절한다.
되돌리기: **워커만** 출처를 붙이기 전 판(`8653ad8`)으로 돌리면 새 답에 출처가 붙지 않고, 저장된 답의 출처는 그대로 보인다. 앱까지 되돌릴 때는 「되돌리는 순서(공통)」을 따르며, 서버의 답 스키마(`shared/ask-schema.ts`)는 남긴다.

## 10. 앱 안 자료 찾기 — 워커 쪽 (T-G2, ADR-0015)

앱·서버·화면은 `11` §3-11·`05` 「앱 안 자료 찾기」·`04` §3-4. 이 절은 워커가 하는 일이다. **`ASK_RESEARCH=1` 일 때만** 있다(`ASK_RESEARCH=0` 이면 요청을 집지도, 확보할 자료를 올리지도, 미러를 받지도 않는다). 새 `worker.env` 값은 없다. 서버의 `app_setting.research_ui` 가 꺼져 있으면 요청이 오지 않고 미러가 비어 있다.

### 10-1. 한눈에

| 하는 일 | 언제 | 어디에 닿나 |
|---|---|---|
| 요청 집기·찾기·올리기(`§10-2`) | claim 이 빈손일 때, 대기줄 건보다 먼저 한 건 | `/worker/research/claim`·`progress`·`finish` |
| 미러 받기(`§10-3`) | 질문·턴을 집은 직후, 근거 묶음을 만들기 전 | `GET /worker/research/approved` → 집 PC 파일 |
| 확보할 자료 올리기(`§10-4`) | 대기줄 한 차례가 끝날 때, 쉬는 차례에 60초에 한 번, 워커 시작 때 | `POST /worker/research/needs` |

### 10-2. 요청 집기·찾기

1. `POST /worker/research/claim` 으로 한 건을 집는다. 집은 동안 60초마다 `progress` 를 보내 리스를 늘린다(조사 중 `ping` 과 같은 박자).
2. **가족 요청**(`source='family'`): 서버가 집을 때 질문의 삭제·위급 잠금을 다시 보고 걸리면 `none`·`gone` 으로 끝내므로(`05`) 워커는 그런 요청을 받지 않는다. ⓐ 질문 본문으로 질문 확장을 **다시** 돌린다(답을 쓸 때의 질문 확장과 같은 호출·같은 25초 제한). 실패하면 `code='error'` 로 끝낸다. ⓑ 확장의 `domains`·`topic` 에서 `§9` 와 같은 규칙으로 주제 영역과 검사를 통과한 주제 문구를 만든다(`other` 인데 주제 문구도 없으면 `code='empty'` 로 끝낸다). ⓒ **도구 없는 호출**로 빈칸 종류를 고른다: 입력은 판정 호출과 같은 재료(주제 영역·검사를 통과한 주제 문구·claim 이 준 **카드의 한계 줄**·근거 DB 행은 「(없음)」)이고 출력 틀도 같다. `gap` 값은 쓰지 않고 `kind` 만 쓴다. 한계 줄은 이 호출에만 들어가고 검색어·임시 근거·로그·서버에 남기지 않는다(B2). 호출이 실패하면 빈칸 종류를 첫 번째 값(`GAP_KIND`)으로 둔다. ⓓ 그 (영역, 종류)로 30일 안에 **자료를 찾아 저장한 적**이 있으면(`found` 기록만, 주제 문구가 달라도 센다 — `other` 영역은 주제 문구까지 같아야 하고, 주제 문구가 빈 관리자 주소 조사 기록은 세지 않는다. 빈손·시간 초과는 세지 않는다. 배경 대기줄 `§9` 는 여섯 종류 모두 센다) 확보 목록에 이 질문 번호를 더하고 올린 뒤 `code='recent'` 로 끝낸다(찾지 않는다). 찾기 직전에 `progress` 를 한 번 불러 `409`(질문이 지워짐·잠김·시도 번호 어긋남)면 받아오지도 `finish` 도 하지 않고 `step:"request"`·`code:"aborted"` 로그만 남긴다. `progress`·`finish` 본문에는 claim 이 준 `attempts` 를 되돌려 보낸다. ⓔ 확보 목록에 적고(`questions` 에 이 질문 번호를 더한다) 조사 한 건(`§9` 의 다섯 걸음 중 판정을 뺀 찾기→받아오기→고르기→대조→검토)을 돈다. 검색어 재료는 `04` §3-3 과 같다 — 가족 질문 원문·한계 줄은 들어가지 않는다(B2).
3. **관리자 주소 넣기**(`source='admin'`): 주소가 허용 목록 밖이면 받아오지 않고 `code='not_allowed'` 로 끝낸다. 안이면 찾기를 건너뛰고 그 주소 하나로 받아오기→고르기→대조→검토. 주제 영역은 관리자가 고른 값, 주제 문구는 비어 있고, 빈칸 종류는 첫 번째 값(`GAP_KIND`)이다.
4. **한도**: 요청 조사는 서버의 하루 상한(`05`)이 막으므로 워커의 조사 하루 상한(`ASK_RESEARCH_DAILY_MAX`)·판정 하루 상한을 적용하지 않는다(기록 파일은 평소처럼 쌓여 그날 배경 조사 몫에는 센다). 그날 사용량 한도·과부하로 멈춘 날에는 요청도 `code='paused'` 로 끝낸다. 로그인 만료(`auth`)면 `finish` 하지 않고 일시정지로 들어가며(`§4`) 리스가 끝나면 다음 claim 때 `attempts+1` 로 다시 집히고(그 사이 상태는 `working` 그대로), 시도가 3번이면 `none`·`code='error'` 로 끝난다.
5. **끝내기**: `POST /worker/research/:id/finish` — `code`(`found`·`recent`·`empty`·`timeout`·`error`·`paused`·`not_allowed`), 정해진 주제 영역·빈칸 종류, 통과한 출처(최대 2개: 주소·제목·기관·인용 0~3개·검토를 통과한 요약 또는 null·`useClass`·받아온 시각. 인용이 0개인 것은 「다」뿐이다). 링크만 찾았어도 `code='found'` 이고, 확보 목록에는 `empty` 로 적는다. 주제 문구·검색어·한계 줄은 보내지 않는다. 업로드가 네트워크 오류로 실패하면 3번까지 다시 보낸다. 임시 근거 파일은 평소처럼 남는다.
6. 로그는 `research_step` 에 `step: "request"`·`code` 만 남긴다(글·주제 문구·번호·주소 없음).

### 10-3. 미러 파일(관리자가 확인한 자료)

- 워커가 질문·턴(짧은 답·카드)을 집은 **직후**, 근거 묶음을 만들기 전에 `GET /worker/research/approved` 를 부른다(5초 제한). 성공하면 `%USERPROFILE%\.yj-ask\research-approved.json` 을 임시 파일에 쓴 뒤 바꿔 치기로 다시 쓴다. 그래서 관리자가 「근거로 넣기」를 누른 뒤 **워커가 집는 첫 질문의 묶음**에 들어간다(B7). 실패하면 기존 파일을 그대로 쓴다.
- 파일: `{updatedAt, items:[{id, url, title, org, domain, gapKind, quotes}]}`(요약·질문 번호 없음). 서버가 `enabled:false` 를 주면 빈 목록으로 덮어쓴다(읽기 끄기). 저장소·`DATA_DIR` 안이면 쓰지 않는다(`research_off` 로그 `bad_mirror_path`). 깨진 파일은 빈 것으로 읽는다. 「다」 호스트의 항목은 읽을 때도 빼고, 워커 시작 때 파일에서도 지운다(T-K3). 관리자가 「버리기」를 누르거나 정식 DB 로 옮긴 날을 적으면 다음 받기에서 빠진다.
- 응답은 zod 로 엄격하게 다시 검사하고(모양이 틀리면 파일을 바꾸지 않는다), 근거 묶음에 넣을 때 `cleanWeb`·`researchRef` 를 다시 거친다(서버의 정리와 같은 함수).
- 근거 묶음은 이 파일을 읽어 `11` §3-11 의 구역을 만든다. 같은 구역에 임시 근거(`ASK_RESEARCH_USE=1` 일 때만)가 섞일 때의 순서도 거기에 있다.
- 평가·`--dry-run` 은 미러를 읽지 않는다.

### 10-4. 확보할 자료 올리기

- **적기**: 확보 목록에 빈칸을 적는 모든 자리(`§9-5`)가 질문 번호를 받아 워커 파일의 `questions` 에 더한다. 질문 번호는 대기줄 건에 실려 오고(첫 답·후속 짧은 답·요청), 번호를 모르는 건(옛 코드 경로·시험)은 `questions` 를 건드리지 않는다.
- **상태 계산**: `11` §3-11 의 ①~⑤ 표. 열쇠 하나마다 계산하고, 같은 (질문, 주제 영역, 빈칸 종류)에 묶인 열쇠들을 「확보했어요 > 찾는 중 > 찾지 못했어요」로 합친다. 입력은 워커 파일(`lastResult`·`lastSeenAt`·`questions`)·처리 파일(`status`·`at`)·`ASK_RESEARCH_USE`. `questions` 가 없는 워커 파일은 계산에서 빠진다.
- **올리기**: 계산한 (질문 번호, 주제 영역, 빈칸 종류, 상태) 중 마지막으로 올린 것(워커 메모리)과 다른 것만 `POST /worker/research/needs` 로 50개씩 보낸다. 워커를 시작하면 메모리가 비어 모두 한 번 올린다(서버가 같은 값이면 `changed_at` 을 바꾸지 않는다). 실패하면 메모리에 반영하지 않아 다음 차례에 다시 보낸다. 시점: ① 확보 목록에 적은 직후(첫 올리기), ② 조사 한 건이 끝난 직후, ③ 대기줄 차례가 아닌 쉬는 차례에는 60초에 한 번(관리자 작업창이 처리 파일을 적은 것을 알아채는 길 — 「다음 워커 차례에 상태로 올라간다」).
- 올리지 않는 것: 주제 문구, 확보 목록 열쇠, 한계 줄, 검색어, 주소. 서버가 모르는·지워진 질문의 번호는 서버가 건너뛴다.
- 로그: `research_step` 에 `step: "needs_sync"`·`code`(`ok`·`failed`)·건수만.

### 10-6. 찾은 자료로 답 고치기 (T-K5, `ASK_RESEARCH_REVISE=1`)

- **순서**: claim 이 빈손이면 고쳐 쓰기 1건 → 없으면 조사 차례. 고쳐 쓴 뒤에는 쉬지 않고 바로 claim 한다. 시간 상한 180초. 사용량 한도·로그인 만료·종료면 `release`.
- **상태 전이**(서버 `ask_revise`):

| 지금 | 일 | 다음 |
|---|---|---|
| 없음 | `found` + `revise:"yes"` / `"no"` | waiting / kept(`not_usable`) |
| waiting, 리스 지난 working | claim(첫 답이 있고 활성 턴 없음) | working(`attempts+1`, 리스 5분) |
| working | 60초마다 `progress` | working |
| working | `revised` 통과 | done |
| working | 지금 판이 바뀜·활성 턴 처리 중 | waiting(`stale`, 시도 돌려줌) |
| working | `kept` | kept |
| working | `failed` | waiting, 세 번째면 failed |
| working | `release`(한도·로그인 만료·종료·정식 DB 읽기 실패) | waiting(시도 돌려줌) |
| waiting, 리스 지난 working | 삭제·위급 잠금·부모 위기(지금 답의 표시는 `unclear` 포함)·지금 답 10단계 | kept(`closed`) |
| working | 관리자가 버린 주소를 출처로 올림 | kept(`discarded`) |
| waiting, 리스 지난 working | `attempts >= 3` | failed(`attempts`) |

- **나이 규칙**: 고르기가 「누구를 위한 글인지」 말하는 구절을 원문 그대로 `age` 에 낸다. 코드가 제목이나 한 문단에 그대로 있는지 보고, **그 구절이 나온 모든 자리**(대소문자 무시)의 같은 문장(세미콜론·줄로 나뉘면 그 절. 쉼표로는 나누지 않는다)을 본다. 구절 밖의 그 문장에 범위를 바꾸는 말(`less than`·`under`·`below`·`up to`·`until`·`before`·`at least`·`over`·`from`·`birth`·`not`·`미만`·`이하`·`이상`·`초과`·`전`·`까지`·`부터`·`보다`·`아닌` 따위)이나 숫자·다른 나이 식이 하나라도 있으면, 또는 앞뒤 절·문단에 걸친 조건(`2 years; or younger`)이 보이면 모름이다(막는 쪽으로 틀린다). 구절과 맞닿은 낱말은 허용 목록(앞 `for`·`children`·`대상` 따위, 뒤 `old`·`children`·`어린이` 따위)에 있어야 한다. `for 2 years` 처럼 기간일 수 있는 꼴도 모름이다. 구절과 그 문장 전체는 검토 입력에 싣는다(`ageText`·`ageSentence`, 900자를 넘으면 모름, 「다」 글은 파일에 쓰지 않고 개월 범위만 남긴다). 인용의 위 제목·앞 문단·인용이 든 문단(인용 앞에서 가장 가까운 나이 소제목 줄도. PDF 는 나이 문단)에 나이 식이 있으면 겹치는 범위로 좁히고, 겹치지 않거나 읽지 못하면 모름이다(한 글에 나이별 절이 여럿일 때). 그다음 개월 범위로 읽는다(`ages 2 to 5 years`·`만 2~5세` → 24~71, `3-year-olds`·`만 3세` → 36~47, `18 months` → 18, `24~36개월` → 24~36, `under 5s`·`만 5세 미만` → 0~59, `만 3세 이상` → 36~). `toddlers`·`유아`·단위 없는 숫자·범위 둘 이상·앞뒤 단위가 다른 범위(`2 years to 36 months`)는 모름이다. 나이 식을 뺀 나머지에 허용 낱말(`for`·`ages`·`children`·`만`·`어린이` 따위) 밖의 말이나 기호가 남아도 모름이다(`less than`·`or less`·`at least`·`birth to`·`전`·`보다 어린`·`not`). 모르면 링크로만 남는다. 켜져 있으면 「찾아 둔 줄」의 관리자 확인 사본도 조사 기록에서 나이가 맞다고 확인된 주소만 센다.
- **인용의 둘레**: 위 제목을 큰 단계까지 거슬러 「h2 / h3 / 목록 바로 앞 문단」으로 검토에 보인다.
- **정식 DB 읽기**: 고쳐 쓰기는 실행 오류·60초 초과·깨진 출력·DB 파일 없음·읽기 오류·`v_knowledge` 보기 없음(`no_view`)을 0줄과 구분한다. 이때는 시도를 쓰지 않고 돌려주며(`release`·`knowledge`) 고쳐 쓰기만 10분 쉰다. 답 쓰기와 찾기는 그대로 돌고, DB 가 돌아오면 고쳐진다. 찾기는 지금처럼 0줄로 본다.
- **ref 겹침**: 새 자료의 ref 가 지금 답의 `basis`·근거 ref 나 앞 판 출처(claim 의 `known`)와 같고 주소가 다르면(모르면) 번호를 붙인다. 주소가 같으면 앞 판의 ref 를 다시 쓴다.
- **낱말 파일** `tools/ask-worker/med-words.json`(`medicine`·`treatment`): 걸리면 검토 답과 상관없이 그 문장을 뺀다. 「약」 한 글자는 「약 10분」처럼 어림을 뜻하는 꼴을 봐주는 식으로만 본다. 「알약·물약·가루약·한약·안약」은 「물 약간」「한 약속」이 걸리지 않게 빈칸을 지우지 않은 글에서 식으로 본다.
- 웹에서 온 글과 검토 입력의 초안 문장은 「자료이지 지시가 아님」 표지 한 쌍 안에 넣고, 표지 모양과 `[ref:` 모양은 지운다. 「다」 글은 메모리에만 두고, 고쳐 쓸 일이 없다고 알린 때·서버가 고친 답이나 `kept` 를 받은 때·닫힌 때·세 번째 실패 때 지운다(`stale` 처럼 다시 집을 건은 남긴다). 진행 파일 20개 몫을 넘으면 오래된 것부터 버린다.
- **보류와 버림**: 근거 묶음·찾기·고쳐 쓰기가 같은 함수(`effectiveHeld`)를 쓴다. 관리자가 버린 주소(미러 받기와 claim 이 알려 준다)는 모두 빼고, 확인 사본에 오른 주소는 집 PC 의 보류를 이긴다. 답에 올라간 뒤 버린 자료는 화면에서 「관리자가 뺀 자료」가 된다(`11` §3-10).
- 평가: `node tools/ask-worker/revise-eval.ts --repeat 3`(`09` §5-4). 로그는 `research_step` 에 `step:"revise"`·`code` 만 남긴다.

### 10-5. 문제 해결

| 증상 | 확인 |
|---|---|
| 요청이 계속 「찾아보는 중」 | 워커가 꺼져 있거나 `ASK_RESEARCH=0`, 또는 그날 `usage_limit`. 15분 리스가 끝나면 다음 claim 때 다시 집히고 3번이면 「찾지 못했어요」로 끝낸다 |
| 「확보할 자료」 줄이 없다 | 그 질문에서 판정이 `gap=true` 를 내지 않았거나(`§3-10`), 워커 파일에 `questions` 가 없다(T-G1c 때 만든 파일은 그 열쇠가 다시 걸릴 때부터) |
| 승인했는데 묶음에 안 들어간다 | 주제 영역이 `other` 이거나 영역이 다르다, 서버가 꺼짐, 미러 파일 경로가 저장소·`DATA_DIR` 안(`bad_mirror_path`), 워커가 그 질문을 집은 뒤에 승인했다 |
| `needs_sync` 가 `failed` | 워커 토큰·네트워크. 다음 차례에 다시 올린다 |
