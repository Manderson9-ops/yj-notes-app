// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 설정 「찾은 자료」: 관리자 기기에서만 그린다(서버도 403 not_admin 으로 막는다). 인용·요약은 글자로만 그린다.
import { useState } from "react";
import {
  DOMAIN_LABELS,
  RESEARCH_COPY,
  TOPIC_DOMAINS,
  type EvidenceState,
  type TopicDomain,
} from "../../../shared/research-consts";
import { Notice } from "../../components/Notice";
import { useAddByUrl, useAdminFound, useDecide, useResearchMe } from "./api";

const TABS: readonly { state: EvidenceState; label: string }[] = [
  { state: "unconfirmed", label: "확인 전" },
  { state: "confirmed", label: "확인함" },
  { state: "discarded", label: "버림" },
];

function AddByUrl() {
  const [url, setUrl] = useState("");
  const [domain, setDomain] = useState<TopicDomain>("other");
  const add = useAddByUrl();
  return (
    <form
      className="research-add"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate(
          { url: url.trim(), domain },
          {
            onSuccess: () => {
              setUrl("");
            },
          },
        );
      }}
    >
      <label>
        주소
        <input
          type="url"
          value={url}
          maxLength={300}
          onChange={(e) => {
            setUrl(e.target.value);
          }}
        />
      </label>
      <label>
        주제 영역
        <select
          value={domain}
          onChange={(e) => {
            setDomain(e.target.value as TopicDomain);
          }}
        >
          {TOPIC_DOMAINS.map((d) => (
            <option key={d} value={d}>
              {DOMAIN_LABELS[d]}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn" disabled={add.isPending || url.trim() === ""}>
        {RESEARCH_COPY.fetch}
      </button>
      {add.isError && <Notice tone="warn">주소를 확인해 주세요.</Notice>}
    </form>
  );
}

export function FoundSettings() {
  const me = useResearchMe();
  const [tab, setTab] = useState<EvidenceState>("unconfirmed");
  const admin = me.data?.admin === true && me.data.enabled;
  const found = useAdminFound(tab, admin);
  const decide = useDecide();
  if (!admin) return null;
  return (
    <section className="settings-section" aria-labelledby="set-found" data-testid="found-settings">
      <h2 id="set-found">찾은 자료</h2>
      <div role="group" aria-label="상태">
        {TABS.map((t) => (
          <button
            key={t.state}
            type="button"
            className="btn"
            aria-pressed={tab === t.state}
            onClick={() => {
              setTab(t.state);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {found.isError && <Notice tone="warn">불러오지 못했어요.</Notice>}
      <ul className="ask-list" data-testid="found-list">
        {found.data?.items.map((f) => (
          <li key={f.id}>
            <span className="meta">
              #{f.id} · {DOMAIN_LABELS[f.domain]} · {f.gapKind}
            </span>
            <br />
            {f.org} · {f.title}{" "}
            <a href={f.url} target="_blank" rel="noopener noreferrer">
              열기
            </a>
            <span className="meta"> ({f.host})</span>
            {f.quotes.map((q, i) => (
              <blockquote key={`${String(f.id)}-${String(i)}`}>{q}</blockquote>
            ))}
            {f.summary !== null && <p className="meta">{f.summary}</p>}
            {f.movedAt !== null && (
              <p className="meta">정식 근거 DB 로 옮긴 날: {f.movedAt.slice(0, 10)}</p>
            )}
            {f.movedAt === null && (
              <p>
                {f.status !== "confirmed" && (
                  <button
                    type="button"
                    className="btn"
                    disabled={decide.isPending}
                    onClick={() => {
                      decide.mutate({ id: f.id, decision: "confirm" });
                    }}
                  >
                    {RESEARCH_COPY.confirm}
                  </button>
                )}{" "}
                {f.status !== "discarded" && (
                  <button
                    type="button"
                    className="btn"
                    disabled={decide.isPending}
                    onClick={() => {
                      decide.mutate({ id: f.id, decision: "discard" });
                    }}
                  >
                    {RESEARCH_COPY.discard}
                  </button>
                )}
              </p>
            )}
          </li>
        ))}
      </ul>
      <AddByUrl />
    </section>
  );
}

/** 설정 맨 아래 한 줄: 관리자가 PC 에서 등록할 이 기기의 표시값(켜짐 여부와 무관). */
export function DeviceTagLine() {
  const me = useResearchMe();
  const tag = me.data?.deviceTag;
  if (!tag) return null;
  return (
    <p className="meta" data-testid="device-tag">
      이 기기의 표시값: {tag}
    </p>
  );
}
