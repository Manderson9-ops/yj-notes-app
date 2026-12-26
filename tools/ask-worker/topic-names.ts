// 목록에 없는 이름·동네를 꼴로 어림한다. 순수 함수. 받침 없는 이름(`지우가`)처럼 꼴이 없는 것은 잡지 못한다.
import { ORDINARY_WORDS } from "./topic-words.ts";

/** 놀이·아이처럼 뒤가 정해진 합친 말. */
const COMPOUND_TAIL =
  /(?:놀이|아이|어린이|쟁이|없이|같이|받이|걸이|잡이|살이|박이|깎이|갈이|풀이|막이|맞이|붙이|먹이|떼이)$/;

/** 「책임감」「호기심」「승부욕」처럼 이름 끝에 거의 오지 않는 음절. */
const ABSTRACT_TAIL = /(?:감|심|욕|증|력|질|함|움|음|림)$/;

/** 「신체활동」「반복행동」「시청시간」처럼 앞말도 아는 낱말일 때만 보통 낱말로 보는 끝 낱말. */
const WORD_TAIL = /(?:활동|행동|운동|시간|습관|표현|투정|근육|기복)$/;

function known(word: string): boolean {
  if (word === "" || ORDINARY_WORDS.has(word) || COMPOUND_TAIL.test(word)) return true;
  const tail = WORD_TAIL.exec(word);
  if (tail && known(word.slice(0, tail.index))) return true;
  if (word.endsWith("들") && known(word.slice(0, -1))) return true;
  // 아는 낱말 둘을 붙인 말(`저녁밥`·`낮잠시간`). 뒤가 한 글자면 앞은 두 글자 이상이어야 한다
  for (let i = 2; i < word.length; i++)
    // 뒤가 「이」 하나면 합친 말이 아니다(「인정이」는 이름일 수 있다)
    if (ORDINARY_WORDS.has(word.slice(0, i)) && word.slice(i) !== "이")
      if (ORDINARY_WORDS.has(word.slice(i))) return true;
  return false;
}

/** `라온이가`·`라온이랑`: 모르는 낱말 뒤의 「이」꼴. */
function namedSubject(token: string): boolean {
  const m = /^([가-힣]{2,}?)(?:이가|이는|이를|이랑|이)$/.exec(token);
  const stem = m?.[1] ?? "";
  // 이름 뒤의 「이」는 받침 있는 이름에만 붙는다(「사이」「차이」는 이 꼴이 아니다)
  if (!m || (stem.charCodeAt(stem.length - 1) - 0xac00) % 28 === 0) return false;
  // 「인정이가」「기린이는」: 보통 낱말에는 「이가·이는·이를」이 겹쳐 붙지 않으므로 「…이」까지가 낱말이어야 한다
  if (/이[가는를]$/.test(token)) return !known(token) && !known(token.slice(0, -1));
  if (known(token) || known(token.replace(/랑$/, ""))) return false;
  return !known(stem) && !ABSTRACT_TAIL.test(stem);
}

/** `라온엄마`·`라온선생님`: 모르는 낱말 뒤의 호칭. */
function namedParent(token: string): boolean {
  const m = /^([가-힣]+?)(?:엄마|아빠|선생님|선생|쌤)[가-힣]{0,4}$/.exec(token);
  return m !== null && !known(m[1] ?? "");
}

const PLACE_NOUN =
  /^(?:놀이터|공원|마트|시장|도서관|수영장|어린이집|유치원|학원|병원|키즈카페|카페|센터|아파트|근처|집|살|이사|등원)/;

/** `서초동 놀이터`·`서초동에서`: 모르는 낱말로 된 동네 이름. 「면」은 「나가면」과 겹쳐 조사가 붙은 때만 본다. */
function namedPlace(token: string, next: string): boolean {
  const josa = /(?:에서|에|의)$/.exec(token)?.[0] ?? "";
  const place = token.slice(0, token.length - josa.length);
  if (!/^[가-힣]+[동구시읍면역]$/.test(place) || known(place) || known(token)) return false;
  return josa !== "" || (!place.endsWith("면") && PLACE_NOUN.test(next));
}

/** 이름이나 동네로 보이는 낱말이 있는가. */
export function looksNamed(text: string): boolean {
  const tokens = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return tokens.some(
    (t, i) => namedSubject(t) || namedParent(t) || namedPlace(t, tokens[i + 1] ?? ""),
  );
}
