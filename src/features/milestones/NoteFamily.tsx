// 알림장 상세 아래: 이 날 글에서 고른 이정표 후보와 가족 반응(앱 안에만 남는다).
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { Recorder } from "../../../shared/recorders";
import { HeartIcon } from "../../components/icons";
import { api, errorLine } from "../../lib/api";
import {
  REACTION_NOTE_MAX,
  noteReactionSchema,
  type NoteDay,
  type NoteReaction,
} from "../../lib/notesSchemas";
import { COPY, PLAIN } from "./copy";
import { LABELS } from "./labels";
import { RecorderChips, useRecorder } from "./RecorderPick";
import "./milestones.css";

interface Change {
  recorder: Recorder;
  /** false 면 취소(지우기) */
  on: boolean;
  note: string | null;
}

function Reactions({ date, reactions }: { date: string; reactions: NoteReaction[] }) {
  const qc = useQueryClient();
  const { recorder, choose } = useRecorder();
  /** 기록자별로 쓰던 메모 */
  const [texts, setTexts] = useState<Partial<Record<Recorder, string>>>({});
  const send = useMutation({
    // 연결이 끊겨도 멈춰 있지 않고 실패를 알린다.
    networkMode: "always",
    mutationFn: async ({ recorder: who, on, note }: Change): Promise<NoteReaction | null> => {
      if (on) {
        return api("PUT", `/notes/${date}/reaction`, {
          body: { recorder: who, note },
          schema: noteReactionSchema,
        });
      }
      await api("DELETE", `/notes/${date}/reaction?recorder=${encodeURIComponent(who)}`);
      return null;
    },
    onSuccess: async (saved, change) => {
      const key = ["notes", "day", date];
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<NoteDay>(key, (old) => {
        if (!old) return old;
        const others = old.reactions.filter((r) => r.recorder !== change.recorder);
        return { ...old, reactions: saved ? [...others, saved] : others };
      });
      // 저장하는 동안 더 쓴 메모는 남긴다.
      setTexts((t) =>
        t[change.recorder]?.trim() === (change.note ?? "")
          ? { ...t, [change.recorder]: undefined }
          : t,
      );
    },
  });

  const mine = reactions.find((r) => r.recorder === recorder);
  const pressed =
    send.isPending && send.variables.recorder === recorder ? send.variables.on : !!mine;
  const text = (recorder && texts[recorder]) ?? mine?.note ?? "";
  const change = (on: boolean, note: string | null) => {
    if (recorder && !send.isPending) send.mutate({ recorder, on, note });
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
            change(!mine, mine ? mine.note : text.trim() || null);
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
        maxLength={REACTION_NOTE_MAX}
        value={text}
        disabled={recorder === null}
        data-fb="note.react.memo"
        onChange={(e) => {
          if (recorder) setTexts((t) => ({ ...t, [recorder]: e.target.value }));
        }}
      />
      <div className="row-center">
        <button
          type="button"
          className="btn"
          disabled={recorder === null || send.isPending || text.trim() === (mine?.note ?? "")}
          data-fb="note.react.save"
          onClick={() => {
            change(true, text.trim() || null);
          }}
        >
          {LABELS.saveMemo}
        </button>
      </div>
      {send.isError && (
        <p className="ms-error" role="alert">
          {COPY.saveFailed} {errorLine(send.error)}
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
