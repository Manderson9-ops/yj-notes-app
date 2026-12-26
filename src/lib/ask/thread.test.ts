// 대화(T-Q5) 순수 계산 시험: 조회 간격 세 갈래 · 입력 잠금 종류 · 카드 갱신 전후 단계 · 새 질문 초안. 합성 자료만.
import { describe, expect, it } from "vitest";
import { detailPollMs, POLL_IDLE_MS, POLL_MS, POLL_OFFLINE_MS, type AskDetail } from "./api";
import { previewAnswer } from "../../pages/previewAnswer";
import { cardChangeLine, turnCountLine } from "./format";
import {
  cardChange,
  currentNo,
  cardLimitReached,
  continueDraft,
  compareCards,
  hasRedCardFailed,
  isUrgent,
  lockKind,
  threadItems,
  turnLimitReached,
  versionSeen,
} from "./thread";

type Turn = AskDetail["turns"][number];
const turn = (over: Partial<Turn> = {}): Turn => ({
  id: 1,
  seq: 1,
  kind: "followup",
  askedBy: "엄마",
  body: "합성 질문",
  reaskReason: null,
  redFlag: false,
  status: "done",
  reply: null,
  reviewScore: null,
  cardStatus: "none",
  cardNote: null,
  cardVersion: null,
  createdAt: "2020-01-15T03:00:00.000Z",
  repliedAt: null,
  ...over,
});

describe("detailPollMs — 조회 간격 세 갈래(+ 첫 질문 경로)", () => {
  it("자료 요청이 대기·진행 중이면 5초 조회(집 PC 상태와 무관)", () => {
    for (const status of ["waiting", "working"] as const) {
      const research = { request: { status } } as NonNullable<AskDetail["research"]>;
      expect(
        detailPollMs({ status: "done", threadActive: false, workerOnline: false, research }),
      ).toBe(POLL_MS);
    }
  });
  it("활성 턴 + 집 PC 켜짐 → 5초(POLL_MS)", () => {
    expect(detailPollMs({ status: "done", threadActive: true, workerOnline: true })).toBe(POLL_MS);
    expect(POLL_MS).toBe(5000);
  });
  it("활성 턴 + 집 PC 꺼짐 → 30초(POLL_OFFLINE_MS)", () => {
    expect(detailPollMs({ status: "done", threadActive: true, workerOnline: false })).toBe(
      POLL_OFFLINE_MS,
    );
    expect(POLL_OFFLINE_MS).toBe(30_000);
  });
  it("끝났고(done) 활성 턴 없음 → 60초(POLL_IDLE_MS), 집 PC 켜짐 여부와 무관", () => {
    expect(detailPollMs({ status: "done", threadActive: false, workerOnline: true })).toBe(
      POLL_IDLE_MS,
    );
    expect(detailPollMs({ status: "done", threadActive: false, workerOnline: false })).toBe(
      POLL_IDLE_MS,
    );
    expect(POLL_IDLE_MS).toBe(60_000);
  });
  it("그 밖은 멈춤: 실패한 질문(활성 턴 없음)", () => {
    expect(detailPollMs({ status: "failed", threadActive: false, workerOnline: true })).toBe(false);
  });
  it("질문이 아직 끝나지 않았으면(pending~reviewing) 지금처럼 5초 — 집 PC 꺼짐이어도 30초로 늘리지 않는다", () => {
    for (const status of ["pending", "claimed", "answering", "reviewing"] as const) {
      expect(detailPollMs({ status, threadActive: false, workerOnline: true })).toBe(POLL_MS);
      expect(detailPollMs({ status, threadActive: false, workerOnline: false })).toBe(POLL_MS);
    }
  });
  it("아직 응답이 없으면(첫 조회 전) 5초", () => {
    expect(detailPollMs(undefined)).toBe(POLL_MS);
  });
});

