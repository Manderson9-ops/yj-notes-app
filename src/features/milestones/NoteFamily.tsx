// 알림장 상세 아래: 이 날 글에서 고른 이정표 후보와 가족 반응(앱 안에만 남는다).
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Recorder } from "../../../shared/recorders";
import { HeartIcon } from "../../components/icons";
import { REACTION_NOTE_MAX, type NoteDay, type NoteReaction } from "../../lib/notesSchemas";
import { reactionKey, useReactionSaver, useSettleReactions } from "./api";
import { COPY, PLAIN } from "./copy";
import { LABELS } from "./labels";
import { RecorderChips, useRecorder } from "./RecorderPick";
import { UnsavedNotice } from "./UnsavedNotice";
import "./milestones.css";

/** 보이는 글자(이모지 묶음) 단위로 나눈다. Segmenter 가 없으면 코드 포인트 단위. */
function glyphs(text: string): string[] {
  if (!("Segmenter" in Intl)) return Array.from(text);
  return Array.from(new Intl.Segmenter("ko").segment(text), (s) => s.segment);
}

/** 서버처럼 코드 포인트로 센다. 넘친 만큼은 방금 넣은 자리(커서 앞)에서 보이는 글자째 뺀다. */
function clip(el: HTMLTextAreaElement) {
  const { value, selectionEnd: at } = el;
  let over = Array.from(value).length - REACTION_NOTE_MAX;
  if (over > 0) {
    const parts = glyphs(value.slice(0, at));
    while (over > 0 && parts.length > 0) over -= Array.from(parts.pop() ?? "").length;
    const head = parts.join("");
    el.value = head + value.slice(at);
    el.setSelectionRange(head.length, head.length);
  }
  return el.value;
}

type Drafts = Partial<Record<Recorder, string>>;

/**
 * 기록자별로 쓰던 메모. 화면을 옮겨도 남게 조회 캐시(메모리)에 두고 로그아웃·401 에서 함께 지워진다.
 * 입력이 바로 따라가게 화면 상태를 같이 둔다.
 */
function useDrafts(date: string) {
  const qc = useQueryClient();
  const read = () => qc.getQueryData<Drafts>(["note-draft", date]);
  const [texts, setLocal] = useState<Drafts>(() => read() ?? {});
  // 화면을 다시 연 사이에 끝난 저장이 캐시의 글을 바꾸면 따라간다.
  useEffect(
    () =>
      qc.getQueryCache().subscribe(() => {
        const now = qc.getQueryData<Drafts>(["note-draft", date]);
        if (now) setLocal(now);
      }),
    [qc, date],
  );
  const setTexts = (change: (old: Drafts) => Drafts) => {
    const next = change(read() ?? {});
    qc.setQueryDefaults(["note-draft"], { gcTime: Infinity });
    qc.setQueryData<Drafts>(["note-draft", date], next);
    setLocal(next);
  };
  return [texts, setTexts] as const;
}

