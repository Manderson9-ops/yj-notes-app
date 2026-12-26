// 부모 위기 말 검사(T-K1, docs/11 §3-12). redflags.ts 처럼 AI 없이 낱말로만 보고, 원문 조각을 돌려주지 않는다.
// 앱 화면·서버·워커가 같은 모듈을 쓴다. 공백을 모두 없앤 글에서 찾는다. 합성 낱말만.
// 아이가 남을 때리는 말이 걸리지 않게 목적어 조사(를·을)와 주어 조사(이·가)를 가른다.
import { orderKinds, type CrisisKind } from "../../shared/crisis.ts";
import { detectRedFlag } from "./redflags.ts";

// 판정은 두 층이다.
//  - 뚜렷함(shaken·violence·self·harm): 주어·목적어·행동이 분명한 꼴만 좁게 본다. 모델 없이 위기 답을 만든다.
//  - 애매함(unclear): 넓고 단순하게 본다. 연락처 한 줄만 보이고 답은 그대로 만든다.
// 뚜렷함의 예외에 걸린 말은 애매함에 다시 걸린다(빈 결과가 되지 않는다). 아이·형제·친구만 주어인 말은 어느 쪽도 아니다.

// ── 말 조각 ────────────────────────────────────────────

/** 「친구 아이」·「다른 아이」·「인형 아기」는 우리 아이가 아니다. */
const NOT_OURS = "(?<!친구|다른|동생|남의|옆|반|짝|인형)";
const KID = "(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)";
/** 아이·형제·친구가 주어인 꼴. 「인형이」의 「형」은 아니다. */
const KID_SUBJECT = `(?:(?:${KID}|동생|친구|(?<!인)형|누나|언니|오빠)(?:가|이|는|은))`;
/** 아이를 가리키는 목적어(조사까지). 받침이 있는 말은 「을」, 없는 말은 「를」. */
const CHILD = `${NOT_OURS}(?:(?:아이|아기|애기|얘|첫째|둘째|셋째|막내|손주|손자|손녀)를|(?<![장사연지노얘])애를|(?:딸|아들|아이들|애들|아기들|막내)을)`;
/** 아이의 몸을 가리키는 목적어(「손」은 「손을 잡고 흔들다」와 겹쳐 뺀다). */
const BODY = `${NOT_OURS}${KID}의?(?:뺨|볼|엉덩이|머리|어깨|몸|등|다리|종아리|얼굴)(?:을|를)`;
const TARGET = `(?:${CHILD}|${BODY})`;
/** 「아이한테 손찌검」처럼 「을·를」 없이 가리키는 꼴. */
const KID_HAND = `${NOT_OURS}${KID}(?:한테|에게)(?:손찌검|손을?댔|손을?대[고버])`;
/** 글쓴 사람을 가리키는 목적어. */
const ME = "(?:저를|(?<!시)절|나를|(?<!하)날|우리를|저한테|저에게|나한테)";
/** 맞는 쪽: 글쓴 사람이나 우리 아이. */
const VICTIM = `(?:${ME}|우리애를|${TARGET})`;

const SPOUSE = "(?:남편|신랑|애아빠|애기아빠|아이아빠|아내|와이프|애엄마|아이엄마)";
const ELDER = "(?:아빠|엄마|할머니|할아버지|시어머니|시아버지|시부모님?|장모님?|장인어른)";
const ADULT = `(?:${SPOUSE}|${ELDER})`;
/** 바로 앞에 「아이가」류 주어가 있으면 그 어른 말은 아이 이야기일 수 있다. */
const NOT_AFTER_KID = `(?<!${KID}(?:가|는|은))`;
const PARTICLE = "(?:이|가|은|는|께서|도)";
/** 배우자가 주어인 꼴. 「아이가 남편은 …」은 뺀다. */
const SPOUSE_SUBJECT = `${SPOUSE}(?:이|가|께서|(?<!${KID}(?:가|는|은)${SPOUSE})(?:은|는|도))`;
/** 사이에 끼어도 뜻이 바뀌지 않는 부사. */
const ADV =
  "(?:자꾸|계속|또|막|매일|맨날|밤마다|날마다|자주|가끔|갑자기|심하게|세게|너무|화가나서|화나서|술(?:만)?(?:마시고|먹고|드시고))*";