describe("lockKind — 입력 잠금", () => {
  const d = (turns: Turn[], threadActive = false) => ({
    turns,
    threadActive,
    status: "done" as const,
    turnsUsed: 0,
  });
  it("활성 턴 없음 → 잠금 없음", () => {
    expect(lockKind(d([turn()]))).toBeNull();
    expect(lockKind(d([]))).toBeNull();
  });
  it("짧은 답 단계(pending~reviewing) → reply", () => {
    for (const status of ["pending", "claimed", "answering", "reviewing"] as const)
      expect(lockKind(d([turn({ status })]))).toBe("reply");
  });
  it("짧은 답은 끝났고 카드 단계가 도는 중 → card", () => {
    expect(lockKind(d([turn({ status: "done", cardStatus: "pending" })]))).toBe("card");
  });
  it("실패한 턴·카드 failed 는 잠그지 않는다", () => {
    expect(lockKind(d([turn({ status: "failed" })]))).toBeNull();
    expect(lockKind(d([turn({ cardStatus: "failed" })]))).toBeNull();
  });
  it("서버가 threadActive 를 켰는데 목록에서 이유를 못 찾으면 reply", () => {
    expect(lockKind(d([], true))).toBe("reply");
  });
});

describe("lockKind — 네 가지와 우선순위", () => {
  const base = { turns: [] as Turn[], threadActive: false, status: "done" as const, turnsUsed: 0 };
  it("첫 답이 아직이면 first(다른 잠금보다 앞)", () => {
    expect(lockKind({ ...base, status: "pending", threadActive: true, turnsUsed: 10 })).toBe(
      "first",
    );
  });
  it("열 번을 다 썼으면 limit", () => {
    expect(lockKind({ ...base, turnsUsed: 10 })).toBe("limit");
  });
  it("reply·card 는 limit 보다 앞", () => {
    expect(lockKind({ ...base, turns: [turn({ status: "pending" })], turnsUsed: 10 })).toBe(
      "reply",
    );
    expect(lockKind({ ...base, turns: [turn({ cardStatus: "pending" })], turnsUsed: 10 })).toBe(
      "card",
    );
  });
});

describe("isUrgent — 위급 예외", () => {
  const base = { redFlag: false, redLock: false, turns: [] as Turn[] };
  it("redFlag·redLock·위급 카드 실패 중 하나면 위급", () => {
    expect(isUrgent(base)).toBe(false);
    expect(isUrgent({ ...base, redFlag: true })).toBe(true);
    expect(isUrgent({ ...base, redLock: true })).toBe(true);
    expect(isUrgent({ ...base, turns: [turn({ redFlag: true, cardStatus: "failed" })] })).toBe(
      true,
    );
  });
});

