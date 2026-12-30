// 이정표·홈 「오늘」·가족 반응 API 클라이언트(docs/05). 저장은 누르는 즉시 보내고, 같은 항목(반응은 날·사람)의 순서는 서버가 누른 때로 가린다.
import { useCallback, useEffect } from "react";
import { skipToken, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, ApiError, errorLine } from "../../lib/api";
import {
  checkResultSchema,
  homeTodaySchema,
  milestonesSchema,
  type Answer,
  type Check,
  type HomeToday,
  type Milestones,
} from "../../lib/milestoneSchemas";
import {
  noteDaySchema,
  noteReactionSchema,
  type NoteDay,
  type NoteReaction,
} from "../../lib/notesSchemas";
import { handleUnauthorized, saveKey } from "../../lib/queryClient";
import { reloadPoll } from "../../lib/reloadPoll";
import { cleanNote } from "../../../shared/note-text";
import { RECORDERS, type Recorder } from "../../../shared/recorders";
import { ANSWER_LABEL, COPY } from "./copy";
import { LABELS } from "./labels";

// 서버가 같은 기기의 늦게 온 앞 저장을 버리도록 기기 표시(임의 값)와 늘 커지는 누른 때를 싣는다.
const DEVICE_RE = /^[A-Za-z0-9-]{8,40}$/;
const pageDevice = Math.random().toString(36).slice(2).padEnd(8, "0");
let pressedAt = 0;
function press() {
  let device = pageDevice;
  pressedAt = Math.max(Date.now(), pressedAt + 1);
  try {
    const stored = localStorage.getItem("yj.device") ?? "";
    // 서버 규칙에 맞지 않는 값은 저장이 거절되므로 새로 만든다.
    if (DEVICE_RE.test(stored)) device = stored;
    localStorage.setItem("yj.device", device);
    // 새로 고친 화면의 다시 읽기(reloadPoll)는 순서용 값이 아니라 실제 누른 시각을 본다.
    localStorage.setItem("yj.pressed-at", String(Date.now()));
    // 서버가 받지 못하는 수(깨진 값)면 버리고 다시 시작한다.
    const next = Number(localStorage.getItem("yj.pressed")) + 1;
    if (Number.isSafeInteger(next)) pressedAt = Math.max(pressedAt, next);
    localStorage.setItem("yj.pressed", String(pressedAt));
  } catch {
    // 저장을 못 쓰면 화면마다의 값을 쓴다.
  }
  return { device, pressedAt };
}

export const milestonesKey = ["milestones"] as const;
export const homeTodayKey = ["home", "today"] as const;

// 다른 가족이 바꾼 답은 화면을 다시 볼 때 새로 읽는다.
export function useMilestones() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: milestonesKey,
    queryFn: async () => {
      const list = await api("GET", "/milestones", { schema: milestonesSchema });
      dropLanded(qc, list);
      return list;
    },
    refetchOnWindowFocus: "always",
    refetchInterval: reloadPoll,
  });
}

export function useHomeToday() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: homeTodayKey,
    queryFn: async () => {
      const today = await api("GET", "/home/today", { schema: homeTodaySchema });
      // 못 저장했다고 남은 답이 있으면 이정표 값과 맞춰 본다(「오늘은 답했어요」와 함께 남지 않게).
      const state = qc.getQueryData<SaveState>(saveKey) ?? {};
      if (Object.values(state).some((s) => s?.failed !== undefined && s.error !== undefined)) {
        const list = await readChecks().catch(() => null);
        if (list) dropLanded(qc, list);
      }
      return today;
    },
    refetchOnWindowFocus: "always",
    refetchInterval: reloadPoll,
  });
}

async function applyCheck(qc: QueryClient, id: string, check: Check | null) {
  // 저장 전에 시작한 조회가 늦게 도착해 옛 값으로 덮지 않게 끊는다.
  await qc.cancelQueries({ queryKey: milestonesKey });
  await qc.cancelQueries({ queryKey: homeTodayKey });
  qc.setQueryData<Milestones>(milestonesKey, (old) =>
    old ? { ...old, items: old.items.map((i) => (i.id === id ? { ...i, check } : i)) } : old,
  );
  if (check) {
    qc.setQueryData<HomeToday>(homeTodayKey, (old) =>
      old ? { ...old, milestone: null, answeredToday: true } : old,
    );
  }
  // 끊은 조회는 저절로 돌아오지 않는다: 두 조회를 다시 읽는다(첫 목록·다른 가족의 답).
  void qc.invalidateQueries({ queryKey: milestonesKey });
  void qc.invalidateQueries({ queryKey: homeTodayKey });
}