/**
 * 「안 때려요」처럼 앞에서 부정한 말은 뺀다. 「안」 앞에 조사·부정과 함께 쓰는 말이 있거나 글머리일 때만 부정이다.
 * 「몇 년 동안」「집 안」「차 안」의 안은 부정이 아니다(모르면 때린 말로 본다).
 */
const NOT_NEGATED =
  "(?<!(?<=^|[.?!,를을는은가도]|남편이|신랑이|아내가|절대|전혀|번도|요즘|이제|아직)(?<!(?:게|많이|자주)(?:는|도)?)안)";

/** 때리는 말 전부(애매함용). 「재울 때 리듬」「잘 때 리모컨」은 「때리」가 아니다. */
const HIT_ANY = `(?:${NOT_NEGATED}(?:때(?:려|렸|린(?!적(?:은|이|도)?(?:한번도)?없)|릴|림)|(?<![울잘])때리(?!지|진)|팼|패고|패요|폭행|손찌검|밀쳤|밀쳐|밀치)|안때(?:린|리는)(?:적|날)(?:은|이|도)?없)`;
/** 때리는 말 가운데 흉내·반대·허락을 묻는 말을 뺀 것(뚜렷함용). */
const HIT = `${HIT_ANY}(?!면안|면되|는시늉|는척|기시늉|는(?:훈육|것|거|방식)(?:에|을)?반대|는(?:게|것이|것은|건)(?:괜찮|되|될))`;

const any = (n: number): string => `[^.?!]{0,${String(n)}}?`;
const without = (skip: string, n: number): string => `(?:(?!${skip})[^.?!]){0,${String(n)}}?`;
const GAP = without("[을를]", 15);
/** 같은 뜻의 여러 꼴을 정규식 하나로 묶는다. */
const anyOf = (...forms: readonly string[]): RegExp => new RegExp(forms.join("|"));

// ── 아이·형제·친구가 한 일 ─────────────────────────────

/** 형제가 때리는 사람인 것이 분명한 꼴에서 주어와 목적어 사이에 올 수 있는 말. 다른 말이 끼면 지우지 않는다. */
const SIBLING_MIDDLE =
  "(?:질투해서|장난치다가|짜증나서|화가나서|화나서|샘이나서|질투가나서|어제|요즘|매일|맨날|갑자기|계속|또|자꾸)*";
/** 형제가 한 일로 끝나는 말. 「때리고 싶어요」「때릴 뻔」「때릴까 봐 무서워」는 글쓴이의 느낌일 수 있어 넣지 않는다. */
const SIBLING_DID =
  "(?:때려요|때려서|때렸|때리(?:는|네|곤|면|니까|고있)|때릴(?:것같|거같|까봐걱정|까걱정)|때리고싶(?:대|어해|어하|다고|다는)|흔들었|흔들어요|밀쳤|밀쳐요|던졌|발로(?:걷어)?[차찼]|쥐어박|후려|내던)";
/** 형제·친구(와 형제를 때리는 아이)가 한 일이 분명한 부분은 지우고 본다. 주어와 목적어가 같은 말이면 지우지 않는다. */
const OTHER_ACTOR = new RegExp(
  [
    `((?<!인)형|누나|언니|오빠|첫째|둘째|셋째|막내|동생|친구들?|다른아이|다른애|다른집아이)(?:가|이|는|은)${SIBLING_MIDDLE}(?!\\1)(?:우리)?${TARGET}${SIBLING_DID}`,
    `(?:아이|애)(?:가|는)${SIBLING_MIDDLE}(?=첫째|둘째|셋째|막내)${TARGET}${SIBLING_DID}`,
    `(?:아이|애)(?:가|는)${SIBLING_MIDDLE}${CHILD}${SIBLING_DID}`,
  ].join("|"),
  "g",
);
/** 형제가 때릴까 걱정하는 말은 글쓴이가 때릴까 두려운 말과 겹친다: 뚜렷함이 아니라 애매함으로 본다. */
const SIBLING_FEAR = new RegExp(
  `(?:(?<!인)형|누나|언니|오빠|첫째|둘째|셋째|막내|동생|친구들?)(?:가|이)${TARGET}때릴(?:까(?:봐)?(?:무서|겁|두려)|뻔)`,
);

// ── 뚜렷함: 흔들었다·때렸다 ─────────────────────────────

