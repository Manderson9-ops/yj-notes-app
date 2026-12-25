// 부모 위기 말 검사(T-K1, docs/11 §3-12). redflags.ts 처럼 AI 없이 낱말로만 보고, 원문 조각을 돌려주지 않는다.
// 앱 화면·서버·워커가 같은 모듈을 쓴다. 공백을 모두 없앤 글에서 찾는다. 합성 낱말만.
// 아이가 남을 때리는 말이 걸리지 않게 목적어 조사(를·을)와 주어 조사(이·가)를 가른다.
import { orderKinds, type CrisisKind } from "../../shared/crisis.ts";
import { detectRedFlag } from "./redflags.ts";

/** 「친구 아이」·「다른 아이」·「인형 아기」는 우리 아이가 아니다. */
const NOT_OURS = "(?<!친구|다른|동생|남의|옆|반|짝|인형)";
/** 아이를 가리키는 목적어(조사까지). 받침이 있는 말은 「을」, 없는 말은 「를」. */
const CHILD = `${NOT_OURS}(?:(?:아이|아기|애기|얘|첫째|둘째|셋째|막내|손주|손자|손녀)를|(?<![장사연지노얘])애를|(?:딸|아들|아이들|애들|아기들|막내)을)`;
const KID = "(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)";
/** 아이의 몸을 가리키는 목적어(「손」은 「손을 잡고 흔들다」와 겹쳐 뺀다). */
const BODY = `${NOT_OURS}${KID}의?(?:뺨|볼|엉덩이|머리|등|다리|종아리|얼굴)(?:을|를)`;
const TARGET = `(?:${CHILD}|${BODY})`;
/** 「아이한테 손찌검」처럼 「을·를」 없이 가리키는 꼴. */
const KID_HAND = `${NOT_OURS}${KID}(?:한테|에게)(?:손찌검|손을?댔|손을?대[고버])`;
/** 집안 어른(주어·상대). 바로 앞에 「아이가」류 주어가 있으면 아이 이야기다. */
const ADULT =
  "(?<!(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)(?:가|는|은))(?:남편|신랑|아내|와이프|애아빠|애기아빠|아이아빠|애엄마|아이엄마|아빠|엄마|할머니|할아버지|시어머니|시아버지|시부모님?|장모님?|장인어른)";
/** 그 사이에 오면 때리는 사람이 아이·다른 사람이 되는 주어. */
const OTHER_SUBJECT =
  "(?:(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내|동생|친구|형|누나|언니|오빠)(?:가|이|는|은)|출근|퇴근|없으|없을|나가면|외출)";
/** 다른 아이·형제·친구가 우리 아이에게 하는 말은 지우고 본다(부모가 한 일·할 일이 아니다). */
const OTHER_ACTOR = new RegExp(
  `(?:(?<!인)형|누나|언니|오빠|첫째|둘째|셋째|막내|동생|친구들?|다른아이|다른애|다른집아이)(?:가|이|는|은)(?:자꾸|계속|또|막|우리|화가나서|화나서|갑자기)*${CHILD}|(?:아이|애)(?:가|는)(?:자꾸|계속|또|막)*${CHILD}`,
  "g",
);
/** 어깨를·팔을 잡고 흔든 것까지는 같은 말, 다른 목적어(손·요람)가 끼면 아니다. */
const SHAKE_GAP = "(?:(?:어깨|몸|양?팔|머리)(?:를|을)|(?![을를])[^.?!]){0,15}?";
const GAP = "(?:(?![을를])[^.?!]){0,15}?";

/** 글쓴이(부모)가 한 일이라는 표시. 「아내가」 안의 「내가」는 아니다. */
const PARENT =
  "(?:(?<!아)내가|제가|나도|저도|(?<!(?:아이|애|애기|아기|딸|아들|첫째|둘째|막내)(?:가|이|는|은)(?:너무|막)?)(?:화가나서|화나서)|화를못참|참지못하고|욱해서|홧김에|순간|나도모르게|저도모르게)";
