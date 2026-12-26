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

/** 첫 자리의 낱말로 흔히 오는 어찌씨·매김말(이름으로 보지 않는다). */
const LEADING_WORDS = new Set(
  `자주 매일 매번 가끔 항상 늘 계속 다시 갑자기 요즘 최근 아침 점심 저녁 밤에 낮에 혼자 같이 함께 먼저 자꾸 점점 조금 너무 많이 잘 안 못 더 덜 또 왜 꼭 잠시 한번 하루 주말 평일 새벽 오전 오후 종일 내내 좋은 많은 작은 적은 같은 싫은 낮은 높은 늦은 잦은 느린 빠른 여린 굽은 마른 비만 통통한 젖은 낮선 나오는 세우는 처음 마지막 특히 유독 거의 전혀 별로 아직 이미 벌써 금방 바로 서로 따로 모두 전부 일부 이상 이하 정도 부쩍 훨씬 가장 제일 보통 대신 직접 억지로`.split(
    /\s+/,
  ),
);

/** 조사를 뗀 앞말이 아는 낱말인가. */
function knownWithJosa(token: string): boolean {
  if (known(token) || LEADING_WORDS.has(token)) return true;
  const josa =
    /(?:에서|에게|한테|까지|부터|처럼|보다|으로|하고|이랑|와|과|을|를|은|는|이|가|랑|에|의|로|도|만)$/.exec(
      token,
    )?.[0];
  if (!josa) return false;
  const stem = token.slice(0, -josa.length);
  return stem.length === 1 || knownWithJosa(stem);
}

/** `지우가`·`하준이랑`: 두세 글자 모르는 낱말에 사람 조사가 붙었다. */
function mayBeSubject(token: string): boolean {
  const m = /^([가-힣]{2,3}?)(가|는|랑|이가)$/.exec(token);
  const stem = m?.[1] ?? "";
  if (!m || knownWithJosa(token) || known(stem)) return false;
  // 「자다가」, 「떼쓰는」「싫어하는」 같은 풀이말은 이름이 아니다
  if (stem.endsWith("다")) return false;
  return !(m[2] === "는" && /(?:하|되|쓰|주|보|지|내|치|드)$/.test(stem));
}

/** 문구 맨 앞에 홀로 선 두세 글자 모르는 낱말(`하준 떼쓰기`). */
function mayBeLeading(token: string, rest: number): boolean {
  if (rest === 0 || !/^[가-힣]{2,3}$/.test(token)) return false;
  // 「하은」처럼 앞 한 글자가 모르는 말이면 끝의 「은」을 조사로 보지 않는다
  const nameLike =
    /^[가-힣]은$/.test(token) &&
    !LEADING_WORDS.has(token) &&
    !known(token) &&
    !known(token.slice(0, 1));
  if (!nameLike && knownWithJosa(token)) return false;
  return !/(?:요|다|게|며|던|히|듯|기|져|해|워|려|고|면|할|될|운|한|인|른|쁜|을|를|에)$/.test(
    token,
  );
}

/** 아는 낱말 사이에 홀로 선 모르는 두 글자 낱말(`하은 식습관`, `밤에 하준 깸`). */
function mayBeAlone(token: string, rest: number): boolean {
  return token.length === 2 && mayBeLeading(token, rest);
}

/** 이름이나 동네로 보이는 낱말이 있는가. */
export function looksNamed(text: string): boolean {
  const tokens = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return tokens.some(
    (t, i) =>
      namedSubject(t) ||
      namedParent(t) ||
      namedPlace(t, tokens[i + 1] ?? "") ||
      mayBeSubject(t) ||
      (i === 0 && mayBeLeading(t, tokens.length - 1)) ||
      mayBeAlone(t, tokens.length - 1),
  );
}