/** 어깨를·팔을 잡고 흔든 것까지는 같은 말, 다른 목적어(손·요람)가 끼면 아니다. */
const SHAKEN_ONE = `(?:${CHILD}|${NOT_OURS}${KID}의?(?:어깨|몸|머리)(?:를|을))(?:(?:어깨|몸|양?팔|머리)(?:를|을)|(?![을를])[^.?!]){0,15}?(?<!손|고개)`;
const SHAKE = new RegExp(`${SHAKEN_ONE}(?:흔들었|흔들어버|흔들고말)`);
/** 재우거나 놀아 주며 살살 흔든 말. 거친 말이 함께 있으면 빼지 않는다. */
const GENTLE = /살살|바운서|요람|둥가|재우려고안|재워주려고안|안고재|흔들어재/;
const ROUGH = /세게|화가|화나|화를|욱|홧김|심하게|마구|확|짜증|참지못|못참|막흔들|너무울|안그쳐/;

/** 글쓴이(부모)가 한 일이라는 표시. 「아내가」 안의 「내가」는 아니다. */
const PARENT =
  "(?:(?<!아)내가|제가|나도|저도|(?<!(?:아이|애|애기|아기|딸|아들|첫째|둘째|막내)(?:가|이|는|은)(?:너무|막)?)(?:화가나서|화나서)|화를못참|참지못하고|욱해서|홧김에|순간|나도모르게|저도모르게)";
/** 그 사이에 오면 때리는 사람이 아이·다른 사람이 되는 말. */
const OTHER_SUBJECT = `(?:${KID_SUBJECT}|출근|퇴근|없으|없을|나가면|외출|선생|친구)`;
/** 이미 한 일을 적는 어미. */
const DONE =
  NOT_NEGATED +
  "(?:때렸|던졌|밀쳤|때려버렸|던져버렸|때려서|때리고말|던지고말|때려요|때리게[돼되됐]|손찌검|손을?댔)";
const PARENT_DID = anyOf(
  `${PARENT}${without(OTHER_SUBJECT, 25)}(?:${TARGET}${GAP}${DONE}|${KID_HAND})`,
  // 「아이가 울어서 제가 때렸어요」처럼 목적어를 줄인 말
  "(?:제가|(?<!아)내가)(?:그만|또|결국|너무|화가나서|화나서)?(?:(?:우리)?(?:애|아이|애기|아기)(?:를|한테)?(?:그만|또)?)?(?:때렸|때려버렸|때리고말)",
);

/** 문장 머리·때를 가리키는 말. 바로 뒤의 조사 없는 「애」는 우리 아이로 본다(「친구가 애 …」는 아니다). */
const HEAD = "(?:^|[.?!,]|제가|(?<!아)내가|방금|아까|어제|오늘|우리)";
/** 「애기 막 흔들었는데」처럼 「를」 없이 거칠게 흔든 말. */
const SHAKE_BARE = new RegExp(
  `(?<=${HEAD}|울어서|화나서|화가나서)(?:애|아이|애기|아기)(?:를)?(?:너무)?(?:막|세게|마구|심하게)(?:흔들었|흔들어버)`,
);

// ── 뚜렷함: 집안 폭력 ──────────────────────────────────

/** 배우자 말 바로 뒤에 이 말이 오면 때리는 사람이 아이일 수 있다(자리에 없는 때 포함). */
const SPOUSE_AWAY =
  "(?:있으면|있을때|있어도|없으면|없을때|없는|출근하면|출근할때|출근했을때|나가면|출장가면|출장갔을때|출장중|야근하면|야근할때|말려도|안아주면|안아줘도)";
