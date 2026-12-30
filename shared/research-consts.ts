// 앱 안 자료 찾기(T-G2, ADR-0015)의 상수·열거값·화면 문구. zod 를 import 하지 않아 화면 번들이 가볍게 가져온다.

/** 질문 확장의 주제 영역(tools/ask-worker/expand.ts 가 이 값을 다시 내보낸다). */
export const TOPIC_DOMAINS = [
  "feeding",
  "sleep",
  "tantrum",
  "fear",
  "fluency",
  "media",
  "skill_loss",
  "aggression",
  "toileting",
  "separation",
  "language",
  "gross_motor",
  "fine_motor",
  "cognition",
  "letters_numbers",
  "peer",
  "emotion",
  "temperament",
  "autonomy",
  "attachment",
  "discipline",
  "family",
  "sibling",
  "habit",
  "lying",
  "other",
] as const;
export type TopicDomain = (typeof TOPIC_DOMAINS)[number];

export const DOMAIN_LABELS: Record<TopicDomain, string> = {
  feeding: "식사",
  sleep: "수면",
  tantrum: "떼쓰기",
  fear: "무서움·불안",
  fluency: "말 더듬",
  media: "영상·화면",
  skill_loss: "하던 것을 못 함(퇴행)",
  aggression: "공격 행동",
  toileting: "배변",
  separation: "헤어짐·분리",
  language: "말 발달",
  gross_motor: "몸 쓰기",
  fine_motor: "손 쓰기와 그리기",
  cognition: "생각과 놀이",
  letters_numbers: "숫자와 글자",
  peer: "또래 관계",
  emotion: "감정 이해",
  temperament: "기질",
  autonomy: "자율성",
  attachment: "애착",
  discipline: "훈육",
  family: "가족",
  sibling: "형제",
  habit: "습관",
  lying: "거짓말",
  other: "기타",
};

/** 빈칸 종류(고정 문구 6개). tools/ask-worker/research-store.ts 가 이 값을 다시 내보낸다. */
export const GAP_KINDS = [
  "어떤 대처가 효과가 있는가",
  "이 나이에 흔한가",
  "언제 전문가에게 가야 하나",
  "얼마나 잦으면 문제인가",
  "오래 이어지면 어떤 영향이 있나",
  "또래 발달은 어떤가",
] as const;
export type GapKind = (typeof GAP_KINDS)[number];

export const NEED_STATUSES = ["searching", "secured", "notfound"] as const;
export type NeedStatus = (typeof NEED_STATUSES)[number];
export const NEED_LABELS: Record<NeedStatus, string> = {
  searching: "찾는 중",
  secured: "확보했어요",
  notfound: "찾지 못했어요",
};

export const RESEARCH_STATUSES = ["waiting", "working", "done", "none"] as const;
export type ResearchStatus = (typeof RESEARCH_STATUSES)[number];
/** gone = 질문이 지워졌거나 위급 잠금이라 서버가 찾지 않고 닫음(찾아봤지만 없음인 empty 와 다르다). 워커 finish 입력으로는 받지 않는다. */
export const RESEARCH_CODES = [
  "found",
  "recent",
  "empty",
  "timeout",
  "error",
  "paused",
  "not_allowed",
  "gone",
] as const;
export type ResearchCode = (typeof RESEARCH_CODES)[number];
/** 끝난 요청 가운데 status='done' 이 되는 코드. */
export const RESEARCH_DONE_CODES: readonly ResearchCode[] = ["found", "recent"];

export const EVIDENCE_STATES = ["unconfirmed", "confirmed", "discarded"] as const;
export type EvidenceState = (typeof EVIDENCE_STATES)[number];

/** 요청 상한(24시간). 기본값은 관리자 기본값 표(docs/09 §5-4)의 값이고 바꾸려면 코드 변경이다. */
export const RESEARCH_DEVICE_LIMIT_24H = 3;
export const RESEARCH_TOTAL_LIMIT_24H = 5;
export const RESEARCH_ADMIN_LIMIT_24H = 10;
export const RESEARCH_LEASE_MS = 15 * 60_000;
export const RESEARCH_MAX_ATTEMPTS = 3;
export const RESEARCH_FOUND_LIST_LIMIT = 50;
export const RESEARCH_APPROVED_LIMIT = 100;
export const RESEARCH_APPROVED_MAX_BYTES = 200 * 1024;
/** 워커에 알려 주는 「버린 주소」의 상한(새 결정부터). */
export const RESEARCH_DISCARDED_LIMIT = 200;
export const RESEARCH_NEEDS_MAX = 50;
export const RESEARCH_SOURCES_MAX = 2;
export const RESEARCH_QUOTES_MAX = 3;
export const RESEARCH_QUOTES_JSON_MAX = 2000;
export const RESEARCH_URL_MAX = 300;

/** app_setting 키(행이 없으면 꺼짐·기본). */
export const SETTING_RESEARCH_UI = "research_ui";
export const SETTING_ADMIN_TAGS = "admin_device_tags";
export const SETTING_SHOW_UNCONFIRMED = "research_show_unconfirmed";
export const ADMIN_TAGS_RE = /^[0-9a-f]{12}(,[0-9a-f]{12}){0,4}$/;
export const DEVICE_TAG_RE = /^[0-9a-f]{12}$/;

/** 「새 자료로 다시 답 받기」 — 다시 답변 이유 값(기존 REASK_CHOICES 와 따로 둔다: 이유 선택 시트에는 나오지 않는다). */
export const REASK_NEW_MATERIAL = "새 자료로 다시 답 받기";

/** 화면에 보이는 정해진 문구(docs/11 §3-11). 이 밖의 글은 서버가 준 제목·기관 이름뿐이다. */
export const RESEARCH_COPY = {
  find: "자료 찾아보기",
  reask: "새 자료로 다시 답 받기",
  confirm: "근거로 넣기",
  discard: "버리기",
  fetch: "찾아오기",
  waiting: "찾아보는 중이에요. 집 PC 가 켜져 있을 때 찾아요",
  found: "찾았어요",
  recent: "최근에 찾아 둔 자료가 있어요",
  none: "이번엔 찾지 못했어요",
  paused: "오늘은 더 찾을 수 없어요",
  limit: "오늘은 더 찾아볼 수 없어요",
  unconfirmed: "관리자가 확인하지 않은 자료",
  // 지금 상태를 다시 보지 않는 자리(짧은 답·공유 글)의 말. 나중에 확인해도 틀리지 않게 때를 밝힌다.
  unconfirmedThen: "답할 때 관리자가 확인하지 않은 자료",
  confirmedThen: "답할 때 관리자가 읽고 확인한 자료",
  confirmed: "관리자가 읽고 확인한 자료",
  removed: "관리자가 뺀 자료",
} as const;
