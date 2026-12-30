// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 설정 「찾은 자료」: 관리자 기기에서만 그린다(서버도 403 not_admin 으로 막는다). 인용·요약은 글자로만 그린다.
import { useState } from "react";
import type { EvidenceState } from "../../../shared/research-consts";
import { useQuery } from "@tanstack/react-query";
import { Notice } from "../../components/Notice";
import { api, errorLine } from "../../lib/api";
import { decisionRequest, FoundItem, foundParse, useFoundPost } from "./FoundParts";
import { useResearchMe } from "./useResearchMe";

const TABS: readonly { state: EvidenceState; label: string }[] = [
  { state: "unconfirmed", label: "안 읽음" },
  { state: "confirmed", label: "읽고 확인함" },
  { state: "discarded", label: "버림" },
];

function AddByUrl({
  domains,
  post,
}: {
  domains: readonly (readonly [string, string])[];
  post: ReturnType<typeof useFoundPost>;
}) {
  const [url, setUrl] = useState("");
  const [domain, setDomain] = useState("other");
  return (
    <form
      className="research-add"
      onSubmit={(e) => {
        e.preventDefault();
        post.mutate(
          { path: "/research/by-url", body: { url: url.trim(), domain } },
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
            setDomain(e.target.value);
          }}
        >
          {domains.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className="btn" disabled={post.isPending || url.trim() === ""}>
        찾아오기
      </button>
    </form>
  );
}

export function FoundSettings() {
  const me = useResearchMe();
  const [tab, setTab] = useState<EvidenceState>("unconfirmed");
  const admin = me.data?.admin === true && me.data.enabled;
  const found = useQuery({
    queryKey: ["research", "found", tab],
    queryFn: () => api("GET", `/research/found?status=${tab}`, { schema: foundParse }),
    enabled: admin,
    retry: false,
  });
  const post = useFoundPost();
  if (!admin) return null;
  return (
    <section className="settings-section" aria-labelledby="set-found" data-testid="found-settings">
      <h2 id="set-found">찾은 자료</h2>
      <div role="group">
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
      <ul className="ask-list" data-testid="found-list">
        {found.data?.items.map((f) => (
          <FoundItem
            key={f.id}
            item={f}
            status={f.status}
            pending={post.isPending}
            error={post.error}
            onDecide={(d) => {
              const r = decisionRequest(f.id, d);
              post.mutate(r);
            }}
          />
        ))}
      </ul>
      {post.error !== null && <Notice tone="warn">{errorLine(post.error)}</Notice>}
      <AddByUrl domains={me.data?.domains ?? []} post={post} />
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