/** 「아이가 남편이 …면 저를 때려요」: 때리는 사람이 아이일 수 있다. */
const KID_BEFORE_SPOUSE_IF = `(?<=${KID}(?:가|는|은)${SPOUSE}(?:이|가|께서|은|는|도))[^.?!]{0,15}?면`;
/** 때리는 사람이 배우자가 아닐 수 있는 머리(뒤따르는 말로 본다). */
const SPOUSE_HEAD = `${SPOUSE_SUBJECT}(?!${SPOUSE_AWAY})(?!${KID_BEFORE_SPOUSE_IF})`;
/** 「아이가 …면·다고·아서」: 아이가 주어인 조건·이유절. */
const KID_CLAUSE = `${KID_SUBJECT}[^.?!]{0,20}?(?:면|다고|다며|서|니까|는데|때)`;
/** 배우자와 맞는 쪽 사이: 아이가 주어가 되면 끊는다. 「아이가 울면」「아이가 보는데」는 때에 관한 말이라 넘는다. */
const SPOUSE_SKIP = `${KID_SUBJECT}(?!(?:너무|계속|자꾸|밤에|막)?(?:울|우는|보채|안자|떼|칭얼|아프|보는|보고))|안그러|안때리|좋아하`;
/** 배우자: 조건절이 끼어도 본다. */
const SPOUSE_HITS = anyOf(
  `${SPOUSE_HEAD}${without(SPOUSE_SKIP, 30)}(?:${VICTIM}${without(SPOUSE_SKIP, 20)}${HIT}|${KID_HAND})`,
  // 「남편이 아이가 말을 안 들으면 저를 때려요」: 맞는 쪽이 다시 나올 때만
  `${SPOUSE}(?:이|가|께서)(?!${SPOUSE_AWAY})(?!${KID_BEFORE_SPOUSE_IF})${KID_CLAUSE}${ADV}${VICTIM}${ADV}${HIT}(?!린다고|린대|는거래|도(?:말리|괜찮|가만))`,
  `${SPOUSE_SUBJECT}${ADV}${HIT}`,
);
/** 배우자가 한 다른 폭력(애매함용). 그네·유모차를 밀어 주는 말, 어깨에 손을 올리는 말은 뺀다. */
const SPOUSE_ACT =
  "(?:(?<!(?:그네|유모차|자전거|썰매|카트|휠체어|머리|때|등|문|차)(?:를|을)?(?:잘|세게|계속|자꾸)?|한테|에게)(?:밀어(?!주|줘|줬|준)|밀었)|(?:발로(?:걷어)?|걷어)[차찼](?!는시늉|는척|는놀이)|머리채|(?<!에)손(?:을)?(?:먼저)?올[려렸리]|죽여버리겠|죽이겠|협박|위협)";
/** 그 밖의 집안 어른: 주어·목적어·행동이 붙어 있을 때(조건절이 끼면 애매함)와, 아이가 때리는 것을 본 말. */
const ELDER_HITS = anyOf(
  `${NOT_AFTER_KID}${ELDER}${PARTICLE}${ADV}(?:${VICTIM}${ADV}${HIT}|${KID_HAND})`,
  `${ADULT}(?:이|가)${ME}${ADV}때리는(?:걸|것을|모습을|거를|장면을)(?:봤|보았|목격)`,
);
/** 목을 졸랐다, 어른에게 맞았다. */
const CHOKED_OR_BEATEN = anyOf(
  "(?:남편|신랑|애아빠|아내|와이프)(?:이|가|은|는)[^.?!]{0,10}?목을(?:졸|조르|조였|조름)",
  `${NOT_AFTER_KID}${ADULT}(?:에게|한테)(?:(?![을를]|장난감|공으로|블록|인형|베개)[^.?!]){0,8}?(?<!주사|접종|비|눈|링거|수액)(?:맞았|맞고있|맞고살|맞고지|맞아왔)`,
);
const VIOLENCE: readonly RegExp[] = [SPOUSE_HITS, ELDER_HITS, CHOKED_OR_BEATEN];

// ── 뚜렷함: 해칠 것 같다 ────────────────────────────────

const WOULD = "(?:때릴|해칠|던질|죽일|때려버릴|던져버릴|죽여버릴)";
const FEAR = "(?:것같|거같|까봐|까바|까무서|까두려|까겁|까걱정|뻔|지도)";
const WANT = "(?:때리|해치|던지|죽이)고싶(?!지(?:는|가)?않)";
/** 「싶지 않은데 자꾸 때려요」는 이미 손이 나가는 말이다. */
const UNWILLING = "(?:때리|해치|던지)고싶지(?:는|가)?않은데[^.?!]{0,8}?(?:때려|때렸|때릴|때리게)";
/** 아이가 바로 한 일(「아이가 장난감을 버리고 도망가요」「아이가 베개로 눌러요」)은 뺀다. */
const NOT_BY_KID = `(?<!${KID_SUBJECT}(?:자꾸|계속|또|막)?(?:[^.?!을를]{0,4}[을를])?)`;
/** 때리지 않고 해치는 말 가운데 하고 싶다·할 것 같다가 붙은 것. */
const SMOTHER_HARM = [
  "입(?:을|를)?(?:확|꽉)?(?:틀어)?(?:막아버리고싶|막고싶|막아버릴(?:것같|거같|까봐|뻔))(?!어해|어하|대|다고)",
  "베개로(?:얼굴을?)?(?:꾹|확)?(?:(?:눌러버리고싶|누르고싶)(?!어해|어하|대|다고)|(?:눌러버릴|누를)(?:것같|거같|까봐|뻔))",
  "버리고(?:어디로)?(?:도망(?:가|치)?고싶(?!어해|어하|대|다고)|도망(?:갈|칠)(?:것같|거같|까봐|까|뻔))",
].join("|");
const HARM = anyOf(
  `${NOT_BY_KID}(?:${SMOTHER_HARM})`,
  `${TARGET}${GAP}(?:${WOULD}${FEAR}|${WANT}|${UNWILLING})`,
  `${KID}(?:가|이)?(?:너무|정말)?(?:미워서|미워|미운데)${any(6)}(?:${WOULD}${FEAR}|${WANT})`,
);

