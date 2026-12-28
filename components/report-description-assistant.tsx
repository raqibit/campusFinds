import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { suggestReportDescription } from "@/lib/api";
import type { ItemCategory, ReportType } from "@/lib/types";

export function ReportDescriptionAssistant({ accountId, type, category, title, description, colour, brand, model, onUse }: {
  accountId: string;
  type: ReportType;
  category: ItemCategory | "";
  title: string;
  description: string;
  colour: string;
  brand: string;
  model: string;
  onUse: (description: string) => void;
}) {
  const [state, setState] = useState<{ key: string; pending?: boolean; description?: string; source?: "ai" | "template"; error?: boolean }>();
  const active = useRef<AbortController | undefined>(undefined);
  const key = JSON.stringify([accountId, type, category, title, description, colour, brand, model]);
  useEffect(() => () => active.current?.abort(), [key]);
  const visible = state?.key === key ? state : undefined;
  if (accountId === "guest" || category === "Identity card") return null;

  async function suggest() {
    if (!category || title.trim().length < 3 || visible?.pending) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState({ key, pending: true });
    try {
      const result = await suggestReportDescription({ type, category, title: title.trim(), details: description.slice(0, 600), colour, brand, model }, controller.signal);
      if (!controller.signal.aborted) setState({ key, ...result });
    } catch {
      if (!controller.signal.aborted) setState({ key, error: true });
    }
  }

  return <section aria-label="Description assistance" className="workflow-note">
    <p>Optional: use our AI provider to suggest wording from the public item fields. Keep personal details and hidden clues out of those fields. Photos and private proof are excluded.</p>
    <button type="button" className="secondary-app-button" onClick={() => void suggest()}
      disabled={!category || title.trim().length < 3 || visible?.pending === true}>
      <Sparkles size={16} aria-hidden="true" /> {visible?.pending ? "Preparing suggestion…" : "Suggest description"}
    </button>
    {visible?.error && <p role="status">Suggestion unavailable. You can continue writing your report.</p>}
    {visible?.description && <div>
      <p role="status"><strong>{visible.source === "ai" ? "AI suggestion" : "Suggested template"}</strong> · Review before using.</p>
      <p>{visible.description}</p>
      <button type="button" className="secondary-app-button" onClick={() => { onUse(visible.description!); setState(undefined); }}>Use suggestion</button>
      <button type="button" className="secondary-app-button" onClick={() => setState(undefined)}>Discard</button>
    </div>}
  </section>;
}
