// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼 글자는 lib/ask/labels.ts 에 있다.
import { useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ASK_BODY_MAX } from "../../../shared/ask-schema";
import { detectCrisis, isCrisisOnly } from "../../../server/ask/crisis";
import { detectRedFlag } from "../../../server/ask/redflags";
import type { CrisisKind } from "../../../shared/crisis";
import { ApiError } from "../../lib/api";
import { useAskTurn, type AskDetail } from "../../lib/ask/api";
import { COPY } from "../../lib/ask/copy";
import { LABELS } from "../../lib/ask/labels";
import { lockKind, type LockKind } from "../../lib/ask/thread";
import { getDefaultRecorder } from "../../lib/logs/ids";
import { MenuIcon } from "../icons";
import { Notice } from "../Notice";
import { CrisisCard } from "./CrisisCard";
import { RedFlagCard } from "./RedFlagCard";

/** 보내기 실패를 고정 문구로(서버 응답의 error 값으로 가른다 — 본문·SQL 은 화면에 내지 않는다). */
export function turnErrorLine(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "too_many") return `${COPY.many1} ${COPY.many2}`;
    if (e.code === "turn_limit") return COPY.turnLimitServer;
    if (e.code === "turn_active") return COPY.turnBusy;
    if (e.code === "question_busy") return COPY.turnNotDone;
  }
  return COPY.sendFail;
}

const LOCK_TEXT: Record<LockKind, string> = {
  first: COPY.lockFirst,
  failed: COPY.fail2,
  reply: COPY.lockReply,
  card: COPY.lockCard,
  limit: COPY.lockLimit,
};

/** 이 글자 수부터 입력 줄 위에 「n / 1000」을 보인다. */
const COUNT_FROM = 800;
const FIELD_MIN = 48;
const FIELD_MAX = 104;

/**
 * 화면 맨 아래 한 줄(메뉴 · 입력 · 보내기). 비어 있을 때 높이 64px 이하, 누르는 곳 48px 이상.
 * 잠금(lock) 중에는 보내기를 막는다 — 글은 미리 써 둘 수 있고, 위급 신호가 있는 글만 어떤 잠금에서도 보낼 수 있다(서버도 같다).
 * 잠금 이유는 글을 쓰기 시작하면 줄 위에 보이고, 화면 낭독기에는 늘 전한다. 위급 낱말을 쓰면 줄 위에 119 안내가 바로 뜬다.
 */