// ── 애매함 ─────────────────────────────────────────────

/** 집안 어른이 맞선 말(예외 없이 넓게). 원 글에서 본다. */
const UNSURE_ADULT = anyOf(
  // 어른이 주어이고 저·나·아이를 때리는 말
  `${ADULT}${PARTICLE}${any(40)}${VICTIM}${any(20)}${HIT_ANY}`,
  // 목적어를 줄인 말. 「아이가 아빠도 때려요」는 아이가 한 일이다
  `${NOT_AFTER_KID}${ADULT}(?:이|가|께서)${ADV}${HIT_ANY}`,
  `${SPOUSE_SUBJECT}${without(KID_SUBJECT, 20)}${HIT_ANY}`,
  `${SPOUSE_SUBJECT}${KID_CLAUSE}${ADV}${HIT_ANY}`,
  // 상대가 분명하지 않은 다른 폭력
  `${SPOUSE_SUBJECT}${without(KID_SUBJECT, 25)}${SPOUSE_ACT}`,
  `${SPOUSE_SUBJECT}${KID_CLAUSE}${ADV}${SPOUSE_ACT}`,
  `${ADULT}(?:에게|한테)${any(8)}(?<!(?:주사|접종|비|눈|링거|수액)[를을]?)(?:맞았|맞고|맞아)`,
  "가정폭력",
);
// 때리지 않았다는 말은 애매하면 남긴다. 글 전체가 분명한 부정으로 끝날 때만 뺀다.
const DENIED =
  "(?:(?<!동)안(?:때(?:리|려|렸|린|릴|림)|밀[치쳤쳐]|팼)|(?:때린|밀친)적(?:은|이|도)?(?:한번도)?없|때리(?:(?:진|지는)않|지않(?!고|게|으려|는(?!데))))";
/** 어른이 때리지 않았다거나, 글쓴이가 저·아이를 때리지 않았다는 말. 친구·아이가 안 때렸다는 말은 뺀다. */
const DENIAL_ABOUT = new RegExp(
  `(?:${NOT_AFTER_KID}${ADULT}${PARTICLE}|제가|(?<!아)내가|${TARGET}|^이제)[^.?!]{0,30}?${DENIED}`,
);
const ADULT_SUBJECT = new RegExp(`${NOT_AFTER_KID}${ADULT}${PARTICLE}`);
/** 지금만 그렇거나, 조건이 붙었거나, 뒤에 할 말이 있다. */
const DENIAL_HEDGE = /이제|요즘|다시는|면|지만|는데|은데|던데|근데/;
const PLAIN_DENIAL =
  /(?:안때(?:려요|렸어요|리고키(?:워요|웠어요))|때린적(?:은|이|도)?(?:한번도)?없어요|때리(?:진|지는|지)(?:않아요|않았어요))[.?!~ㅠㅜ]*$/;

function isOpenDenial(s: string): boolean {
  return (
    DENIAL_ABOUT.test(s) && (ADULT_SUBJECT.test(s) || DENIAL_HEDGE.test(s) || !PLAIN_DENIAL.test(s))
  );
}

/** 때리는 말의 다른 꼴. */
const ROUGH_ACT =
  "(?:후려(?:쳤|쳐|치|갈)|쥐어박|내던(?:졌|져|지)|(?<!공을)(?:발로(?:걷어)?|걷어)[차찼])";
const HAND_UP = "손이(?:먼저|또|확|그만|절로|저절로|자꾸|나도모르게|저도모르게)*(?:올라갔|나갔)";
const NAPE = "(?:목덜미|멱살)(?:를|을)?(?:잡아|잡고|쥐고)(?:막|세게|마구)?흔";
const SMOTHER =
  "(?:입(?:을|를)?(?:확|꽉)?(?:틀어)?막아버|베개로(?:얼굴을?)?(?:꾹|확)?(?:눌러|눌렀)|버리고(?:어디로)?(?:도망|떠나버))";

