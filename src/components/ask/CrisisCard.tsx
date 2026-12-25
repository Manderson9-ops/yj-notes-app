// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { CONTACT_NAMES, contactsFor, linesFor, type CrisisKind } from "../../../shared/crisis";
import { Notice } from "../Notice";

/**
 * 부모 위기 안내 카드(T-K1, docs/11 §3-12): 진지한 영역(장식·모션 끔) + 안내 줄 + 전화 단추.
 * 답이 오기 전에도, 집 PC 가 꺼져 있어도 먼저 보인다. 애매함(unclear)뿐이면 경고색 없이 차분한 한 줄이다.
 */
export function CrisisCard({ kinds }: { kinds: readonly CrisisKind[] }) {
  const calm = kinds.every((k) => k === "unclear");
  return (
    <div data-tone="serious" className="ask-crisis" data-fb="common.crisis">
      <Notice tone={calm ? "info" : "alert"}>
        {linesFor(kinds).map((line) => (
          <strong key={line} className="ask-crisis-line">
            {line}
          </strong>
        ))}
      </Notice>
      <ul className="ask-crisis-calls">
        {contactsFor(kinds).map((n) => (
          <li key={n}>
            <a className="btn ask-tel ask-bodyfont" href={`tel:${n}`} data-fb="common.crisis.call">
              <strong>{n}</strong> <span>{CONTACT_NAMES[n]}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tel({ n }: { n: string }) {
  return (
    <a className="link ask-callline-tel" href={`tel:${n}`} data-fb="common.callline.tel">
      {n}
    </a>
  );
}

/** 행동 답 카드 맨 아래의 늘 보이는 연락처 한 줄. */
export function CallLine() {
  return (
    <p className="meta ask-callline" data-testid="ask-callline" data-fb="common.callline">
      <span className="ask-callline-item">
        급할 때 <Tel n="119" />
      </span>{" "}
      <span className="ask-callline-item">
        · 학대 신고 <Tel n="112" />
      </span>{" "}
      <span className="ask-callline-item">
        · 마음이 힘들 때 <Tel n="109" />,{" "}
      </span>
      <span className="ask-callline-item">
        <Tel n="1577-0199" />
      </span>
    </p>
  );
}
