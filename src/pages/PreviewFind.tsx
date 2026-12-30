// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// S91 디자인 미리보기: 동시에 찾기(T-K4)의 상태별 자료 캡슐과 찾은 자료로 고친 답 카드(T-K5). 합성 예시만.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThreadAnswer } from "../components/ask/ThreadAnswer";
import { ResearchSection } from "../features/research/ResearchSection";
import type { AskDetail } from "../lib/ask/api";
import type { ThreadCard } from "../lib/ask/thread";
import { RESEARCH_COPY } from "../../shared/research-consts";
import type { FindBlock } from "../../shared/research-view";
import { previewAnswer } from "./previewAnswer";

const noop = () => undefined;

const link = {
  url: "https://www.cdc.gov/synthetic-example-find",
  title: "합성 안내문 제목",
  org: "합성 기관",
  host: "www.cdc.gov",
  tag: RESEARCH_COPY.unconfirmed,
};
const STATES: [FindBlock["status"], string][] = [
  ["searching", "아는 것부터 답하고, 없는 자료는 찾고 있어요"],
  ["found", "자료를 찾았어요"],
  ["none", "이 기관들에서 찾았지만 바로 쓸 자료가 없었어요"],
  ["deferred", "오늘은 더 찾지 못해요. 적어 두었다가 찾으면 알려 드릴게요"],
  ["failed", "자료를 찾다가 멈췄어요"],
  ["revising", "자료를 찾아 답을 고치고 있어요"],
];

const base = previewAnswer(5, "방법을 바꿔 보며 적어 봐요 (예시)");
const revised: ThreadCard = {
  no: 3,
  level: 5,
  answer: { ...base, tryNow: [{ action: "그날은 그대로 두어요 (예시)", basis: "합성 안내문" }] },
  createdAt: "2020-01-15T08:00:00.000Z",
  current: true,
  reviewScore: null,
  revision: {
    version: 3,
    afterTurnId: null,
    lines: ["할 일이 바뀌었어요"],
    changed: ["그날은 그대로 두어요 (예시)"],
    sources: [
      {
        ref: "합성 안내문",
        tag: `${RESEARCH_COPY.unconfirmed} · 합성 기관`,
        url: "https://www.cdc.gov/synthetic-example-revise",
        quote: "Children may eat less on some days (synthetic).",
      },
    ],
  },
};

const detailOf = (status: FindBlock["status"], line: string, i: number): AskDetail =>
  ({
    question: { id: 101 + i },
    status: "done",
    redLock: false,
    redFlag: false,
    workerOnline: true,
    research: { request: null, needs: [], found: [], canReask: false },
    find: {
      status,
      line,
      missing: "아직 확인하지 못했어요: 이 나이에 흔한가",
      links: status === "found" ? [link] : [],
      places: status === "none" ? "찾아본 곳: cdc.gov" : null,
      ask:
        status === "none"
          ? "영유아 검진을 받는 소아청소년과나 가까운 육아종합지원센터에 물어봐요"
          : null,
      updatedAt: "2020-01-15T08:00:00.000Z",
    },
  }) as unknown as AskDetail;

// 캡슐은 보내기 훅을 쓴다. 미리보기에는 서버가 없으니 따로 만든 클라이언트를 준다(단추를 누르지 않으면 요청도 없다).
const client = new QueryClient();

export function PreviewFind() {
  return (
    <QueryClientProvider client={client}>
      {STATES.map(([status, line], i) => (
        <ResearchSection
          key={status}
          detail={detailOf(status, line, i)}
          admin={false}
          onReview={noop}
          onReasked={noop}
        />
      ))}
      <ThreadAnswer
        card={revised}
        prev={null}
        redo={false}
        newer={false}
        urgent={false}
        onDetail={noop}
        onCompare={noop}
      />
    </QueryClientProvider>
  );
}
