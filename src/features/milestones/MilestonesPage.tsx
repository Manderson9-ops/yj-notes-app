// S44 발달 이정표: 나이별 공식 목록에 가족이 본 대로 답한다. 점수·진행률·판정 문구 없음(docs/01 P1).
import { useEffect, useRef } from "react";
import {
  Link,
  NavigationType,
  useLocation,
  useNavigationType,
  useSearchParams,
} from "react-router-dom";
import { CDC_ACT_EARLY_URL } from "../../../shared/milestone-source";
import { ChipRadioGroup } from "../../components/ChipRadioGroup";
import { Notice } from "../../components/Notice";
import { Screen } from "../../components/Screen";
import { Skeleton } from "../../components/motion";
import type { Answer } from "../../lib/milestoneSchemas";
import { useTapGuard } from "../../lib/tapGuard";
import { LoadError } from "../library/LoadError";
import { agesOf, selectedAge } from "./age";
import { useCheckSaver, useMilestones } from "./api";
import { COPY, PLAIN } from "./copy";
import { LABELS } from "./labels";
import { MilestoneCard } from "./MilestoneCard";
import { RecorderChips, RecorderLine, useRecorder } from "./RecorderPick";
import { UnsavedNotice } from "./UnsavedNotice";
import "./milestones.css";

/** 깨진 `#` 조각(`#%` 등)은 없는 것으로 다룬다(library/anchor.ts 와 같은 처리). */
function decodeHash(hash: string): string {
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return "";
  }
}

export default function MilestonesPage() {
  const q = useMilestones();
  useTapGuard(!!q.data);
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const hashId = decodeHash(location.hash);
  // 같은 항목 링크를 다시 눌러도 가도록 이동마다 구분한다.
  const jump = hashId === "" ? "" : `${location.key} ${hashId}`;
  const { recorder, choose, wasUnset } = useRecorder();
  const { state, save, latest } = useCheckSaver();
  const pickRef = useRef<HTMLDivElement>(null);
  const jumped = useRef("");
  const topped = useRef("");
  const back = useNavigationType() === NavigationType.Pop;
  const data = q.data;
  const age = data ? selectedAge(data, params.get("age"), hashId) : null;

  // `#번호` 로 들어오면 그 항목으로 간다(자료가 온 뒤 한 번).
  useEffect(() => {
    if (!data || jump === "" || jumped.current === jump) return;
    const el = document.getElementById(hashId);
    if (!el) {
      // 목록에 없는 번호면 앞 화면의 자리에 남지 않게 맨 위에서 연다(뒤로 가기는 그대로).
      if (!back && topped.current !== jump && !data.items.some((i) => i.id === hashId)) {
        topped.current = jump;
        window.scrollTo({ top: 0, behavior: "instant" });
      }
      return;
    }
    jumped.current = jump;
    el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
  }, [data, hashId, jump, age, back]);

  const answer = (id: string, value: Answer | null) => {
    if (recorder === null) {
      pickRef.current?.querySelector("button")?.focus();
      return;
    }
    // 이미 고른 답을 다시 누르면 보내지 않는다(답한 사람·날짜가 까닭 없이 바뀌지 않게). 실패한 뒤에는 다시 보낸다.
    // 방금 누른 값이 아직 안 그려졌을 수 있어 누르는 순간의 저장 상태를 본다.
    const entry = latest(id);
    const shown = entry?.draft
      ? entry.draft.answer
      : data?.items.find((i) => i.id === id)?.check?.answer;
    // 다른 가족이 그사이 바꿨을 수 있으니 서버 값은 다시 읽는다.
    if (value !== null && value === shown && entry?.error === undefined) {
      if (!entry?.draft) void q.refetch();
      return;
    }
    // 「답 지우기」 단추는 사라지므로 초점을 그 항목 카드에 둔다(문서 처음으로 가지 않게).
    if (value === null) document.getElementById(id)?.focus({ preventScroll: true });
    save(id, value, recorder);
  };

  const items = data?.items.filter((i) => i.ageMonth === age) ?? [];
  const domains = [...new Set(items.map((i) => i.domain))];

  return (
    <Screen fb="milestones">
      <Link to="/library" className="link" data-fb="milestones.back">
        {COPY.back}
      </Link>
      <h1>{LABELS.title}</h1>
      <UnsavedNotice />
      <p className="ms-intro">
        {COPY.intro1}
        <br />
        {COPY.intro2}
      </p>
      {wasUnset ? (
        <div ref={pickRef} className="ms-pick">
          <p>{COPY.pickRecorder}</p>
          <RecorderChips value={recorder} onChange={choose} fb="milestones.who" />
        </div>
      ) : (
        <RecorderLine
          recorder={recorder}
          onChange={choose}
          fb="milestones.who"
          change={{ fb: "milestones.who.change" }}
        />
      )}
      {items.some((i) => i.candidates.length > 0) && (
        <p className="meta">
          {COPY.candidateNote1} {COPY.candidateNote2}
        </p>
      )}
      {q.isPending ? (
        <Skeleton card />
      ) : !data ? (
        <LoadError error={q.error} onRetry={() => void q.refetch()} />
      ) : age === null ? (
        <p className="muted" data-fb="milestones.empty">
          {COPY.empty}
        </p>
      ) : (
        <>
          {data.ageMonths !== null && (
            <p className="meta">
              {COPY.basisHead} {data.ageMonths}
              {COPY.months}
            </p>
          )}
          <ChipRadioGroup
            options={agesOf(data).map((a) => ({
              value: String(a),
              label: `${String(a)}${COPY.months}`,
            }))}
            value={String(age)}
            onChange={(v) => {
              setParams({ age: v }, { replace: true });
            }}
            label={COPY.ageGroup}
            fb="milestones.age"
          />
          {domains.map((domain) => (
            <section key={domain} aria-label={domain}>
              {/* 영역 이름은 자료에서 와 장식 글꼴에 없는 글자가 섞일 수 있다 */}
              <h2 className="ms-bodyfont">{domain}</h2>
              <div className="card-stack">
                {items
                  .filter((i) => i.domain === domain)
                  .map((item) => (
                    <MilestoneCard
                      key={item.id}
                      item={item}
                      draft={state[item.id]?.draft}
                      error={state[item.id]?.error}
                      onAnswer={(v) => {
                        answer(item.id, v);
                      }}
                    />
                  ))}
              </div>
            </section>
          ))}
          <p>
            <Link
              to={`/milestones/summary?age=${String(age)}`}
              className="btn ms-bodyfont"
              data-fb="milestones.summary"
            >
              {PLAIN.summaryTitle}
            </Link>
          </p>
        </>
      )}
      <div className="ms-consult" data-testid="ms-consult">
        <Notice tone="info">
          <span>
            {COPY.consultHead} {COPY.consult1} {COPY.consult2} {COPY.consult3}
          </span>{" "}
          <span>{COPY.notScreening}</span>{" "}
          <a
            className="link"
            href={CDC_ACT_EARLY_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-fb="milestones.consult"
          >
            {COPY.original}
          </a>
        </Notice>
      </div>
    </Screen>
  );
}
