import { useId } from "react";
import { useHistoryRangeCopy } from "./historyRange";

/** UKSEV custom range: two 0px-corner hairline date inputs (pre-filled) plus a 查询 button; calm inline hint on invalid input. */
export function CustomRangeFields({
  from,
  to,
  hint,
  onFrom,
  onTo,
  onApply,
}: {
  from: string;
  to: string;
  hint: string | null;
  onFrom(v: string): void;
  onTo(v: string): void;
  onApply(): void;
}) {
  const RANGE_COPY = useHistoryRangeCopy();
  const id = useId();
  const hintId = id + "-hint";
  return (
    <form
      className="range-custom"
      aria-label={RANGE_COPY.custom}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onApply();
      }}
    >
      <div className="pair">
        <div className="fld">
          <label htmlFor={id + "-from"}>{RANGE_COPY.from}</label>
          <input id={id + "-from"} type="date" value={from} onChange={(e) => onFrom(e.target.value)} />
        </div>
        <div className={hint ? "fld err" : "fld"}>
          <label htmlFor={id + "-to"}>{RANGE_COPY.to}</label>
          <input
            id={id + "-to"}
            type="date"
            value={to}
            onChange={(e) => onTo(e.target.value)}
            aria-invalid={hint ? true : undefined}
            aria-describedby={hint ? hintId : undefined}
          />
        </div>
      </div>
      <div className="range-custom-act">
        <button type="submit" className="btn ghost sm">
          {RANGE_COPY.apply}
        </button>
        {hint && (
          <p className="hintline range-hint" id={hintId} role="status">
            {hint}
          </p>
        )}
      </div>
    </form>
  );
}
