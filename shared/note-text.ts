// 가족 반응 메모를 저장하기 전에 다듬는다(서버와 개발용 목업이 같이 쓴다).
/** 줄바꿈을 뺀 제어 문자와 폭 없는 공백을 지운 뒤 앞뒤 공백을 자른다. */
export const cleanNote = (s: string): string =>
  s.replace(/(?!\n)[\p{Cc}\u200B\uFEFF]/gu, "").trim();