function Reactions({ date, reactions }: { date: string; reactions: NoteReaction[] }) {
  const { recorder, choose } = useRecorder();
  const { state, save } = useReactionSaver(date);
  useSettleReactions(date, reactions);
  const [texts, setTexts] = useDrafts(date);

  const key = recorder === null ? undefined : reactionKey(date, recorder);
  const saving = key === undefined ? undefined : state[key];
  const sent = saving?.reaction;
  const error = saving?.error;
  const pending = sent !== undefined && error === undefined;
  const mine = reactions.find((r) => r.recorder === recorder);
  const pressed = pending ? sent.on : !!mine;
  // 보내는 중이거나 실패한 메모는 화면을 다시 열어도 칸에 있다.
  const unsaved = sent?.on ? sent.note : undefined;
  const typed = recorder === null ? undefined : texts[recorder];
  const text = typed ?? (unsaved === undefined ? (mine?.note ?? "") : (unsaved ?? ""));
  // 건드리지 않은 칸의 글은 보내지 않는다(다른 기기에서 남긴 메모를 지우지 않게).
  const touched = typed !== undefined || unsaved !== undefined;
  const type = (value: string) => {
    // 저장된 글로 되돌린 칸은 잡아 두지 않는다(그 뒤 다른 기기의 메모를 가리지 않게).
    const same = unsaved === undefined && value === (mine?.note ?? "");
    if (recorder) setTexts((t) => ({ ...t, [recorder]: same ? undefined : value }));
  };
  // 거절 알림은 알렸던 메모가 그대로 보일 때만 맞는 말이다.
  const kept =
    mine?.note && saving?.kept?.updatedAt === mine.updatedAt ? saving.kept.line : undefined;
  const change = (on: boolean, note: string | null | undefined) => {
    // 같은 사람의 연타는 한 번만 보낸다(다른 사람의 누름은 막지 않는다).
    if (!recorder || pending) return;
    // 칸에 보이던 글(다시 연 화면의 못 저장한 메모까지)을 쓰던 메모로 잡아 둔다.
    // 메모를 보내지 않는 누름(빈 칸의 하트)은 잡아 둔 빈 글을 놓아 서버 값을 따르게 한다.
    if (touched) setTexts((t) => ({ ...t, [recorder]: note === undefined ? undefined : text }));
    save(recorder, on, note, mine?.updatedAt ?? "", () => {
      // 저장하는 동안 더 쓴 메모는 남긴다.
      if (note === undefined) return;
      setTexts((t) => (t[recorder]?.trim() === (note ?? "") ? { ...t, [recorder]: undefined } : t));
    });
  };

  return (
    <section aria-labelledby="note-family" className="ms-family">
      <h2 id="note-family" className="ms-bodyfont">
        {PLAIN.family}
      </h2>
      <p className="meta">
        {COPY.inApp1} {COPY.inApp2}
      </p>
      <RecorderChips value={recorder} onChange={choose} fb="note.react.who" />
      {recorder === null && <p className="meta">{COPY.pickReactor}</p>}
      <div className="row-center">
        <button
          type="button"
          className="chip ms-heart"
          aria-pressed={pressed}
          disabled={recorder === null}
          data-fb="note.react.heart"
          onClick={() => {
            // 취소할 때는 저장돼 있던 메모를 넘긴다: 그와 다른(쓰던) 글은 칸에 남는다.
            // 켤 때는 쓴 글이 있을 때만 메모를 보낸다(빈 칸은 저장된 메모를 그대로 둔다).
            change(!pressed, pressed ? (mine?.note ?? null) : text.trim() || undefined);
          }}
        >
          <HeartIcon />
          <span>{COPY.heart}</span>
        </button>
      </div>
      {mine?.note && <p className="meta">{COPY.cancelDrops}</p>}
      <textarea
        className="field ms-memo"
        aria-label={COPY.memoLabel}
        placeholder={COPY.memoLabel}
        rows={2}
        value={text}
        disabled={recorder === null}
        data-fb="note.react.memo"
        onChange={(e) => {
          // 한글 조합 중에 자르면 글자가 깨진다: 조합이 끝날 때 자른다.
          type((e.nativeEvent as InputEvent).isComposing ? e.target.value : clip(e.target));
        }}
        onCompositionEnd={(e) => {
          type(clip(e.currentTarget));
        }}
      />
      {Array.from(text).length >= REACTION_NOTE_MAX && (
        <p className="meta" role="status">
          {COPY.memoMax}
        </p>
      )}
      <div className="row-center">
        <button
          type="button"
          className="btn"
          disabled={recorder === null || pending || text.trim() === (mine?.note ?? "")}
          data-fb="note.react.save"
          onClick={() => {
            change(true, text.trim() || null);
          }}
        >
          {LABELS.saveMemo}
        </button>
      </div>
      <UnsavedNotice except={error === undefined ? undefined : key} />
      {pending && (
        <p className="meta" role="status">
          {COPY.saving}
        </p>
      )}
      {(error ?? kept) && (
        <p className="ms-error" role="alert">
          {error ?? kept}
        </p>
      )}
      {reactions.length === 0 ? (
        <p className="meta">{COPY.nobody}</p>
      ) : (
        <ul className="ms-reactions" data-fb="note.react.list">
          {reactions.map((r) => (
            <li key={r.recorder}>
              <HeartIcon />
              <span>
                <strong>{r.recorder}</strong>
                {r.note && <span className="ms-reaction-note">{r.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function NoteFamily({ day }: { day: NoteDay }) {
  return (
    <>
      {day.milestones.length > 0 && (
        <section aria-labelledby="note-milestones">
          <h2 id="note-milestones">{LABELS.candidates}</h2>
          <div className="chip-row">
            {day.milestones.map((m) => (
              <Link
                key={m.id}
                to={`/milestones?age=${String(m.ageMonth)}#${encodeURIComponent(m.id)}`}
                className="ms-chip"
                data-fb="note.candidate"
              >
                {m.text}
              </Link>
            ))}
          </div>
          <p className="meta">{COPY.found}</p>
        </section>
      )}
      <Reactions key={day.date} date={day.date} reactions={day.reactions} />
    </>
  );
}
