import { useEffect, useRef, useState } from "react";
import { COPY } from "../../lib/feedback/copy";
import { nameOf } from "../../lib/feedback/anchorNames";
import { pickOf, type Picked } from "./context";
import "./pin.css";

interface Mark {
  el: Element;
  id: string;
  /** 점선 상자 */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 핀 자리(서로 겹치지 않게 칸에 맞춘다) */
  px: number;
  py: number;
}

const CELL = 28;

/** `data-fb` 가 붙은 보이는 요소의 상자와 핀 자리. */
function measure(): Mark[] {
  const taken = new Set<string>();
  const out: Mark[] = [];
  for (const el of document.querySelectorAll("[data-fb]")) {
    const id = el.getAttribute("data-fb") ?? "";
    const r = el.getBoundingClientRect();
    if (nameOf(id) === undefined || r.width < 4 || r.height < 4) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    const left = Math.max(0, Math.min(r.left, innerWidth - CELL));
    let cx = Math.floor(left / CELL);
    let cy = Math.floor(r.top / CELL);
    const cx0 = cx;
    for (let n = 0; n < 40 && taken.has(`${String(cx)},${String(cy)}`); n++) {
      if ((cx + 2) * CELL <= Math.min(r.right, innerWidth)) cx++;
      else {
        cx = cx0;
        cy++;
      }
    }
    taken.add(`${String(cx)},${String(cy)}`);
    out.push({
      el,
      id,
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      px: cx * CELL + 2,
      py: cy * CELL + 2,
    });
  }
  return out;
}

/** 누른 자리에서 가장 안쪽 `data-fb` 요소. 없으면 화면 뿌리(화면 아이디), 그것도 없으면 null(= 화면 전체). */
function hit(x: number, y: number): Element | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.closest(".fb-ui")) continue;
    const t = el.closest("[data-fb]");
    if (t) return t;
  }
  return document.querySelector("main [data-fb]");
}

const BLOCKED = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "touchend",
  "click",
  "auxclick",
  "submit",
  "focusin",
] as const;

/**
 * 짚기 모드: 배너 + 덮개 층(점선 상자·핀 버튼 + 투명한 잡기 층). `onPick(null)` 은 「화면 전체」.
 * 덮개 밖 이벤트(누르기·제출·포커스)는 문서 capture 단계에서도 막는다. 스크롤은 막지 않는다.
 */
export function PinMode({
  onPick,
  onStop,
}: {
  onPick: (p: Picked | null) => void;
  onStop: () => void;
}) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const bannerRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLParagraphElement>(null);
  const sig = useRef("");

  useEffect(() => {
    // 알림 영역은 비어 있다가 채워져야 읽어 주므로, 마운트 뒤에 글을 넣는다.
    if (liveRef.current) liveRef.current.textContent = COPY.pinGuide;
    bannerRef.current?.focus();
    void import("./FeedbackSheet");
    let frame = 0;
    const run = () => {
      frame = 0;
      const next = measure();
      const s = next.map((m) => [m.id, m.x, m.y, m.w, m.h, m.px, m.py].join()).join(";");
      if (s === sig.current) return;
      sig.current = s;
      setMarks(next);
    };
    const later = () => {
      if (frame === 0) frame = requestAnimationFrame(run);
    };
    run();
    const watch = new MutationObserver(later);
    const main = document.querySelector("main");
    if (main) watch.observe(main, { childList: true, subtree: true });
    addEventListener("resize", later);
    addEventListener("scroll", later, true);

    const stop = (e: Event) => {
      const t = e.target;
      if (t instanceof Element && t.closest(".fb-ui")) return;
      e.stopPropagation();
      e.preventDefault();
      if (e.type === "focusin" && t instanceof HTMLElement) t.blur();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onStop();
      } else if (e.key === "Tab") {
        const all = [
          ...document.querySelectorAll<HTMLElement>(".fb-banner button, .fb-layer button"),
        ];
        const i = all.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      }
    };
    for (const type of BLOCKED) document.addEventListener(type, stop, { capture: true });
    document.addEventListener("keydown", key, true);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      removeEventListener("resize", later);
      removeEventListener("scroll", later, true);
      for (const type of BLOCKED) document.removeEventListener(type, stop, { capture: true });
      document.removeEventListener("keydown", key, true);
    };
  }, [onStop]);

  return (
    <>
      <div className="fb-banner fb-ui" ref={bannerRef} tabIndex={-1}>
        <p aria-live="polite" ref={liveRef} />
        <button
          type="button"
          className="btn"
          onClick={() => {
            onPick(null);
          }}
        >
          {COPY.pinWhole}
        </button>
        <button type="button" className="btn" onClick={onStop}>
          {COPY.pinStop}
        </button>
      </div>
      {/* 키보드는 핀 버튼(Tab·Enter·Space)과 배너 「화면 전체」가 맡고, 이 층은 손가락·마우스용이다. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 키보드 경로는 핀 버튼 */}
      <div
        className="fb-layer fb-ui"
        onClick={(e) => {
          onPick(pickOf(hit(e.clientX, e.clientY)));
        }}
      >
        {marks.map((m, i) => (
          <div
            key={`b${String(i)}`}
            className="fb-box"
            style={{ left: m.x, top: m.y, width: m.w, height: m.h }}
          />
        ))}
        {marks.map((m, i) => (
          <button
            key={`p${String(i)}`}
            type="button"
            className="fb-pin"
            aria-label={nameOf(m.id)}
            style={{ left: m.px, top: m.py }}
            onFocus={() => {
              m.el.scrollIntoView({ block: "nearest" });
            }}
            onClick={(e) => {
              e.stopPropagation();
              onPick(pickOf(m.el));
            }}
          />
        ))}
      </div>
    </>
  );
}
