// 기록자: 기본 기록자가 있으면 그대로 쓰고, 고르면 이 기기에 기억한다(기록 입력과 같은 규칙).
import { useEffect, useRef, useState } from "react";
import type { FbId } from "../../../shared/feedback-anchors";
import { RECORDERS, type Recorder } from "../../../shared/recorders";
import { ChipRadioGroup } from "../../components/ChipRadioGroup";
import { getDefaultRecorder, setDefaultRecorder } from "../../lib/logs/ids";
import { COPY } from "./copy";

export function useRecorder() {
  const [recorder, set] = useState<Recorder | null>(
    () => RECORDERS.find((r) => r === getDefaultRecorder()) ?? null,
  );
  /** 처음에 기본 기록자가 없었는가(고른 뒤에도 칩을 남겨 고칠 수 있게) */
  const [wasUnset] = useState(recorder === null);
  const choose = (r: Recorder) => {
    set(r);
    setDefaultRecorder(r);
  };
  return { recorder, choose, wasUnset };
}

/** 정해진 기록자를 답하기 전에 보인다. 「바꾸기」를 누르면 칩을 연다. */
export function RecorderLine({
  recorder,
  onChange,
  fb,
  change,
}: {
  recorder: Recorder | null;
  onChange: (r: Recorder) => void;
  fb: FbId;
  change: { fb: FbId };
}) {
  const [open, setOpen] = useState(false);
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) chips.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  return (
    <>
      <p className="ms-who-line">
        <span>
          {COPY.whoAnswers} {recorder}
        </span>
        <button
          type="button"
          className="btn ms-bodyfont"
          aria-expanded={open}
          data-fb={change.fb}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {COPY.change}
        </button>
      </p>
      {open && (
        <div ref={chips}>
          <RecorderChips value={recorder} onChange={onChange} fb={fb} />
        </div>
      )}
    </>
  );
}

export function RecorderChips({
  value,
  onChange,
  fb,
}: {
  value: Recorder | null;
  onChange: (r: Recorder) => void;
  fb: FbId;
}) {
  return (
    <ChipRadioGroup
      options={RECORDERS.map((r) => ({ value: r, label: r }))}
      value={value}
      onChange={onChange}
      label={COPY.recorderGroup}
      fb={fb}
    />
  );
}