interface Kept {
  line: string;
  updatedAt: string;
  /** 남기려다 거절됐다(다음 하트 누름도 남기기다) */
  on: boolean;
  /** 메모를 비우려던 것이다 */
  erase: boolean;
}

export interface Saving {
  /** 누른 차례(앱에서 하나로 센다) */
  seq: number;
  /** 아직 서버 답을 못 받은 이정표 답(바로 보여 준다) */
  draft?: { answer: Answer | null } | undefined;
  /** 보낸 가족 반응. 실패해도 남겨 쓰던 메모를 칸에 되돌린다 */
  reaction?: { on: boolean; note?: string | null | undefined } | undefined;
  /** 화면에 없던 메모를 지키려고 쓰지 않았다는 알림(그 날 화면에서만 보인다) */
  kept?: Kept | undefined;
  /** 서버에는 누른 답이 아닌 다른 답이 있다(다른 탭에서 더 나중에 누른 답) */
  other?: boolean | undefined;
  /** 저장하지 못한 이정표 답 */
  failed?: Answer | null | undefined;
  error?: string | undefined;
  /** 가족이 알림을 닫았다. 쓰던 메모와 그 항목의 실패 글은 남는다 */
  closed?: boolean | undefined;
}
type SaveState = Partial<Record<string, Saving>>;

// 저장 중인 값·실패는 화면이 아니라 조회 캐시에 둔다(어느 화면으로 가도 보이고, 로그아웃에서는 지워진다).
// `milestonesKey` 아래에 두면 위의 끊기·다시 읽기에 걸리므로 따로 둔다(`saveKey`).
export function useSaveState(): SaveState {
  const { data } = useQuery<SaveState>({ queryKey: saveKey, queryFn: skipToken, gcTime: Infinity });
  return data ?? {};
}

function dropFailed(qc: QueryClient, done: (key: string, entry: Saving) => boolean) {
  qc.setQueryData<SaveState>(
    saveKey,
    (old) =>
      old &&
      Object.fromEntries(
        Object.entries(old).filter(([k, s]) => !(s?.error !== undefined && done(k, s))),
      ),
  );
}

/** 못 저장한 답이 서버에 이미 있으면 알림을 거둔다. 번호가 없을 때는 둔다(밤 적재 중에는 목록이 잠깐 빈다). */
function dropLanded(qc: QueryClient, list: Milestones) {
  dropFailed(qc, (id, { failed }) => {
    const item = list.items.find((i) => i.id === id);
    return failed !== undefined && !!item && (item.check?.answer ?? null) === failed;
  });
}

/** 저장 실패 알림을 닫는다 */
export function useDismiss() {
  const qc = useQueryClient();
  return (key: string) => {
    qc.setQueryData<SaveState>(saveKey, (old) => {
      const entry = old?.[key];
      return entry && { ...old, [key]: { ...entry, closed: true } };
    });
  };
}

/** 서버의 반응이 보낸 것과 같은가(메모는 서버와 같게 다듬어 견주고, 안 보낸 메모는 보지 않는다) */
const sameReaction = (found: NoteReaction | undefined, on: boolean, note?: string | null) =>
  !!found === on && (!on || note === undefined || (found?.note ?? "") === cleanNote(note ?? ""));

/** 다시 읽은 반응이 못 저장한 것과 같으면 알림을 거둔다 */
export function useSettleReactions(date: string, reactions: NoteReaction[]) {
  const qc = useQueryClient();
  useEffect(() => {
    dropFailed(qc, (key, { reaction }) => {
      const who = RECORDERS.find((r) => reactionKey(date, r) === key);
      if (!who || !reaction) return false;
      const found = reactions.find((r) => r.recorder === who);
      return sameReaction(found, reaction.on, reaction.note);
    });
  }, [qc, date, reactions]);
}

/** 가족 반응의 저장 키(이정표 답의 키는 번호 그대로다) */
export const reactionKey = (date: string, recorder: Recorder) => `note:${date}:${recorder}`;

// 없는 브라우저에서는 끊지 않고 보낸다.
const after = (ms: number): { signal?: AbortSignal } =>
  "timeout" in AbortSignal ? { signal: AbortSignal.timeout(ms) } : {};
