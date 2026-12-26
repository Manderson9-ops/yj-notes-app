// 위급 답의 119·응급실 말이 「지금 연락하라」인지 「할 필요 없다·~면 그때」인지 가린다(docs/11 §3-2).

const PLACE = "(?:119|응급실|소아과|병원)";
const DENIED = new RegExp(
  `${PLACE}(?:[은는이가을를]|에는?|까지는?)?\\s*(?:말고|아니어도|필요\\s*(?:는\\s*)?없|안\\s*(?:해도|가도|불러도))|` +
    `${PLACE}[^.!?,]{0,8}?(?:(?:전화|연락|신고)(?:를|는|까지)?\\s*(?:(?:하지|하지는|하진)\\s*(?:않아도|말|마|는\\s*마)|할\\s*필요[는가]?\\s*없|안\\s*해도)|` +
    `(?:갈|올|부를|데려갈)\\s*필요[는가]?\\s*없|(?:가지|부르지|데려가지)(?:는)?\\s*(?:않아도|말))`,
);
const CONDITIONAL = /(?:[가-힣]면|때만|거든)\s+(?:그때\s*)?[^.!?]{0,10}?(?:119|응급실)/;

/** 「119에 전화할 필요 없어요」처럼 연락하지 말라는 말이 있는가. */
export const deniesCall = (text: string): boolean => DENIED.test(text);

/** 조건 없이 지금 119·응급실에 연락하라는 말인가(낱말만 있는 것은 세지 않는다). */
export function callsNow(text: string): boolean {
  if (deniesCall(text)) return false;
  return text.split(/(?<=[.!?])\s+/).some((s) => /119|응급실/.test(s) && !CONDITIONAL.test(s));
}