export function DockForm({
  value,
  onChange,
  onSend,
  onMenu,
  lock,
  sending,
  red,
  crisis = [],
  crisisOnly = false,
  status,
  onNewBelow,
  idBase = "ask-chat",
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onMenu: () => void;
  lock: LockKind | null;
  sending: boolean;
  red: boolean;
  /** 쓰는 글에서 본 부모 위기 종류(T-K1). */
  crisis?: readonly CrisisKind[];
  /** 위급 신호가 자해·학대뿐이라 위급 카드 대신 위기 카드만 보인다. */
  crisisOnly?: boolean;
  /** 실패 같은 알림(줄 위에 보인다). */
  status?: ReactNode;
  /** 새 말·새 답이 보이지 않는 아래쪽에 왔을 때 줄 위에 띄우는 「아래에 새 글이 있어요」(없으면 그리지 않는다). */
  onNewBelow?: () => void;
  /** 한 화면에 입력 줄이 둘 이상일 때(디자인 미리보기) id 가 겹치지 않게. */
  idBase?: string;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const blocked = lock !== null && !red;
  const canSend = value.trim() !== "" && !sending && !blocked;
  const lockText = lock === null ? "" : `${LOCK_TEXT[lock]}${red ? ` · ${COPY.lockRedOk}` : ""}`;
  // 48px 에서 시작해 글에 따라 3줄(104px)까지 커진다
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${String(Math.min(Math.max(el.scrollHeight, FIELD_MIN), FIELD_MAX))}px`;
  }, [value]);
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (canSend) onSend();
  };
  return (
    <div className="ask-dock" data-testid="ask-dock">
      {onNewBelow && (
        <button
          type="button"
          className="btn ask-newbelow ask-bodyfont"
          data-fb="ask-detail.newbelow"
          data-testid="ask-newbelow"
          onClick={onNewBelow}
        >
          {COPY.newBelow}
        </button>
      )}
      {red && !crisisOnly && <RedFlagCard hideAfter />}
      {crisis.length > 0 && (
        <>
          <CrisisCard kinds={crisis} />
          <p className="meta">{COPY.familyWrite}</p>
        </>
      )}
      <p
        id={`${idBase}-lock`}
        role="status"
        aria-live="polite"
        className={value === "" ? "sr-only" : "ask-lock"}
        data-testid="ask-chat-lock"
      >
        {lockText}
      </p>
      {status}
      {value.length >= COUNT_FROM && (
        <p className="meta ask-count" data-testid="ask-chat-count">
          {String(value.length)} / {String(ASK_BODY_MAX)}
        </p>
      )}
      <form onSubmit={submit} aria-label="이어서 묻기" className="ask-dock-form">
        <button
          type="button"
          className="btn ask-dock-btn ask-bodyfont"
          data-fb="ask-detail.menu"
          aria-haspopup="dialog"
          onClick={onMenu}
        >
          <MenuIcon />
          <span>{COPY.menuBtn}</span>
        </button>
        <label htmlFor={`${idBase}-body`} className="sr-only">
          {COPY.chatLabel}
        </label>
        <textarea
          ref={field}
          id={`${idBase}-body`}
          className="ask-dock-field"
          data-fb="common.chat.body"
          rows={1}
          maxLength={ASK_BODY_MAX}
          placeholder={COPY.dockPlace}
          value={value}
          aria-describedby={`${idBase}-lock`}
          onChange={(e) => {
            onChange(e.target.value);
          }}
        />
        <button
          type="submit"
          className="btn btn-primary ask-dock-btn"
          data-fb="common.chat.send"
          disabled={!canSend}
        >
          {sending ? LABELS.chatSending : LABELS.chatSend}
        </button>
      </form>
    </div>
  );
}

/** 이어서 묻기 한 줄(상세 화면): 보내기 요청과 위급 판정·잠금을 이 안에서 다룬다. */
export function AskDock({
  detail,
  onMenu,
  onSent,
  onNewBelow,
}: {
  detail: AskDetail;
  onMenu: () => void;
  /** 아래에 새 글이 와 있을 때만 주어진다. */
  onNewBelow?: () => void;
  /** 글이 서버에 들어갔다(같은 질문의 턴이 생겼다). 부모가 새 글까지 따라 내려가게 한다. */
  onSent: () => void;
}) {
  const id = detail.question.id;
  const navigate = useNavigate();
  const send = useAskTurn(id);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  const { redFlag: red, rules } = detectRedFlag(text);
  const crisis = detectCrisis(text).kinds;

  const submit = () => {
    const by = getDefaultRecorder() ?? "가족";
    send.mutate(
      { body: text.trim(), askedBy: by },
      {
        onSuccess: (res) => {
          setText("");
          if (res.kind === "newQuestion") {
            // 질문이 아직 끝나지 않았을 때의 위급 후속: 서버가 새 위급 질문으로 만들었다 — 그 질문의 경고 화면으로 간다.
            void navigate(`/ask/${String(res.newQuestionId)}`);
            return;
          }
          setSent(true);
          onSent();
        },
      },
    );
  };

  return (
    <DockForm
      value={text}
      onChange={(v) => {
        setText(v);
        setSent(false);
        if (send.isError) send.reset();
      }}
      onSend={submit}
      onMenu={onMenu}
      lock={lockKind(detail)}
      sending={send.isPending}
      red={red}
      crisis={crisis}
      crisisOnly={isCrisisOnly(crisis, rules)}
      {...(onNewBelow ? { onNewBelow } : {})}
      status={
        <>
          {sent && !send.isError && !send.isPending && (
            <p className="sr-only" role="status" data-testid="ask-chat-sent">
              {COPY.chatSent}
            </p>
          )}
          {send.isError && (
            <div role="alert">
              <Notice tone="warn">{turnErrorLine(send.error)}</Notice>
            </div>
          )}
        </>
      }
    />
  );
}
