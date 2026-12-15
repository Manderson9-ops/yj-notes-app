// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts). 제목·버튼은 본문 글꼴(.ask-bodyfont)로 그린다.
import { useEffect, useId, useRef, type ReactNode } from "react";
import { COPY } from "../../lib/ask/copy";

/**
 * 아래에서 올라오는 시트 껍데기: 브라우저 <dialog> 모달이라 포커스 가두기·Esc 닫기·닫은 뒤 포커스 복귀(누르던 자리로)를 브라우저가 한다.
 * 제목·닫기 버튼 + 배경(dialog 바깥 어두운 곳)을 눌러도 닫힌다. 닫혀 있어도 안의 글(초안)은 지워지지 않는다.
 */
export function AskSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  // 배경(::backdrop)을 누르면 dialog 자신이 클릭 대상이 된다: 안쪽 글을 누른 것과 가려 닫는다
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => {
      if (e.target === d) onClose();
    };
    d.addEventListener("click", onClick);
    return () => {
      d.removeEventListener("click", onClick);
    };
  }, [onClose]);
  // 시트가 열리거나 한 가지 일에서 다른 일로 바뀌면 제목으로 포커스를 옮긴다(제목을 읽어 준다)
  useEffect(() => {
    if (open) titleRef.current?.focus();
  }, [open, title]);
  return (
    <dialog
      ref={ref}
      className="ask-sheet"
      aria-labelledby={titleId}
      data-testid="ask-sheet"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="ask-sheet-in">
        <div className="ask-sheet-head">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className="ask-bodyfont">
            {title}
          </h2>
          <button
            type="button"
            className="btn ask-bodyfont"
            data-fb="ask-detail.sheet.close"
            onClick={onClose}
          >
            {COPY.closeBtn}
          </button>
        </div>
        <div className="ask-sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
