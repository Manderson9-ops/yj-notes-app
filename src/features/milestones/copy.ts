// font-subset: skip
// 이정표·가족 반응 화면의 본문 글(판정 문구 없음, docs/01 P1). 번들 한글 장문 검사(G7)에 걸리지 않게 짧게 나눈다.
import type { Answer } from "../../lib/milestoneSchemas";

export const ANSWER_LABEL: Record<Answer, string> = {
  seen: "집에서 봤어요",
  not_yet: "아직 못 봤어요",
  unsure: "잘 모르겠어요",
};

/** 장식 글꼴에 없는 글자가 든 제목·단추 글. 글꼴 한도(80 KiB) 때문에 `.ms-bodyfont` 로 글 전체를 본문 글꼴로 쓴다. */
export const PLAIN = {
  summaryTitle: "검진 때 가져갈 한 장",
  print: "인쇄하기",
  family: "가족 반응",
} as const;

export const PREVIEW_TEXT = {
  domain: "언어",
  milestone: "예시 이정표: 두 낱말을 이어 말해요",
  source: "예시 출처",
} as const;

export const COPY = {
  pickReactor: "누가 남기는지 먼저 골라 주세요.",
  intro1: "공식 목록에 있는 행동이에요.",
  intro2: "점수가 아니에요. 본 대로 골라요.",
  basisHead: "마지막 알림장 기준",
  months: "개월",
  ageGroup: "나이 고르기",
  pickRecorder: "누가 답하는지 먼저 골라 주세요.",
  recorderGroup: "기록한 사람",
  source: "출처",
  candidate: "알림장 후보",
  watch1: "놀 때 한 번 더 지켜봐요.",
  watch2: "궁금하면 물어보기에 적어요.",
  askLink: "물어보기",
  saveFailed: "저장하지 못했어요.",
  consultHead: "CDC 안내:",
  consult1: "목록의 행동을 하나라도 하지 않거나,",
  consult2: "하던 것을 잃었거나, 다른 걱정이 있으면",
  consult3: "기다리지 말고 의사와 이야기해요.",
  notScreening: "이 목록은 발달 선별검사를 대신하지 않아요.",
  original: "원문 보기",
  empty: "아직 올라온 이정표가 없어요.",
  back: "← 자료",
  backList: "← 발달 이정표",
  unanswered: "아직 답하지 않았어요",
  none: "이렇게 답한 것이 없어요",
  noneLeft: "없어요",
  saving: "저장하고 있어요",
  unsaved: "저장하지 못한 답이 있어요",
  unsavedLink: "그 항목 보기",
  unsavedDayLink: "그 날 보기",
  dismiss: "닫기",
  askDoctor: "물어볼 것",
  memoHint1: "이 화면에만 있어요.",
  memoHint2: "저장하거나 보내지 않아요.",
  madeOn: "만든 날",
  familyWrote: "가족이 집에서 본 것을 적은 글이에요.",
  allLink: "이정표 모두 보기",
  answered: "오늘은 답했어요",
  libraryMeta: "본 것 적기 · 검진 때 가져가기",
  found: "낱말이 비슷해서 고른 후보예요.",
  heart: "마음 남기기",
  memoLabel: "짧은 메모",
  memoMax: "200자까지만 적혀요.",
  inApp1: "앱 안에만 남아요.",
  inApp2: "키즈노트에는 보내지 않아요.",
  cancelDrops: "마음을 취소하면 메모도 지워져요.",
  nobody: "아직 남긴 사람이 없어요.",
  kept: "다른 기기에서 남긴 메모가 있어",
  keptDelete: "지우지 않았어요.",
  keptDeleteAgain: "지우려면 한 번 더 눌러 주세요.",
  keptNote: "그대로 두었어요.",
  keptNoteAgain: "바꾸려면 한 번 더 눌러 주세요.",
  whoAnswers: "답하는 사람:",
  change: "바꾸기",
  fixAnswer: "답 고치기",
  candidateNote1: "알림장 후보는 낱말이 비슷한 날이에요.",
  candidateNote2: "본 것은 직접 골라 주세요.",
  askHow: "집에서 어떻게 함께 해 보면 좋을까요?",
} as const;