/** 답이 오지 않는 저장을 실패로 알리는 때. */
const limit = () => after(15_000);
/** 실패한 저장이 정말 안 들어갔는지 서버에 묻는 때. 둘을 합쳐 20초 안에 알린다. */
const recheck = () => after(5_000);
/** 실패로 알린 뒤 늦게 들어갔는지 한 번 더 보는 때. */
const LATE_MS = 10_000;

/** 키별 마지막 차례. 캐시를 지워도 남아야 해서 캐시 밖에 둔다. */
const lines = new WeakMap<QueryClient, Map<string, number>>();
let lastSeq = 0;

/** 저장이 끝난 뒤에도 남길 표시 */
type Left = Pick<Saving, "kept" | "other">;

/**
 * 누르는 즉시 보낸다. 같은 키에 뒤에 누른 값이 있으면 앞 요청의 결과는 표시와 캐시 값을 바꾸지 않고
 * 다시 읽기(`refresh`)만 한다. `settle` 은 캐시를 바꾸기 전에 `latest` 를 다시 본다.
 */
function enqueue<T>(
  qc: QueryClient,
  key: string,
  value: Pick<Saving, "draft" | "reaction">,
  sent: Promise<T>,
  settle: (sent: Promise<T>, latest: () => boolean) => Promise<Left | undefined>,
  refresh: () => void,
  /** 서버를 읽어 보낸 값이 들어가 있는가. `still` 은 읽은 뒤에도 이 저장의 알림이 남아 있는가 */
  landed: (still: () => boolean) => Promise<boolean>,
) {
  const put = (entry: Saving | undefined) => {
    qc.setQueryDefaults(saveKey, { gcTime: Infinity });
    qc.setQueryData<SaveState>(saveKey, (old) => ({ ...old, [key]: entry }));
  };
  const seqs = lines.get(qc) ?? new Map<string, number>();
  lines.set(qc, seqs);
  const seq = ++lastSeq;
  seqs.set(key, seq);
  const same = () => qc.getQueryData<SaveState>(saveKey)?.[key]?.seq === seq;
  // 로그아웃하면 항목이 없어진다: 그 뒤에 끝난 저장은 화면의 값(쓰던 메모까지)을 바꾸지 않는다.
  const latest = () => seqs.get(key) === seq && same();
  put({ seq, ...value });
  const unauthorized = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401) handleUnauthorized(qc);
  };
  void (async () => {
    await sent.catch(() => undefined);
    if (!latest()) {
      await sent.catch(unauthorized);
      refresh();
      return;
    }
    try {
      const left = await settle(sent, latest);
      if (latest()) put(left && { seq, ...left });
      else refresh();
    } catch (e) {
      unauthorized(e);
      if (!latest()) refresh();
      else {
        const answer = value.draft?.answer;
        const what = answer ? ANSWER_LABEL[answer] : answer === null && LABELS.clear;
        // 응답 본문이 깨지면 이유가 비므로 연결 안내를 준다.
        const error = `${what ? `「${what}」 ` : ""}${COPY.saveFailed} ${(errorLine(e) ?? "") || "연결을 확인해 주세요"}`;
        put({ seq, reaction: value.reaction, failed: value.draft?.answer, error });
        // 늦게 들어간 저장이면 알림을 거둔다. 로그아웃했거나 다시 눌렀으면 읽지 않는다.
        setTimeout(() => {
          if (!same()) return;
          void landed(same)
            .catch(() => false)
            .then((ok) => {
              if (!same()) return;
              if (ok) dropFailed(qc, (k) => k === key);
              refresh();
            });
        }, LATE_MS);
      }
    }
  })();
}

function refreshChecks(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: milestonesKey });
  void qc.invalidateQueries({ queryKey: homeTodayKey });
}

const readChecks = () => api("GET", "/milestones", { schema: milestonesSchema, ...recheck() });

async function sendCheck(
  qc: QueryClient,
  id: string,
  answer: Answer | null,
  sent: Promise<{ check: Check | null }>,
  latest: () => boolean,
): Promise<Left | undefined> {
  try {
    const { check } = await sent;
    if (latest()) await applyCheck(qc, id, check);
    return (check?.answer ?? null) === answer ? undefined : { other: true };
  } catch (e) {
    const status = e instanceof ApiError ? e.status : undefined;
    if (status === 401) throw e;
    // 답만 끊겼을 수 있다: 서버 값이 보낸 값과 같으면 저장된 것이다.
    const list = await readChecks().catch(() => null);
    const item = list?.items.find((i) => i.id === id);
    if (item && (item.check?.answer ?? null) === answer) {
      if (latest()) await applyCheck(qc, id, item.check);
      return;
    }
    // 없어진 번호면 홈 카드도 다른 항목으로 바뀌어야 한다.
    refreshChecks(qc);
    throw e;
  }
}

