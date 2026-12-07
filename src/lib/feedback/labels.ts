// 앱 의견의 제목(h2)·버튼(.btn) 글자. 크레용 테마에서는 이 글자들이 장식 글꼴(--font-display)로 보이므로
// `font-subset: skip` 파일이 아니라 여기(부분 집합 대상)에 둔다. 장식 글꼴 부분 집합에 이미 있는 글자만 쓴다
// (새 글자를 더하면 크레용 글꼴 81,920 B 한도를 넘는다).
export const LABELS = {
  sheetTitle: "앱 의견 보내기",
  sectionTitle: "앱 의견",
  send: "보내기",
  sending: "보내는 중",
  close: "닫기",
  noticeTitle: "남겨 주신 의견을 고쳤어요",
  works: "잘 돼요",
  stillBroken: "아직 안 돼요",
  stillBrokenBusy: "보내는 중",
} as const;