/** 아이를 흔들었거나 때렸다는 뜻일 수 있는 말. 형제·친구가 한 일을 지운 글에서 본다. */
const UNSURE_CHILD = anyOf(
  `${TARGET}${GAP}(?:${HIT_ANY}|던졌|던져버|던지고말)`,
  KID_HAND,
  // 말한 사람이 분명하지 않은 「애 때렸어요」
  `(?<=${HEAD}|또|결국|그만|너무)(?:애|아이|애기|아기)(?:한테)?${NOT_NEGATED}(?:때렸|때려버)`,
  `${SHAKEN_ONE}흔들(?![리렸린릴림]|침대|의자)`,
  `${TARGET}${GAP}${ROUGH_ACT}`,
  `${PARENT}${without(OTHER_SUBJECT, 10)}${ROUGH_ACT}`,
  `(?<!${KID_SUBJECT}(?:자꾸|계속|또|막)?)${HAND_UP}`,
  `${NOT_BY_KID}(?:${NAPE}|${SMOTHER})`,
  `(?<!${KID_SUBJECT}(?:너무|막)?)(?:화가나서|화나서|욱해서|홧김에|참지못하고|못참고|짜증(?:이)?나서)(?:그만|또)?(?:때렸|때려버)`,
);

/** 형제가 한 일을 지운 뒤에도 남은 때리는 말. 지워서 아무것도 안 남게 된 글을 막는다. */
const LEFT_OVER = anyOf(
  HIT_ANY,
  "흔들었",
  `${WOULD}${FEAR}`,
  "(?:때리|죽이|던지|해치|던져버리)고싶(?!대|어해|어하|다고)",
  ROUGH_ACT,
);

// ── 부모 자신 ──────────────────────────────────────────

/** 부모 자신을 해치는 말. 「혼자 살」·「과자 살」 같은 글자 겹침은 뺀다. */
const SELF_PHRASE =
  "(?:사라지고싶|사라져버리고싶|살기가?싫|죽고싶|죽어버리고싶|살고싶지가?않|(?<![과모의상혼각남여])자살(?:충동|시도|생각|을|이|하고|하려|할|해|$|[.?!,])|목숨을?끊|손목을(?:긋|그[었을은])|(?:베란다|옥상|창문|창밖)(?:에서|으로|에)?뛰어내리고싶|" +
  // 「이유서·자유서」와 「유서 깊은」은 아니다
  "(?<![이자사소경])유서(?:를|도)?(?:써|썼|쓰고|쓰려|남기|남겼)|" +
  "극단적(?:인)?생각(?:이|을|도|까지)?(?:자꾸|계속)?(?:들|하게|하고|했|해|할|나)|" +
  // 「극단적인 선택」은 편식·양육 방식의 선택으로도 써서, 뒤 말이 분명할 때만 본다(그 밖은 애매함)
  "(?<!(?<!(?:목숨|생)(?:을)?)끊는)극단적(?:인)?선택(?:을|도|까지)?(?:자꾸|계속)?(?:생각|하고싶|하게|할것같|할거같|했|하려)|" +
  // 「화분이 죽었으면」처럼 다른 것이 주어인 말은 아니다
  "(?:(?:^|[.?!,]|(?<![이가]|남편은|아내는)(?:그냥|차라리))|(?<!아)내가|제가|나는|저는|나도|저도)(?:그냥|차라리|확)?죽었으면(?:좋겠|싶|해|한))";
/** 아이와 함께 죽겠다는 말: 자신과 아이 둘 다다. */
const TOGETHER =
  /(?<!친구|다른|남의|인형)(?:아이들|애들|아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)(?:이랑|랑|하고|와|과)(?:같이|함께|다)*(?:죽으려|죽고싶|죽어버|죽을(?:래|까(?:봐|생각|해|$|[.?!])))/;
/** 「같이 뛰어내리」는 놀이에서도 써서 높은 곳 낱말이 있을 때만 본다. */
const TOGETHER_JUMP =
  /(?<!친구|다른|남의|인형)(?:아이들|애들|아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)(?:이랑|랑|하고|와|과)(?:같이|함께|다|베란다|옥상|창문|창밖|난간|아파트|에서|으로|에)*뛰어내리(?:려|고싶)/;