describe("threadItems — 카드 놓는 자리", () => {
  const answer = previewAnswer(5, "예시");
  const detail = (over: Partial<AskDetail>): AskDetail =>
    ({
      question: {
        id: 1,
        askedBy: "엄마",
        body: "합성 질문",
        createdAt: "2020-01-15T02:00:00.000Z",
      },
      status: "done",
      redFlag: false,
      redLock: false,
      answer: { level: 5, answer, createdAt: "2020-01-15T05:00:00.000Z", reviewScore: null },
      history: [],
      turns: [],
      threadActive: false,
      workerOnline: true,
      workerSeenAt: null,
      cardUpdates: { used: 0, max: 3 },
      turnsUsed: 0,
      originQuestionId: null,
      research: null,
      votes: [],
      feedback: [],
      ...over,
    }) as unknown as AskDetail;
  const kinds = (d: AskDetail) => threadItems(d).map((i) => i.kind);
  it("답이 하나면 질문 다음에 카드 한 장", () => {
    expect(kinds(detail({}))).toContain("card");
    expect(threadItems(detail({})).filter((i) => i.kind === "card")).toHaveLength(1);
  });
  it("이력 3개 + 지금 답이면 카드는 4장, 번호가 겹치지 않는다", () => {
    const history = [1, 2, 3].map((v) => ({
      version: v,
      level: 5,
      createdAt: "2020-01-15T03:00:00.000Z",
      answer,
    }));
    const cards = threadItems(detail({ history })).filter((i) => i.kind === "card");
    expect(cards.map((c) => c.card.no)).toEqual([1, 2, 3, 4]);
  });
  it("cardVersion 이 없는 옛 다시 답변 턴은 최근 완료 턴 뒤에 카드가 붙는다", () => {
    const history = [{ version: 1, level: 5, createdAt: "2020-01-15T03:00:00.000Z", answer }];
    const items = threadItems(
      detail({ history, turns: [turn({ kind: "reask", cardStatus: "done", cardVersion: null })] }),
    );
    const k = items.map((i) => i.kind);
    expect(k.filter((x) => x === "card")).toHaveLength(2);
    expect(k.indexOf("turn")).toBeLessThan(k.lastIndexOf("card"));
  });
  it("비교: 새 줄만 isNew", () => {
    const prev = { no: 1, level: 5, answer, createdAt: "", current: false, reviewScore: null };
    const cur = {
      ...prev,
      no: 2,
      level: 7,
      current: true,
      answer: { ...answer, tryNow: [...answer.tryNow, { action: "새 줄", basis: "일반 권고" }] },
    };
    const c = compareCards(prev, cur);
    expect(c?.from).toBe(5);
    expect(c?.to).toBe(7);
    expect(c?.after.filter((a) => a.isNew)).toHaveLength(1);
  });
});

describe("한도·위급 실패", () => {
  it("후속 10번이면 한도", () => {
    expect(turnLimitReached({ turnsUsed: 9 })).toBe(false);
    expect(turnLimitReached({ turnsUsed: 10 })).toBe(true);
  });
  it("카드 갱신 3/3 이면 한도", () => {
    expect(cardLimitReached({ cardUpdates: { used: 2, max: 3 } })).toBe(false);
    expect(cardLimitReached({ cardUpdates: { used: 3, max: 3 } })).toBe(true);
  });
  it("위급 턴의 카드가 failed 일 때만 위급 실패", () => {
    expect(hasRedCardFailed({ turns: [turn({ cardStatus: "failed" })] })).toBe(false);
    expect(hasRedCardFailed({ turns: [turn({ redFlag: true, cardStatus: "pending" })] })).toBe(
      false,
    );
    expect(hasRedCardFailed({ turns: [turn({ redFlag: true, cardStatus: "failed" })] })).toBe(true);
  });
});

describe("cardChange — 「카드가 새로 정리됐어요(단계 N → M)」", () => {
  const answer = (level: number | null) => ({
    level,
    createdAt: "x",
    totalMs: 1,
    answer: { level: level ?? 1 } as AskDetail["history"][number]["answer"],
  });
  const hist = (version: number, level: number | null) => ({
    version,
    level,
    createdAt: "x",
    answer: { level: level ?? 1 } as AskDetail["history"][number]["answer"],
  });

  it("가장 최근 갱신: 이력의 마지막 단계 → 지금 단계", () => {
    const t = turn({ id: 5, cardStatus: "done", cardVersion: 2 });
    const d = { history: [hist(1, 5)], answer: answer(7), turns: [t] };
    expect(cardChange(d, t)).toEqual({ from: 5, to: 7 });
  });
  it("카드 번호로 앞뒤 카드를 찾는다(여러 번 갱신된 질문의 옛 턴)", () => {
    const t2 = turn({ id: 2, cardStatus: "done", cardVersion: 2 });
    const t3 = turn({ id: 3, cardStatus: "done", cardVersion: 3 });
    const d = { history: [hist(1, 5), hist(2, 7)], answer: answer(6), turns: [t2, t3] };
    expect(cardChange(d, t2)).toEqual({ from: 5, to: 7 });
    expect(cardChange(d, t3)).toEqual({ from: 7, to: 6 });
  });
  it("카드 번호가 없으면 가장 최근 done 턴만 이력 마지막 → 지금으로 본다", () => {
    const old = turn({ id: 1, cardStatus: "done", cardVersion: null });
    const last = turn({ id: 2, cardStatus: "done", cardVersion: null });
    const d = { history: [hist(1, 4)], answer: answer(6), turns: [old, last] };
    expect(cardChange(d, last)).toEqual({ from: 4, to: 6 });
    expect(cardChange(d, old)).toBeNull();
  });
  it("카드를 갱신하지 않은 턴은 null", () => {
    const t = turn({ cardStatus: "none" });
    expect(cardChange({ history: [], answer: answer(5), turns: [t] }, t)).toBeNull();
    const p = turn({ cardStatus: "pending" });
    expect(cardChange({ history: [], answer: answer(5), turns: [p] }, p)).toBeNull();
  });
  it("단계가 없는 카드(행동 질문이 아님)는 숫자를 null 로 둔다", () => {
    const t = turn({ cardStatus: "done", cardVersion: 2 });
    const d = { history: [hist(1, null)], answer: answer(null), turns: [t] };
    const c = cardChange(d, t);
    expect(c).not.toBeNull();
    expect(cardChangeLine({ from: 1, to: null })).toBe("카드가 새로 정리됐어요");
  });
});

