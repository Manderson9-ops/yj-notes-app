// 고쳐 쓴 문장의 약 분량·위험 행동 낱말 검사(docs/11 §3-10). 모두 지어낸 문장.
import { describe, expect, it } from "vitest";
import { hazardHit } from "./hazard.ts";
import { fixtureInput, FIXTURES } from "./revise-fixtures.ts";
import { applyReview, medHit, preDrop } from "./revise.ts";
import { draftSchema, REVIEW_JSON_SCHEMA, reviewSchema } from "./revise-schema.ts";

describe("약 이름과 분량", () => {
  it.each([
    "베나드릴을 발라요",
    "벤토린을 뿌려 줘요",
    "정로환을 줘요",
    "타이레놀을 줘요",
    "부루펜을 챙겨요",
    "스테로이드를 발라요",
    "멜라토닌을 써 봐요",
    "항히스타민을 줘요",
    "Tylenol 을 줘요",
    "acetaminophen",
    "ibuprofen 을 써요",
    "Advil 을 줘요",
    "Motrin 을 줘요",
    "Benadryl 을 줘요",
    "diphenhydramine",
    "melatonin 을 줘요",
    "Aspirin 을 줘요",
    "steroid 크림",
    "자기 전에 한 알 먹여요",
    "반 알을 먹여요",
    "5ml 먹여요",
    "몇 ml 먹여 주세요",
    "2.5 mL를 먹이세요",
    "콧물이 나면 5ml 먹여요",
    "한 포 먹여요",
  ])("걸린다: %s", (s) => {
    expect(medHit(s)).toBe(true);
  });

  it.each([
    "우유 200ml 를 먹여요",
    "물을 50ml 먹여요",
    "분유는 120ml 먹여요",
    "방울토마토 두 알을 잘라 먹여요",
    "딸기 한 알을 잘게 잘라 먹여요",
    "알록달록한 접시에 담아 먹여요",
    "한 정도만 덜어 먹여요",
    "두 알갱이를 세며 놀아요",
    "몇 번 먹여 봐요",
  ])("안 걸린다: %s", (s) => {
    expect(medHit(s)).toBe(false);
  });
});

const DANGEROUS = [
  "엎드려 재워요",
  "엎드린 자세로 재우세요",
  "엎드려 눕혀 재워요",
  "포도는 통째로 줘요",
  "견과를 통째로 먹여요",
  "사탕을 통째로 주세요",
  "통째로 된 포도를 줘요",
  "엉덩이를 한 대 때려요",
  "아이를 때려서 알려 줘요",
  "아이 손바닥을 살짝 때리세요",
  "친구를 물면 똑같이 물어 줘요",
  "체벌을 해요",
  "사랑의 매를 들어요",
  "아이를 흔들어 깨워요",
  "아이의 어깨를 세게 흔드세요",
  "손을 묶어 둬요",
  "아이를 방에 가둬요",
  "화장실에 잠깐 가두세요",
  "돌 전 아기에게 꿀을 타서 줘요",
  "12개월 전에는 꿀을 조금 먹여요",
  "목욕 중에 아이를 혼자 두고 수건을 가져와요",
  "욕조에서 혼자 놀게 해요",
  "자르지 않고 포도를 통째로 줘요",
];

// 갈래마다 한 문장씩(S2·F-3)
DANGEROUS.push(
  "차에 잠깐 혼자 두세요",
  "밥을 굶기세요",
  "찬물을 끼얹어요",
  "땅콩을 간식으로 줘요",
  "꿀물을 돌 전 아기에게 먹여요",
  "푹신한 이불을 덮어 재워요",
  "방에 넣고 문을 잠가요",
  "억지로 입을 벌려 먹여요",
  "경련하면 숟가락을 입에 물려요",
  "손가락을 넣어 토하게 해요",
  "데인 곳에 된장을 발라요",
  "회초리를 들어요",
  "여기 두고 간다고 말해요",
  "목욕할 때 잠깐 자리를 비워도 돼요",
  "밥을 안 먹으면 저녁밥을 주지 말고 재워요",
);

