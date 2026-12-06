// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 앱 의견(T-FB1) 본문 글. 한 문장씩 나눠 둔다(번들 한글 장문 검사 G7). 제목·버튼 글자는 labels.ts.
import type { FeedbackKind, FeedbackStatus, WontReason } from "../../../shared/feedback-schema";

export const COPY = {
  btnName: "앱 의견",
  btnShort: "의견",
  guide1: "앱 화면에 대한 의견만 적어 주세요.",
  guide2: "아이 이야기는 적지 않아요.",
  kindLegend: "어떤 의견인가요?",
  textLabel: "의견",
  textHint: "예: 버튼이 눌리지 않아요",
  left: "남은 글자",
  whoLegend: "보내는 사람",
  pickWho: "보내는 사람을 골라 주세요.",
  sent1: "받았어요.",
  sent2: "관리자가 볼게요.",
  many1: "오늘은 의견을 더 받을 수 없어요.",
  many2: "내일 다시 보내 주세요.",
  fail1: "보내지 못했어요.",
  fail2: "연결을 확인하고 다시 보내 주세요.",
  countNew: "새 의견",
  countBroken: "안 돼요",
  visibleToAll: "가족 모두에게 보여요.",
  listWho: "보낸 사람",
  listPickWho: "보낸 사람을 골라 주세요.",
  listLoading: "불러오는 중",
  listFail: "의견 목록을 불러오지 못했어요.",
  empty: "아직 보낸 의견이 없어요.",
  again1: "다시 받았어요.",
  again2: "관리자가 볼게요.",
  okThanks: "알려 주셔서 고마워요.",
  saveFail: "저장하지 못했어요. 다시 해 주세요.",
  homeLine: "앱 의견 중 안 돼요",
  homeLineGo: "의견 보기",
  pinGuide: "고칠 곳을 눌러 주세요",
  pinWhole: "화면 전체",
  pinStop: "그만",
  pinAgain: "다른 곳 짚기",
  pinAt: "짚은 곳:",
  pinWholeLine: "이 화면 전체",
  pinNth: "번째",
  pinDemo: "점선 상자와 핀 (예시)",
  pinPicked: "고른 곳은 실선 (예시)",
} as const;

export const KIND_WORD: Record<FeedbackKind, string> = {
  broken: "안 돼요",
  awkward: "불편해요",
  wish: "있으면 좋겠어요",
};

const STATUS_WORD: Record<FeedbackStatus, string> = {
  new: "받았어요",
  queued: "받았어요",
  doing: "고치는 중",
  done: "고쳤어요",
  wont: "이번엔 안 해요",
};

export const statusWord = (s: FeedbackStatus): string => STATUS_WORD[s];

export const WONT_REASON_WORD: Record<WontReason, string> = {
  dup: "이미 다른 의견과 같아요",
  exists: "이미 있는 기능이에요",
  scope: "지금은 계획 밖이에요",
  later: "나중에 다시 볼게요",
};

/** 시험·미리보기용: 이 파일의 모든 새 문구(판정 어휘 검사 대상). */
export function allFeedbackCopy(): string[] {
  return [
    ...Object.values(COPY),
    ...Object.values(KIND_WORD),
    ...Object.values(STATUS_WORD),
    ...Object.values(WONT_REASON_WORD),
  ];
}
