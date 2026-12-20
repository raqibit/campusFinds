import { useEffect, useRef, useState } from "react";
import { browserApiBase } from "@/lib/client-config";
import { dateLabel, message, staffRead } from "./access";

const categories = {
  public: "Visible in Browse",
  samples: "Sample reports",
  trash: "In trash",
  archivedOrRejected: "Archived or rejected",
  outsideBinding: "Outside the campus binding",
  missingReporter: "Missing reporter link",
};

type Result = { counts: Record<keyof typeof categories, number>; sampledItemsHidden: boolean; checkedAt: string };

export function ReportHealth() {
  const [result, setResult] = useState<Result>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function check() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError("");
    setResult(undefined);
    try {
      const data = await staffRead<Result>("report-health", controller.signal);
      if (!controller.signal.aborted) setResult(data);
    } catch (issue) {
      if (!controller.signal.aborted) setError(message(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  return <>
    <button type="button" disabled={loading} onClick={check}>{loading ? "Checking reports…" : "Check report visibility"}</button>
    {error && <p role="alert">{error}</p>}
    {result && <div className="staff-measure" role="status">
      <h3>Report visibility</h3>
      <p>{browserApiBase() === "/api" ? "Through this website’s API proxy" : "Direct API · " + browserApiBase()}</p>
      <dl className="staff-queues">
        {Object.entries(categories).map(([key, label]) => <div key={key}>
          <dt>{label}</dt><dd>{result.counts[key as keyof typeof categories]}</dd>
        </div>)}
      </dl>
      <p>{result.sampledItemsHidden ? "Production excludes samples." : "This environment allows samples."} Clear all Browse filters before comparing the visible count. Categories can overlap.</p>
      <small>Checked {dateLabel(result.checkedAt)} WAT. No reports were changed.</small>
    </div>}
  </>;
}