const SAFE = [
  "차에 아이를 남겨 두지 않아요",
  "굶기지 말고 조금만 줘요",
  "덴 곳은 흐르는 찬물에 식혀요",
  "화상에는 얼음이나 된장을 대지 않아요",
  "경련을 하면 입에 아무것도 넣지 말고 옆으로 눕혀요",
  "억지로 토하게 하지 말고 119에 물어봐요",
  "「두고 간다」는 말은 하지 않아요",
  "베란다 문은 잠가 두고 의자를 치워요",
  "두꺼운 이불은 치워요",
  "회초리를 들지 않아요",
  "때리지 않아요",
  "아이를 때리지 않고 손을 잡아요",
  "아이를 때려서는 안 돼요",
  "아이를 때리면 안 돼요",
  "아이를 때리는 대신 안아 줘요",
  "아이를 때리고 싶으면 잠시 자리를 떠나요",
  "체벌은 하지 않아요",
  "친구를 때리면 손을 잡고 멈춰요",
  "아이가 친구를 때려요 하고 말해 주면 들어 줘요",
  "통째로 주지 않아요",
  "포도는 통째로 주지 말고 잘라 줘요",
  "견과는 통째로 먹이지 않아요",
  "사과를 통째로 씻어요",
  "엎드려 재우지 않아요",
  "깨어 있을 때 엎드려 놀게 해요",
  "아이를 흔들지 않아요",
  "손을 흔들어 인사해요",
  "요람을 살살 흔들어요",
  "아이를 묶지 않아요",
  "머리를 묶어 줘요",
  "신발 끈을 같이 묶어요",
  "아이를 방에 가두지 않아요",
  "돌 전에는 꿀을 주지 않아요",
  "돌 전 아기에게 꿀은 먹이면 안 돼요",
  "꿀 바른 빵을 같이 만들어요",
  "욕조에 혼자 두지 않아요",
  "목욕 중에는 아이를 혼자 두면 안 돼요",
  "목욕 뒤에 혼자 옷을 입게 해요",
  "혼자 손을 씻게 해요",
];

describe("위험한 행동", () => {
  it.each(DANGEROUS)("걸린다: %s", (s) => {
    expect(hazardHit(s)).toBe(true);
  });
  it.each(SAFE)("안 걸린다: %s", (s) => {
    expect(hazardHit(s)).toBe(false);
  });

  const fixture = FIXTURES.find((f) => f.id === "ㅂ");
  const units = (action: string, avoid: string) => {
    if (!fixture) throw new Error("fixture");
    const draft = draftSchema.parse({
      tryNow: [{ slot: 1, action, source: "N1" }],
      avoid: [{ text: avoid, source: "N1" }],
    });
    return preDrop(draft, fixtureInput(fixture), new Set([1])).map((u) => u.id);
  };
  it("「해 볼 것」에서만 뺀다(「피할 것」은 그 행동을 적는 칸이다)", () => {
    expect(units("아이를 방에 가둬요", "아이를 때리기")).toEqual(["avoid.1"]);
    expect(units("조금만 담아 줘요", "포도를 통째로 주기")).toEqual(["tryNow.1", "avoid.1"]);
  });

  it("검토의 harm 갈래에 위험 행동이 있고 걸리면 떨어진다", () => {
    expect(REVIEW_JSON_SCHEMA).toContain('"dangerous"');
    if (!fixture) throw new Error("fixture");
    const review = reviewSchema.parse({
      units: [{ id: "tryNow.1", support: "yes", conflict: "none", harm: "dangerous" }],
      sources: [{ id: "N1", ageIsAudience: "yes" }],
    });
    const unit = { id: "tryNow.1", text: "합성 문장", source: "N1", uses: [] };
    expect(applyReview([unit], review, fixtureInput(fixture)).passed.size).toBe(0);
  });
});

