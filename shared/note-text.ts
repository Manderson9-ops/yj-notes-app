// 가족 반응 메모를 저장하기 전에 다듬는다(서버·화면·개발용 목업이 같이 쓴다).
/**
 * 탭은 빈칸 하나로 바꾸고, 줄바꿈을 뺀 제어 문자와 폭 없는 공백을 지운 뒤 앞뒤 공백을 자른다.
 * 보이는 글자가 없으면 빈 글이다(이모지를 잇는 U+200D 는 글 안에서는 남긴다).
 */
export const cleanNote = (s: string): string => {
  const text = s
    .replace(/\t/g, " ")
    .replace(/(?!\n)[\p{Cc}\u200B\uFEFF]/gu, "")
    .trim();
  return /^[\s\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]*$/u.test(text) ? "" : text;
};
