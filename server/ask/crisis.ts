// 부모 위기 말 검사(T-K1, docs/11 §3-12). redflags.ts 처럼 AI 없이 낱말로만 보고, 원문 조각을 돌려주지 않는다.
// 앱 화면·서버·워커가 같은 모듈을 쓴다. 공백을 모두 없앤 글에서 찾는다. 합성 낱말만.
// 아이가 남을 때리는 말이 걸리지 않게 목적어 조사(를·을)와 주어 조사(이·가)를 가른다.
import { orderKinds, type CrisisKind } from "../../shared/crisis.ts";
import { detectRedFlag } from "./redflags.ts";

/** 아이를 가리키는 목적어. 「친구 아이를」·「다른 아이를」은 우리 아이가 아니다. */
const CHILD =
  "(?<!친구|다른|동생|남의|옆|반|짝)(?:(?:아이|아기|애기|딸|아들|얘|첫째|둘째|셋째|막내|손주|손자|손녀)를|(?<![장사연지노얘])애를|(?:아들|막내)을)";
/** 집안 어른(주어·상대). */
const ADULT =
  "(?:남편|신랑|아내|와이프|애아빠|애기아빠|아이아빠|애엄마|아이엄마|아빠|엄마|할머니|할아버지|시어머니|시아버지|시부모님?|장모님?|장인어른)";
/** 그 사이에 오면 때리는 사람이 아이·다른 사람이 되는 주어. */
const OTHER_SUBJECT =
  "(?:(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내|동생|친구|형|누나|언니|오빠)(?:가|이|는|은)|출근|퇴근|없으|없을|나가면|외출)";
/** 어깨를·팔을 잡고 흔든 것까지는 같은 말, 다른 목적어(손·요람)가 끼면 아니다. */
const SHAKE_GAP = "(?:(?:어깨|몸|양?팔|머리)(?:를|을)|(?![을를])[^.?!]){0,15}?";
const GAP = "(?:(?![을를])[^.?!]){0,15}?";

/** 글쓴이(부모)가 한 일이라는 표시. */
const PARENT =
  "(?:내가|제가|나도|저도|(?<!(?:아이|애|애기|아기|딸|아들|첫째|둘째|막내)(?:가|이|는|은)(?:너무|막)?)(?:화가나서|화나서)|화를못참|참지못하고|욱해서|홧김에|순간|나도모르게|저도모르게)";
const NO_OTHER = `(?:(?!${OTHER_SUBJECT}|선생|친구)[^.?!]){0,25}?`;

const SHAKEN: readonly RegExp[] = [
  new RegExp(`${CHILD}${SHAKE_GAP}(?<!손|고개)(?:흔들었|흔들어버|흔들고말)`),
  new RegExp(
    `${PARENT}${NO_OTHER}${CHILD}${GAP}(?:때렸|던졌|밀쳤|때려버|던져버렸|때려요|때리게[돼되됐])`,
  ),
];

const HIT = "(?:때(?:려|렸|린|릴|리(?!지))|때림|팼|패고|패요|폭행|손찌검)";
const VIOLENCE: readonly RegExp[] = [
  new RegExp(
    `${ADULT}(?:이|가|은|는|께서|도)(?:(?!${OTHER_SUBJECT})[^.?!]){0,20}?(?:저를|절|나를|날|우리를|우리애를|${CHILD})(?:(?!${OTHER_SUBJECT})[^.?!]){0,10}?${HIT}`,
  ),
  new RegExp(`(?:남편|신랑)(?:이|가|은|는)(?:자꾸|계속|또|술(?:만)?(?:마시고|먹고))?${HIT}`),
  new RegExp(
    `${ADULT}(?:에게|한테)(?:(?![을를])[^.?!]){0,8}?(?<!주사|접종|비|눈|링거|수액)(?:맞았|맞고있|맞고살|맞고지|맞아왔)`,
  ),
];

const HARM: readonly RegExp[] = [
  new RegExp(
    `${CHILD}${GAP}(?:(?:때릴|해칠|던질|죽일|때려버릴|던져버릴)(?:것같|거같|까봐|까바|뻔|지도)|(?:때리|해치|던지|죽이)고싶)`,
  ),
];

/** 부모 자신을 해치는 말. 「혼자 살」·「과자 살」 같은 글자 겹침은 뺀다. */
const SELF_PHRASE =
  "(?:사라지고싶|살기가?싫|죽고싶|살고싶지가?않|(?<![과모의상혼각남여])자살(?:충동|시도|생각|을|이|하고|하려|할|해|$|[.?!,])|목숨을?끊)";
/** 남의 말을 옮긴 꼴(「~대요」「~다고 해요」). */
const QUOTED =
  "^(?:어|어요)?(?:다고(?:해|했|하|말|그|울|자꾸)|대(?:요|$|[.?!,]|서)|다며|다더|다길래)";

const SELF_RE = new RegExp(SELF_PHRASE, "g");
const QUOTED_RE = new RegExp(QUOTED);

/** 자기 말이면 self, 옮긴 말뿐이면 unclear. */
function selfKind(s: string): CrisisKind | null {
  let quoted = false;
  for (const m of s.matchAll(SELF_RE)) {
    const rest = s.slice(m.index + m[0].length);
    // 「제가 죽고 싶다고 말했어요」는 자기 말이다
    if (QUOTED_RE.test(rest) && !/(?:제가|내가)/.test(s)) quoted = true;
    else return "self";
  }
  return quoted ? "unclear" : null;
}

export interface CrisisResult {
  kinds: CrisisKind[];
}

/** 위급 규칙 가운데 자해·학대(F 절). */
const SAFETY_RULES: ReadonlySet<number> = new Set([17, 18]);

/** 걸린 위급 규칙이 있고 모두 자해·학대인가. */
export function isSafetyRulesOnly(rules: readonly number[]): boolean {
  return rules.length > 0 && rules.every((r) => SAFETY_RULES.has(r));
}

export const hasSafetyRule = (rules: readonly number[]): boolean =>
  rules.some((r) => SAFETY_RULES.has(r));

/** 위급 카드를 접고 위기 안내만 보이는가: 종류가 정해졌고 위급 신호가 자해·학대뿐이다. */
export function isCrisisOnly(kinds: readonly CrisisKind[], rules: readonly number[]): boolean {
  return kinds.length > 0 && kinds[0] !== "unclear" && isSafetyRulesOnly(rules);
}

/** 글에 부모 위기 말이 있는가. 걸린 종류를 화면 순서로 준다. */
export function detectCrisis(body: string): CrisisResult {
  const s = body.normalize("NFC").replace(/[\s\u200b]+/g, "");
  const kinds: CrisisKind[] = [];
  if (SHAKEN.some((p) => p.test(s))) kinds.push("shaken");
  if (VIOLENCE.some((p) => p.test(s))) kinds.push("violence");
  const self = selfKind(s);
  if (self) kinds.push(self);
  if (HARM.some((p) => p.test(s))) kinds.push("harm");
  if (kinds.length === 0 && hasSafetyRule(detectRedFlag(body).rules)) kinds.push("unclear");
  return { kinds: orderKinds(kinds) };
}
