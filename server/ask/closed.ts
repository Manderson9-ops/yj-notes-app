// 부모 위기로 「찾기」와 「찾은 자료로 답 고치기」를 닫는가(docs/11 §3-12). 화면·찾기 보고·고쳐 쓰기가 같은 판단을 쓴다.
// 질문·답·대화 글은 로그·오류에 쓰지 않는다.
import { isClearCrisis } from "./crisis";
import { parseCard, parseFollowup } from "./turns";
import type { CrisisKind } from "../../shared/crisis";

/** 애매함(unclear)뿐이면 위기로 닫지 않는다. */
export const realCrisis = (kinds: readonly CrisisKind[] | null | undefined): boolean =>
  kinds?.some((k) => k !== "unclear") ?? false;

/**
 * 지금 답이 위기이거나, 지워지지 않은 턴 가운데 하나라도 위기(글의 낱말 또는 저장된 짧은 답의 판정)인가.
 * 「양육 질문으로 답 받기」로 지금 답이 바뀌어도 앞선 위기 턴은 남으므로 계속 닫는다.
 */
export async function crisisClosed(db: D1Database, questionId: number): Promise<boolean> {
  const answer = await db
    .prepare("SELECT answer_json FROM ask_answer WHERE question_id = ?1")
    .bind(questionId)
    .first<{ answer_json: string }>();
  if (realCrisis(parseCard(answer?.answer_json ?? null)?.crisis)) return true;
  const { results } = await db
    .prepare("SELECT body, reply_json FROM ask_turn WHERE question_id = ?1 AND deleted_at IS NULL")
    .bind(questionId)
    .all<{ body: string; reply_json: string | null }>();
  return results.some(
    (t) => isClearCrisis(t.body) || realCrisis(parseFollowup(t.reply_json)?.crisis),
  );
}
