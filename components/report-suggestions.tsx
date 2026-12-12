import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiConfigured, searchReports, type ApiReport } from "@/lib/api";
import type { ReportDraft } from "@/lib/report-draft";
import { findCampusLandmark } from "@/server/src/config/campus-landmarks";

export function ReportSuggestions({ draft, waiting }: { draft: ReportDraft; waiting?: boolean }) {
  const [items, setItems] = useState<ApiReport[]>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController>(undefined);
  const opposite = draft.type === "lost" ? "found" : "lost";

  useEffect(() => () => request.current?.abort(), []);

  if (!apiConfigured) return null;

  async function check() {
    if (request.current || !draft.category) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      const landmark = findCampusLandmark(draft.location)?.name;
      const result = await searchReports({ category: draft.category, type: opposite, landmark, limit: 12, signal: controller.signal });
      if (controller.signal.aborted) return;
      const terms = new Set(draft.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
      const overlap = (item: ApiReport) => (item.title.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
        .filter(word => terms.has(word)).length;
      const active = result.data.filter(item => item.status === "open" || item.status === "matched");
      setItems(active.sort((a, b) => overlap(b) - overlap(a)).slice(0, 3));
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Related reports could not be loaded.");
    } finally {
      request.current = undefined;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="publish-summary" aria-label="Related campus reports">
    <button type="button" className="secondary-app-button" disabled={waiting || loading || !draft.category} onClick={() => void check()}>
      {loading ? "Checking campus reports…" : `Check ${opposite} reports`}
    </button>
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && <p role="status">No active {opposite} reports matched this category and location.</p>}
    {!!items?.length && <ul>{items.map(item => <li key={item._id}>
      <Link href={`/?report=${encodeURIComponent(item._id)}`} target="_blank" rel="noopener">
        {item.title}
      </Link>
      <small> · {item.location.label}</small>
    </li>)}</ul>}
  </section>;
}