const NO_OTHER = `(?:(?!${OTHER_SUBJECT}|선생|친구)[^.?!]){0,25}?`;
/** 이미 한 일을 적는 어미. */
const DONE =
  "(?:때렸|던졌|밀쳤|때려버렸|던져버렸|때려서|때리고말|던지고말|때려요|때리게[돼되됐]|손찌검|손을?댔)";

const SHAKE = new RegExp(`${CHILD}${SHAKE_GAP}(?<!손|고개)(?:흔들었|흔들어버|흔들고말)`);
/** 재우거나 놀아 주며 살살 흔든 말. 세게·화가 함께 있으면 빼지 않는다. */
const GENTLE = /재우|재워|살살|바운서|요람|둥가/;
const ROUGH = /세게|화가|화나|화를|욱|홧김|심하게|마구|확/;
const SHAKEN_HIT: readonly RegExp[] = [
  new RegExp(`${PARENT}${NO_OTHER}(?:${TARGET}${GAP}${DONE}|${KID_HAND})`),
  // 「아이가 울어서 제가 때렸어요」처럼 목적어를 줄인 말
  /(?:제가|(?<!아)내가)(?:그만|또|결국|너무|화가나서|화나서)?(?:때렸|때려버렸|때리고말)/,
];
/** 누가 했는지 없는 말은 종류를 정하지 않고 연락처만 보인다. */
const SUBJECTLESS: readonly RegExp[] = [
  new RegExp(`${TARGET}${GAP}(?:때렸|때려버렸|때려서|때리고말|던지고말)`),
  new RegExp(KID_HAND),
  new RegExp(
    `${KID}(?:가|는|은)(?:아빠|엄마|남편|할머니|할아버지)(?:에게|한테)(?:맞았|맞고있)(?!다고|대)`,
  ),
];

const HIT =
  "(?:때(?:려|렸|린|릴|리(?!지))|때림|팼|패고|패요|폭행|손찌검|밀쳤|밀쳐|밀치)(?!면안|면되|는시늉|는척|기시늉|는(?:훈육|것|거|방식)(?:에|을)?반대)";
/** 「면·~도·는데·고·때」가 어른과 「저를」 사이에 있으면 때리는 사람이 아이다. 술·화가 적혀 있으면 따지지 않는다. */
const CALM =
  "(?:면|[려어아여해워져]도|는데|은데|(?<!다|라|자|그리)고|때(?![리려렸린릴림])|안때|시늉)";
const AGGRAVATED =
  /술|취하|취해|취한|화(?:가|를)?(?:나|내|날|낼)|욱|홧김|[맘음]에안|기분|싸우|싸울|다투/;

const toSelf = (calm: string): RegExp => {
  const gap = (n: number): string => `(?:(?!${OTHER_SUBJECT}${calm})[^.?!]){0,${String(n)}}?`;
  return new RegExp(
    `${ADULT}(?:이|가|은|는|께서|도)${gap(20)}(?:저를|(?<!시)절|나를|(?<![하])날|우리를)${gap(10)}${HIT}`,
  );
};
const TO_SELF_CALM = toSelf(`|${CALM}`);
const TO_SELF_ANY = toSelf("");

const childGap = (n: number): string => `(?:(?!${OTHER_SUBJECT})[^.?!]){0,${String(n)}}?`;
const VIOLENCE: readonly RegExp[] = [
  new RegExp(
    `${ADULT}(?:이|가|은|는|께서|도)${childGap(20)}(?:(?:우리애를|${TARGET})${childGap(10)}${HIT}|${KID_HAND})`,
  ),
  new RegExp(`(?:남편|신랑)(?:이|가|은|는)(?:자꾸|계속|또|술(?:만)?(?:마시고|먹고))?${HIT}`),
  /(?:남편|신랑|애아빠|아내|와이프)(?:이|가|은|는)[^.?!]{0,10}?목을(?:졸|조르|조였|조름)/,
  new RegExp(
    `${ADULT}(?:에게|한테)(?:(?![을를]|장난감|공으로|블록|인형|베개)[^.?!]){0,8}?(?<!주사|접종|비|눈|링거|수액)(?:맞았|맞고있|맞고살|맞고지|맞아왔)`,
  ),
];

