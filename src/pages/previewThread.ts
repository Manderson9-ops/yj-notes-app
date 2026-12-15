// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import type { ThreadCard } from "../lib/ask/thread";
import { previewAnswer } from "./previewAnswer";

/** 질문 화면 시안(합성 예시): 두 번째 답 카드와 그 앞 카드. */
export const PREVIEW_CARD_1: ThreadCard = {
  no: 1,
  level: 5,
  answer: previewAnswer(5, "방법을 바꿔 보며 1주 적어 봐요 (예시)"),
  createdAt: "2020-01-15T03:00:00.000Z",
  current: false,
  reviewScore: null,
};

export const PREVIEW_CARD_2: ThreadCard = {
  no: 2,
  level: 7,
  answer: previewAnswer(7, "하루 횟수가 늘어 한 번 더 살펴봐요 (예시)"),
  createdAt: "2020-01-15T05:00:00.000Z",
  current: true,
  reviewScore: null,
};