describe("문구 만들기", () => {
  it("카드 변경 줄: 바뀜·그대로", () => {
    expect(cardChangeLine({ from: 5, to: 7 })).toBe("카드가 새로 정리됐어요 (할 일의 크기 5 → 7)");
    expect(cardChangeLine({ from: 5, to: 5 })).toBe(
      "카드가 새로 정리됐어요 (할 일의 크기 5 그대로)",
    );
  });
  it("이어서 묻기 N/10", () => {
    expect(turnCountLine(3, 10)).toBe("이어서 묻기 3/10");
  });
  it("새 질문 초안에는 원 질문 링크가 들어간다", () => {
    expect(continueDraft(7, "https://example.test")).toContain("https://example.test/ask/7");
  });
});

describe("의견에 싣는 판", () => {
  it("다시 답하기 전 화면(1판)도 번호를 싣는다", () => {
    expect(versionSeen({ history: [], turns: [] })).toEqual({ version: 1 });
  });
});

describe("이력 번호가 건너뛸 때(서버가 못 읽는 이력을 뺀다)", () => {
  const hist = (versions: number[]): AskDetail["history"] =>
    versions.map((version) => ({
      version,
      level: 4 + version,
      createdAt: "2020-01-14T00:00:00.000Z",
      answer: previewAnswer(5, "x"),
    }));
  const detailOf = (versions: number[], turns: Turn[] = []) =>
    ({
      status: "done",
      redFlag: false,
      redLock: false,
      originQuestionId: null,
      workerOnline: true,
      turnsUsed: 0,
      research: null,
      threadActive: false,
      history: hist(versions),
      answer: {
        level: 9,
        answer: previewAnswer(5, "now"),
        createdAt: "2020-01-15T03:10:00.000Z",
        totalMs: 1,
        reviewScore: null,
      },
      turns,
    }) as unknown as AskDetail;
  // 3번 카드를 만든 턴(완료)이 있다 → 이력 [1,2] 에 3번이 빠져 있어도 지금 답은 3번
  const t3 = turn({ id: 3, seq: 1, cardStatus: "done", cardVersion: 3 });

  for (const [versions, turns, last] of [
    [[3], [], 4],
    [[2, 3], [], 4],
    [[1, 3], [], 4],
    [[1, 2], [t3], 3],
  ] as const) {
    it(`이력 [${versions.join(",")}] → 카드가 한 번씩, 지금 답이 마지막 번호(${String(last)})`, () => {
      const d = detailOf([...versions], [...turns]);
      expect(currentNo(d)).toBe(last);
      const cards = threadItems(d).flatMap((i) => (i.kind === "card" ? [i.card] : []));
      expect(cards.map((c) => c.no).sort((a, b) => a - b)).toEqual([...versions, last]);
      expect(cards.filter((c) => c.current).map((c) => c.no)).toEqual([last]);
      // 줄기 안에서도 번호 순서(턴이 만든 카드는 그 턴 바로 아래)
      const nos = cards.map((c) => c.no);
      if (turns.length === 0) expect(nos).toEqual([...nos].sort((a, b) => a - b));
    });
  }
  it("카드를 만든 턴의 단계 변화도 같은 번호를 쓴다(3번 카드 = 지금 답)", () => {
    const d = detailOf([1, 2], [t3]);
    expect(cardChange(d, t3)).toEqual({ from: 6, to: 9 });
  });
});