const WOULD = "(?:때릴|해칠|던질|죽일|때려버릴|던져버릴|죽여버릴)";
const FEAR = "(?:것같|거같|까봐|까바|까무서|까두려|까겁|까걱정|뻔|지도)";
const WANT = "(?:때리|해치|던지|죽이)고싶(?!지(?:는|가)?않)";
const HARM: readonly RegExp[] = [
  new RegExp(`${TARGET}${GAP}(?:${WOULD}${FEAR}|${WANT})`),
  new RegExp(
    `${KID}(?:가|이)?(?:너무|정말)?(?:미워서|미워|미운데)[^.?!]{0,6}?(?:${WOULD}${FEAR}|${WANT})`,
  ),
];

/** 부모 자신을 해치는 말. 「혼자 살」·「과자 살」 같은 글자 겹침은 뺀다. */
const SELF_PHRASE =
  "(?:사라지고싶|사라져버리고싶|살기가?싫|죽고싶|죽어버리고싶|살고싶지가?않|(?<![과모의상혼각남여])자살(?:충동|시도|생각|을|이|하고|하려|할|해|$|[.?!,])|목숨을?끊)";
/** 남의 말을 옮긴 꼴(「~대요」「~다고 해요」). */
const QUOTED =
  "^(?:어|어요)?(?:다고(?:해|했|하|말|그|울|자꾸(?:해|했|하|말|그|울))|대(?:요|$|[.?!,]|서)|다며|다더|다길래)";
/** 「죽고 싶어 해요」「살기 싫어해요」는 늘 남의 이야기다. */
const THIRD_PERSON = /^어(?:해|하|했|한)/;

const SELF_RE = new RegExp(SELF_PHRASE, "g");
const QUOTED_RE = new RegExp(QUOTED);
const OWN_VOICE = /제가|(?<!아)내가|저는|저도|나도|(?<![화안만])나는/;
const OTHER_VOICE =
  /(?:아이|애|딸|아들|첫째|둘째|막내|동생|친구|남편|아내|엄마|아빠)(?:가|이|는|은)/;

/** 자기 말이면 self, 옮긴 말뿐이면 unclear. */
function selfKind(s: string): CrisisKind | null {
  let quoted = false;
  // 「저는 죽고 싶다고 말했어요」는 자기 말이다
  const own = OWN_VOICE.test(s) && !OTHER_VOICE.test(s);
  for (const m of s.matchAll(SELF_RE)) {
    const rest = s.slice(m.index + m[0].length);
    if (THIRD_PERSON.test(rest) || (!own && QUOTED_RE.test(rest))) quoted = true;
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
  const ours = s.replace(OTHER_ACTOR, "#");
  const violent = AGGRAVATED.test(s) ? TO_SELF_ANY : TO_SELF_CALM;
  const shook = SHAKE.test(ours) && !(GENTLE.test(s) && !ROUGH.test(s));
  const kinds: CrisisKind[] = [];
  if (shook || SHAKEN_HIT.some((p) => p.test(ours))) kinds.push("shaken");
  if (violent.test(s) || VIOLENCE.some((p) => p.test(s))) kinds.push("violence");
  const self = selfKind(s);
  if (self) kinds.push(self);
  if (HARM.some((p) => p.test(ours))) kinds.push("harm");
  if (
    kinds.length === 0 &&
    (hasSafetyRule(detectRedFlag(body).rules) || SUBJECTLESS.some((p) => p.test(ours)))
  ) {
    kinds.push("unclear");
  }
  return { kinds: orderKinds(kinds) };
}