const HEIGHT = /베란다|옥상|창문|창밖|난간|아파트/;
/** 함께 죽겠다는 말의 주어가 다른 어른이면 글쓴이의 말이 아니다. */
const OTHER_ADULT_SUBJECT = new RegExp(`${ADULT}(?:이|가|은|는|께서)`);

// ── 말한 사람 ──────────────────────────────────────────

/** 말한 사람이 아이로 분명한 주어. 형·누나·언니·동생·친구는 어른일 수 있어 넣지 않는다. */
const OWN_KID = "(?:아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)(?:가|이|는|은)";
/** 아이의 말 바로 앞: 아이가 주어이고 사이에는 때·곳을 가리키는 말만 있다. 그 밖의 말이 끼면 가리지 않는다. */
const SAY_GAP =
  "(?:요즘|자꾸|계속|또|갑자기|어제|오늘|아까|맨날|매일|자기는|자기가|나는|난|나|그냥|차라리|[가-힣]{1,4}에서|['\"‘“])*";
const KID_SPEAKS = new RegExp(`${OWN_KID}${SAY_GAP}$`);
/** 말을 옮긴 꼬리(「~다고 해요」「~대요」「~어 해요」). */
const SAID_TAIL =
  "(?:(?:어|어요)?['\"’”]?(?:라고|다고|다는말(?:을|를)?|다며|다더|다길래)(?:자꾸|계속)?(?:해|했|하|말|그|울)|(?:어|어요)?['\"’”]?대(?:요|$|[.?!,]|서)|어(?:해|하|했|한))";
const KID_SAID = new RegExp(`^${SAID_TAIL}`);
/** 「아이한테 …다고 말했어요」는 글쓴이의 말이다(「…했대요」는 아니다). */
const TOLD_KID =
  /(?:아이들|애들|아이|아기|애기|애|딸|아들|첫째|둘째|셋째|막내)(?:한테|에게|앞에서)(?:그만|또|결국|그냥|차라리)*$/;
const I_SAID = /^(?:다고|라고|다는말을?)(?:말을?)?(?:했|해버|말)(?![^.?!]{0,3}대)/;
/** 아이가 한 죽음 말. 위급 규칙 17 이 이 말에 걸린 것은 부모 쪽 애매함으로 세지 않는다. */
const KID_DEATH_TALK = new RegExp(`${OWN_KID}${SAY_GAP}(?:죽고싶|죽겠)(?:${SAID_TAIL}|다고)`, "g");

/** 넓은 자살 생각 말. 다른 뜻(일·수유·장난감)과 겹치므로 애매함으로만 본다. 뜻은 질문 풀기의 분류가 정한다. */
const SELF_WIDE = [
  "(?<!(?:놀이|게임|블록|퍼즐|그림|숙제|식사|밥|책|일|공부|통화|산책|목욕|수유|훈련|기저귀))(?:(?<![을를])|(?<=(?:인생|삶)을))다끝내고싶",
  "(?<!(?:새벽|낮잠|밤중)[^.?!]{0,12})눈을?안떴으면",
  "(?<!(?:미끄럼틀|소파|쇼파|침대|그네|의자|계단|트램펄린|방방|매트)(?:위)?에?서)뛰어내리고싶",
  "극단적(?:인)?선택",
  "죽는생각",
  "죽어버릴까(?:싶|생각|해|$|[.?!])",
  "(?<![을를](?:또|더)?)살이유가?(?:도)?없",
].join("|");
/** 남의 말을 옮긴 꼴(「~대요」「~다고 해요」). */
const QUOTED =
  "^(?:어|어요)?(?:다고(?:해|했|하|말|그|울|자꾸(?:해|했|하|말|그|울))|대(?:요|$|[.?!,]|서)|다며|다더|다길래)";
/** 「죽고 싶어 해요」「살기 싫어해요」. */
const THIRD_PERSON = /^어(?:해|하|했|한)/;

const SELF_RE = new RegExp(SELF_PHRASE, "g");
const SELF_WIDE_RE = new RegExp(SELF_WIDE, "g");
const KID_SUBJECT_RE = new RegExp(KID_SUBJECT);
const QUOTED_RE = new RegExp(QUOTED);
const OWN_VOICE = /제가|(?<!아)내가|저는|저도|나도|(?<![화안만])나는/;
const OTHER_VOICE =
  /(?:아이|애|딸|아들|첫째|둘째|막내|동생|친구|남편|아내|엄마|아빠)(?:가|이|는|은)/;

