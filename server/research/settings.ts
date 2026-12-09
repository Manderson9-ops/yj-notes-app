// 앱 안 자료 찾기의 켜고 끄는 값(app_setting, docs/03 §2-g2). 행이 없거나 형식이 틀리면 꺼짐·기본.
import { SETTING_RESEARCH_UI, SETTING_SHOW_UNCONFIRMED } from "../../shared/research-schema";

async function readSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM app_setting WHERE key = ?1")
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : null;
}

/** `research_ui` 가 `1` 일 때만 켜짐. */
export async function researchEnabled(db: D1Database): Promise<boolean> {
  return (await readSetting(db, SETTING_RESEARCH_UI)) === "1";
}

/** `research_show_unconfirmed`: 행이 없으면 보임(기본), `1` 이면 보임, 그 밖(`0`·깨진 값)은 숨김. */
export async function showUnconfirmed(db: D1Database): Promise<boolean> {
  const v = await readSetting(db, SETTING_SHOW_UNCONFIRMED);
  return v === null || v === "1";
}
