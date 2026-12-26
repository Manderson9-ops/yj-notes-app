// 부모 위기로 「찾기」와 「찾은 자료로 답 고치기」를 닫는가(docs/11 §3-12). 화면·찾기 보고·고쳐 쓰기가 같은 판단을 쓴다.
// 질문·답·대화 글은 로그·오류에 쓰지 않는다.
import { isClearCrisis } from "./crisis";
import { parseCard, parseFollowup } from "./turns";
import type { CrisisKind } from "../../shared/crisis";

/** 애매함(unclear)뿐이면 위기로 닫지 않는다. */
export const realCrisis = (kinds: readonly CrisisKind[] | null | undefined): boolean =>
  kinds?.some((k) => k !== "unclear") ?? false;

/**
 * 준 질문 가운데, 지금 답이 위기이거나 지워지지 않은 턴 하나라도 위기(글의 낱말 또는 저장된 짧은 답의 판정)인 것.
 * 「양육 질문으로 답 받기」로 지금 답이 바뀌어도 앞선 위기 턴은 남으므로 계속 닫는다.
 * 번호는 JSON 하나로 묶어 넘긴다(질문 수와 상관없이 조회 두 번).
 */
export async function crisisClosedAmong(
  db: D1Database,
  questionIds: readonly number[],
): Promise<Set<number>> {
  const closed = new Set<number>();
  if (questionIds.length === 0) return closed;
  const ids = JSON.stringify(questionIds);
  const inIds = "question_id IN (SELECT value FROM json_each(?1))";
  const answers = await db
    .prepare(`SELECT question_id, answer_json FROM ask_answer WHERE ${inIds}`)
    .bind(ids)
    .all<{ question_id: number; answer_json: string }>();
  for (const a of answers.results) {
    if (realCrisis(parseCard(a.answer_json)?.crisis)) closed.add(a.question_id);
  }
  const turns = await db
    .prepare(
      `SELECT question_id, body, reply_json FROM ask_turn WHERE ${inIds} AND deleted_at IS NULL`,
    )
    .bind(ids)
    .all<{ question_id: number; body: string; reply_json: string | null }>();
  for (const t of turns.results) {
    if (closed.has(t.question_id)) continue;
    if (isClearCrisis(t.body) || realCrisis(parseFollowup(t.reply_json)?.crisis)) {
      closed.add(t.question_id);
    }
  }
  return closed;
}

export async function crisisClosed(db: D1Database, questionId: number): Promise<boolean> {
  return (await crisisClosedAmong(db, [questionId])).has(questionId);
}
