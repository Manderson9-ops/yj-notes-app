import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";

/**
 * 앱 안 대화상자 틀: <dialog> 모달(포커스 가두기·Esc 닫기는 브라우저가 한다). 열면 제목으로 포커스가 가고,
 * 닫으면 브라우저가 열기 전 포커스 자리로 돌려 준다. 내용은 열려 있을 때만 그린다.
 */
export function FeedbackDialog({
  open,
  title,
  onClose,
  children,
  testId,
  returnFocus,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  /** 닫은 뒤 포커스를 돌려줄 곳(브라우저에 따라 기본 복귀가 안 되기도 한다). */
  returnFocus?: RefObject<HTMLElement | null> | undefined;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      titleRef.current?.focus();
    }
    if (!open && d.open) {
      d.close();
      returnFocus?.current?.focus();
    }
  }, [open, returnFocus]);
  return (
    <dialog
      ref={ref}
      className="dialog fb-dialog"
      aria-labelledby={titleId}
      data-testid={testId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {open && (
        <>
          <h2 id={titleId} ref={titleRef} tabIndex={-1}>
            {title}
          </h2>
          {children}
        </>
      )}
    </dialog>
  );
}