export function useCheckSaver() {
  const qc = useQueryClient();
  const state = useSaveState();
  const save = useCallback(
    (id: string, answer: Answer | null, recorder: Recorder) => {
      const sent = api("PUT", `/milestones/${encodeURIComponent(id)}`, {
        body: { answer, recorder, ...press() },
        ...limit(),
        keepalive: true,
        schema: checkResultSchema,
      });
      enqueue(
        qc,
        id,
        { draft: { answer } },
        sent,
        (s, latest) => sendCheck(qc, id, answer, s, latest),
        () => {
          refreshChecks(qc);
        },
        async () => {
          const item = (await readChecks()).items.find((i) => i.id === id);
          return !!item && (item.check?.answer ?? null) === answer;
        },
      );
    },
    [qc],
  );
  /** 화면에 그려지기 전의 값까지 든 지금의 저장 상태 */
  const latest = (id: string) => qc.getQueryData<SaveState>(saveKey)?.[id];
  return { state, save, latest };
}

export function useReactionSaver(date: string) {
  const qc = useQueryClient();
  const state = useSaveState();
  /**
   * `note` 를 생략하면 저장된 메모를 그대로 둔다. `seen`: 화면이 본 반응의 updatedAt(없으면 빈 글).
   * `saved`: 보낸 대로 서버에 들어간 뒤 할 일
   */
  const save = (
    recorder: Recorder,
    on: boolean,
    note: string | null | undefined,
    seen: string,
    saved: () => void,
  ) => {
    const path = `/notes/${date}/reaction`;
    const at = press();
    // 늦게 온 앞 누름이거나 못 본 메모가 있으면 서버가 지금 저장된 반응(없으면 null)을 준다.
    const schema = noteReactionSchema.nullable();
    const options = { ...limit(), keepalive: true, schema };
    // 메모 글은 주소에 넣지 않는다.
    const sent = on
      ? api("PUT", path, {
          ...options,
          body: { recorder, note, seen: note === undefined ? undefined : seen, ...at },
        })
      : api(
          "DELETE",
          `${path}?recorder=${encodeURIComponent(recorder)}&device=${at.device}&pressedAt=${String(at.pressedAt)}&seen=${encodeURIComponent(seen)}`,
          options,
        );
    const key = ["notes", "day", date];
    const refresh = () => {
      void qc.invalidateQueries({ queryKey: key });
    };
    const readDay = () => api("GET", `/notes/${date}`, { schema: noteDaySchema, ...recheck() });
    const settle = async (s: typeof sent, latest: () => boolean) => {
      let reaction: NoteReaction | null = null;
      try {
        reaction = (await s) ?? null;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) throw e;
        // 답만 끊겼을 수 있다(이정표 답과 같다).
        const now = await readDay().catch(() => null);
        const found = now?.reactions.find((r) => r.recorder === recorder);
        if (!now || !sameReaction(found, on, note)) throw e;
        reaction = found ?? null;
      }
      await qc.cancelQueries({ queryKey: key });
      if (!latest()) return;
      qc.setQueryData<NoteDay>(key, (old) => {
        if (!old) return old;
        const others = old.reactions.filter((r) => r.recorder !== recorder);
        return { ...old, reactions: reaction ? [...others, reaction] : others };
      });
      refresh();
      if (sameReaction(reaction ?? undefined, on, note)) saved();
      else if (reaction?.note) {
        const what = on ? COPY.keptNote : COPY.keptDelete;
        const again = on ? COPY.keptNoteAgain : COPY.keptDeleteAgain;
        const line = `${COPY.kept} ${what} ${again}`;
        return { kept: { line, updatedAt: reaction.updatedAt, on, erase: note === null } };
      }
      return undefined;
    };
    const landed = async (still: () => boolean) => {
      const found = (await readDay()).reactions.find((r) => r.recorder === recorder);
      const ok = sameReaction(found, on, note);
      if (ok && still()) saved();
      return ok;
    };
    const value = { reaction: { on, note } };
    enqueue(qc, reactionKey(date, recorder), value, sent, settle, refresh, landed);
  };
  return { state, save };
}
