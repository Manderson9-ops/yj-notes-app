import type { ReactNode } from "react";
import type { FbId } from "../../shared/feedback-anchors";

/** 화면 뿌리(짚기 모드의 화면 아이디, docs/06 §2-4). 상자를 만들지 않아 배치는 그대로다. */
export function Screen({ fb, children }: { fb: FbId; children: ReactNode }) {
  return (
    <div className="fb-root" data-fb={fb}>
      {children}
    </div>
  );
}