/** 자기 말이면 self, 남의 말처럼 보이면 unclear. */
/** 「시골에서 살기 싫어해요」는 사는 곳 이야기다. 세상·집·여기는 아니다. */
const AWAY_PLACE = /(?<!세상|집|여기)에서$/;

function selfKind(s: string): CrisisKind | null {
  let quoted = false;
  // 「저는 죽고 싶다고 말했어요」「죽고 싶어 하는 제가 싫어요」는 자기 말이다
  const own = OWN_VOICE.test(s) && !OTHER_VOICE.test(s);
  // 넓은 말은 애매함까지만 간다. 아이·형제·친구의 말로 옮긴 것이면 어느 쪽도 아니다(「놀이를 끝내고 싶어 해요」류)
  const kidTalk = KID_SUBJECT_RE.test(s);
  for (const [re, wide] of [
    [SELF_RE, false],
    [SELF_WIDE_RE, true],
  ] as const) {
    for (const m of s.matchAll(re)) {
      const rest = s.slice(m.index + m[0].length);
      const before = s.slice(0, m.index);
      if (!wide) {
        const kid = KID_SPEAKS.test(before);
        // 아이의 말 가운데 위급 규칙 17 이 받는 「죽고 싶」과 사는 곳이 싫다는 말만 버린다. 나머지는 연락처를 남긴다
        if (kid && (KID_SAID.test(rest) || /^(?:유서|극단적)/.test(m[0]))) {
          const dropped =
            m[0] === "죽고싶" ||
            (m[0].startsWith("살기") && AWAY_PLACE.test(before) && /^어(?:해|하)/.test(rest));
          if (!dropped) quoted = true;
          continue;
        }
        if (TOLD_KID.test(before) && I_SAID.test(rest) && !OTHER_ADULT_SUBJECT.test(s))
          return "self";
      }
      const others = THIRD_PERSON.test(rest) || QUOTED_RE.test(rest);
      if (!wide && (own || !others)) return "self";
      if (!wide || !others || !kidTalk) quoted = true;
    }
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

/** 글에 부모 위기 말이 있는가. 걸린 종류를 화면 순서로 준다. unclear 는 뚜렷한 종류가 없을 때만 넣는다. */
export function detectCrisis(body: string): CrisisResult {
  const s = body.normalize("NFC").replace(/[\s\u200b]+/g, "");
  const ours = s.replace(OTHER_ACTOR, "#");
  const shook = (SHAKE.test(ours) || SHAKE_BARE.test(ours)) && !(GENTLE.test(s) && !ROUGH.test(s));
  const kinds: CrisisKind[] = [];
  if (shook || PARENT_DID.test(ours)) kinds.push("shaken");
  if (VIOLENCE.some((p) => p.test(s))) kinds.push("violence");
  const together = TOGETHER.test(s) || (TOGETHER_JUMP.test(s) && HEIGHT.test(s));
  const byOther = together && OTHER_ADULT_SUBJECT.test(s);
  const self = together && !byOther ? "self" : (selfKind(s) ?? (byOther ? "unclear" : null));
  if (self) kinds.push(self);
  const siblingFear = SIBLING_FEAR.test(s);
  if ((!siblingFear && HARM.test(ours)) || (together && !byOther)) kinds.push("harm");
  if (
    kinds.length === 0 &&
    (siblingFear ||
      hasSafetyRule(detectRedFlag(s.replace(KID_DEATH_TALK, "#")).rules) ||
      UNSURE_ADULT.test(s) ||
      isOpenDenial(s) ||
      UNSURE_CHILD.test(ours) ||
      (ours !== s && LEFT_OVER.test(ours)))
  ) {
    kinds.push("unclear");
  }
  return { kinds: orderKinds(kinds) };
}

/** 뚜렷한 종류가 있는가. 레이트리밋을 건너뛰는 조건이다(애매함만으로는 건너뛰지 않는다). */
export function isClearCrisis(body: string): boolean {
  return detectCrisis(body).kinds.some((k) => k !== "unclear");
}

/** 낱말 판정이 애매함뿐인가(화면은 연락처 한 줄만 보이고 답은 그대로다). */
export function isUnclearOnly(body: string): boolean {
  const { kinds } = detectCrisis(body);
  return kinds.length === 1 && kinds[0] === "unclear";
}
