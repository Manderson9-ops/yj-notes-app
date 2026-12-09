// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
// 설정 「찾은 자료」: 관리자 기기에서만 그린다(서버도 403 not_admin 으로 막는다). 인용·요약은 글자로만 그린다.
import { useState } from "react";
import type { EvidenceState } from "../../../shared/research-consts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Notice } from "../../components/Notice";
import type { AdminFound, ResearchMe } from "../../../shared/research-view.ts";
import { api, errorLine } from "../../lib/api";

// 같은 출처 서버의 응답이라 모양 검사는 하지 않고 형만 붙인다(번들 한도).
const meParse = { parse: (x: unknown) => x as ResearchMe };
const foundParse = { parse: (x: unknown) => x as AdminFound };

/** 이 기기의 표시값·관리자 기기인가·켜짐인가. 실패하면 꺼짐으로 본다(화면 요소를 그리지 않는다). */
function useResearchMe() {
  return useQuery({
    queryKey: ["research", "me"],
    queryFn: () => api("GET", "/research/me", { schema: meParse }),
    retry: false,
  });
}

/** 근거로 넣기·버리기·주소 넣기. 성공하든 실패하든 목록을 다시 본다. */
function useFoundPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { path: string; body: unknown }) => api("POST", v.path, { body: v.body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["research", "found"] });
    },
  });
}

const LABEL = { confirm: "근거로 넣기", discard: "버리기" } as const;

const TABS: readonly { state: EvidenceState; label: string }[] = [
  { state: "unconfirmed", label: "확인 전" },
  { state: "confirmed", label: "확인함" },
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
          <li key={f.id}>
            <span className="meta">
              #{f.id} · {f.domainLabel} · {f.gapKind}
            </span>
            <br />
            {f.org} · {f.title}{" "}
            <a
              href={f.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${f.title} 열기`}
            >
              열기
            </a>
            <span className="meta">
              {" "}
              ({f.host}) · 받아온 날 {f.fetchedAt.slice(0, 10)}
            </span>
            {f.quotes.map((q, i) => (
              <blockquote key={`${String(f.id)}-${String(i)}`}>{q}</blockquote>
            ))}
            {f.summary !== null && <p className="meta">{f.summary}</p>}
            {post.error && f.movedAt === null && (
              <Notice tone="warn">{errorLine(post.error)}</Notice>
            )}
            {f.movedAt === null && (
              <p>
                {(["confirm", "discard"] as const).map((d) =>
                  f.status === (d === "confirm" ? "confirmed" : "discarded") ? null : (
                    <button
                      key={d}
                      type="button"
                      className="btn"
                      disabled={post.isPending}
                      onClick={() => {
                        post.mutate({
                          path: `/evidence-found/${String(f.id)}/decision`,
                          body: { decision: d },
                        });
                      }}
                    >
                      {LABEL[d]}
                    </button>
                  ),
                )}
              </p>
            )}
          </li>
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