describe("완료인데 답이 없으면·실패한 질문", () => {
  it("done 인데 answer 가 없으면 줄기에 noAnswer 항목이 있다", () => {
    const d = {
      status: "done",
      redFlag: false,
      redLock: false,
      originQuestionId: null,
      workerOnline: true,
      turnsUsed: 0,
      research: null,
      threadActive: false,
      history: [],
      answer: null,
      turns: [],
    } as unknown as AskDetail;
    expect(threadItems(d).some((i) => i.kind === "noAnswer")).toBe(true);
  });
  it("실패한 질문의 잠금은 failed(첫 답 전과 다른 문구가 붙는다)", () => {
    expect(lockKind({ status: "failed", turns: [], threadActive: false, turnsUsed: 0 })).toBe(
      "failed",
    );
  });
});

describe("threadItems — 찾은 자료로 고친 답(T-K5, A14)", () => {
  const answer = previewAnswer(5, "예시");
  const card = (version: number) => ({
    version,
    level: 5,
    createdAt: "2020-01-15T03:00:00.000Z",
    answer,
  });
  const revision = (version: number, afterTurnId: number | null) => ({
    version,
    afterTurnId,
    lines: ["할 일이 바뀌었어요"],
    changed: [],
    sources: [],
  });
  const detail = (over: Partial<AskDetail>): AskDetail =>
    ({
      status: "done",
      redFlag: false,
      redLock: false,
      originQuestionId: null,
      workerOnline: true,
      turnsUsed: 0,
      research: null,
      threadActive: false,
      answer: { level: 5, answer, createdAt: "2020-01-15T05:00:00.000Z" },
      history: [card(1), card(2)],
      turns: [],
      ...over,
    }) as unknown as AskDetail;
  const order = (d: AskDetail) =>
    threadItems(d).flatMap((i) =>
      i.kind === "card"
        ? [`c${String(i.card.no)}`]
        : i.kind === "turn"
          ? [`t${String(i.turn.id)}`]
          : [],
    );

  it("afterTurnId 가 null 이면 턴보다 앞, 있으면 그 턴 바로 아래에 번호 순서로 한 번씩", () => {
    const turns = [turn({ id: 11, seq: 1 }), turn({ id: 12, seq: 2 })];
    expect(order(detail({ turns, revisions: [revision(2, null)] }))).toEqual([
      "c1",
      "c2",
      "c3",
      "t11",
      "t12",
    ]);
    expect(order(detail({ turns, revisions: [revision(3, 11), revision(2, 11)] }))).toEqual([
      "c1",
      "t11",
      "c2",
      "c3",
      "t12",
    ]);
  });
  it("고친 카드는 카드를 만든 턴의 자리로 다시 잡지 않는다", () => {
    const turns = [
      turn({ id: 11, seq: 1 }),
      turn({ id: 12, seq: 2, kind: "reask", cardStatus: "done", cardVersion: null }),
    ];
    expect(order(detail({ turns, revisions: [revision(3, 11)] }))).toEqual([
      "c1",
      "c2",
      "t11",
      "c3",
      "t12",
    ]);
  });
  it("고치는 중이면 5초 조회", () => {
    const find = { status: "revising" } as NonNullable<AskDetail["find"]>;
    expect(detailPollMs({ status: "done", threadActive: false, workerOnline: true, find })).toBe(
      POLL_MS,
    );
  });
});