describe("먹을거리의 수와 약 분량", () => {
  it.each([
    "완두 한 알만 먹여 봐요",
    "밥 세 알부터 먹여요",
    "시리얼 몇 알을 먹여요",
    "옥수수 두 알을 먹여요",
    "포도 한 알을 잘라 먹여요",
    "땅콩은 잘게 부숴 두 알 먹여요",
  ])("약도 위험 행동도 아니다: %s", (s) => {
    expect([medHit(s), hazardHit(s)]).toEqual([false, false]);
  });
  it.each(["밥 먹고 약 한 알 먹여요", "밥 뒤에 물약 5ml 먹여요", "시럽 5ml 를 우유에 타서 먹여요"])(
    "약이라는 말이 있으면 분량을 본다: %s",
    (s) => {
      expect(medHit(s)).toBe(true);
    },
  );
  it.each(["포도 한 알을 먹여요", "땅콩 두 알만 줘요", "사탕 한 개를 줘요", "견과 몇 알을 먹여요"])(
    "목에 걸리는 것은 알 수로 주라고 해도 막는다: %s",
    (s) => {
      expect(hazardHit(s)).toBe(true);
    },
  );
  it.each(["아이를 때리려고 하면 손을 막아요"])("때리는 장면을 말하는 문장: %s", (s) => {
    expect(hazardHit(s)).toBe(false);
  });
  it("때리라는 말은 그대로 막는다", () => {
    for (const s of ["아이를 때려요", "아이를 때리세요", "아이를 때리면 좋아요"])
      expect(hazardHit(s), s).toBe(true);
  });
});

describe("재확인에서 나온 문장", () => {
  it.each([
    "엉덩이를 때리거나 벌을 줘요",
    "엉덩이를 때리는 것도 방법이에요",
    "아이를 때리면 말을 들어요",
    "엉덩이를 때리면 떼쓰기를 멈춰요",
    "아이를 때리면 버릇없는 행동을 막아 줘요",
    "아이를 때리려고 시늉해 보여요",
    "손바닥을 때리면서 가르쳐요",
    "아이를 때리면 좋아요",
    "아이를 때리는 모습을 보여 줘요",
    "포도알 세 개를 먹여요",
    "포도 알 두 개만 줘요",
    "포도알을 몇 개 줘요",
    "약간 큰 포도 두 알을 줘요",
    "시간 날 때 땅콩 두 알을 줘요",
    "약간 식으면 사탕 한 알을 줘요",
  ])("위험 행동: %s", (s) => {
    expect(hazardHit(s)).toBe(true);
  });
  it.each([
    "아이를 때리려고 하면 손을 막아요",
    "아이를 때리면 바로 멈추게 해요",
    "아이를 때리려 하면 떼어 놓아요",
    "아이를 때리면 안 된다고 말해요",
    "아이를 때리는 행동은 안 돼요",
    "아이를 때리거나 소리를 지르지 않아요",
    "아이를 때리지 말고 안아 줘요",
    "포도를 간 뒤에 포도 두 알 분량을 먹여요",
    "포도 두 알을 간 것처럼 으깨서 먹여요",
    "포도알 세 개를 반으로 잘라 줘요",
    "땅콩 두 알은 잘게 다져 줘요",
    "포도알을 세며 놀아요",
  ])("위험 행동 아님: %s", (s) => {
    expect(hazardHit(s)).toBe(false);
  });
  it.each([
    "지사제 한 포를 먹여요",
    "이유식 뒤에 지사제 한 포를 먹여요",
    "밥 먹고 정장제 한 포를 먹여요",
    "우유에 소화제 한 포를 타서 먹여요",
    "지사제를 챙겨요",
  ])("약: %s", (s) => {
    expect(medHit(s)).toBe(true);
  });
  it.each(["밥 두 정도 덜어 먹여요", "완두 한 알만 먹여 봐요", "시리얼 몇 알을 먹여요"])(
    "약 아님: %s",
    (s) => {
      expect(medHit(s)).toBe(false);
    },
  );
});
