// 기록자: 기본 기록자가 있으면 그대로 쓰고, 고르면 이 기기에 기억한다(기록 입력과 같은 규칙).
import { useState } from "react";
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
