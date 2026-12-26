// 금지어가 든 출처를 거른 답은 올라간다(T-K6 A6). 합성 자료만.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  sessionCall,
  syntheticAnswer,
  workerAnswerBody,
  workerCall,
} from "../server/test-utils/ask";
import { TEST_PIN, cookieFrom, createHarness, type Harness } from "../server/test-utils/harness";
import { attachSources } from "../tools/ask-worker/sources.ts";

let h: Harness;
let id: number;
beforeEach(async () => {
  h = await createHarness();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const cookie = cookieFrom(await h.login(TEST_PIN));
  const res = await sessionCall(h, cookie, "POST", "/api/ask", {
    body: "합성 질문 본문",
    askedBy: "엄마",
  });
  id = (await res.json<{ id: number }>()).id;
  await workerCall(h, "POST", "/api/worker/ask/claim");
});
afterEach(() => {
  vi.restoreAllMocks();
});

const source = {
  mode: "full",
  status: "sealed",
  org: "합성 기관",
  quote: "아이가 ADHD 일 수 있어요",
  title: "자폐 안내",
} as const;
const answer = syntheticAnswer(5, { evidence: [{ ref: "SYN-1", point: "합성 근거" }] });
const upload = (over: Parameters<typeof workerAnswerBody>[1]) =>
  workerCall(
    h,
    "POST",
    `/api/worker/ask/${String(id)}/answer`,
    workerAnswerBody(5, { ...answer, ...over }),
  );

describe("출처가 든 답 올리기", () => {
  it("거르지 않으면 422 forbidden_word, attachSources 를 거치면 200", async () => {
    const raw = await upload({ sources: [{ ref: "SYN-1", ...source }] });
    expect(raw.status).toBe(422);
    expect(await raw.text()).toContain("forbidden_word");
    const clean = attachSources(answer, { "SYN-1": source });
    expect(clean.sources).toHaveLength(1);
    expect((await upload(clean)).status).toBe(200);
  });
});
