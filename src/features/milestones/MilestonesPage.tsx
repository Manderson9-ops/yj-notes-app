// S44 발달 이정표: 나이별 공식 목록에 가족이 본 대로 답한다. 점수·진행률·판정 문구 없음(docs/01 P1).
import { useEffect, useRef } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CDC_ACT_EARLY_URL } from "../../../shared/milestone-source";
import { ChipRadioGroup } from "../../components/ChipRadioGroup";
import { Notice } from "../../components/Notice";
import { Screen } from "../../components/Screen";
import { Skeleton } from "../../components/motion";
import type { Answer } from "../../lib/milestoneSchemas";
import { LoadError } from "../library/LoadError";
import { agesOf, selectedAge } from "./age";
import { useCheckSaver, useMilestones } from "./api";
import { COPY, PLAIN } from "./copy";
import { LABELS } from "./labels";
import { MilestoneCard } from "./MilestoneCard";
import { RecorderChips, useRecorder } from "./RecorderPick";
import "./milestones.css";

export default function MilestonesPage() {
  const q = useMilestones();
  const [params, setParams] = useSearchParams();
  const hashId = decodeURIComponent(useLocation().hash.slice(1));
  const { recorder, choose, wasUnset } = useRecorder();
  const { drafts, errors, save } = useCheckSaver();
  const pickRef = useRef<HTMLDivElement>(null);
  const jumped = useRef("");
  const data = q.data;
  const age = data ? selectedAge(data, params.get("age"), hashId) : null;

  // `#번호` 로 들어오면 그 항목으로 간다(자료가 온 뒤 한 번).
  useEffect(() => {
    if (!data || hashId === "" || jumped.current === hashId) return;
    const el = document.getElementById(hashId);
    if (!el) return;
    jumped.current = hashId;
    el.scrollIntoView({ block: "start" });
    el.focus({ preventScroll: true });
  }, [data, hashId, age]);

  const answer = (id: string, value: Answer | null) => {
    if (recorder === null) {
      pickRef.current?.querySelector("button")?.focus();
      return;
    }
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
      <p className="ms-intro">
        {COPY.intro1}
        <br />
        {COPY.intro2}
      </p>
      {wasUnset && (
        <div ref={pickRef} className="ms-pick">
          <p>{COPY.pickRecorder}</p>
          <RecorderChips value={recorder} onChange={choose} fb="milestones.who" />
        </div>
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
              <h2>{domain}</h2>
              <div className="card-stack">
                {items
                  .filter((i) => i.domain === domain)
                  .map((item) => (
                    <MilestoneCard
                      key={item.id}
                      item={item}
                      draft={drafts[item.id]}
                      error={errors[item.id]}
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
