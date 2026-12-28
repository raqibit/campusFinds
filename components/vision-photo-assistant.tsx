import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { suggestReportFromPhoto } from "@/lib/api";
import type { PhotoSuggestion } from "@/lib/found-photo";
import type { ReportType } from "@/lib/types";
import styles from "./found-report.module.css";

export function VisionPhotoAssistant({ url, type, onAccept }: {
  url: string; type: ReportType; onAccept: (hint: PhotoSuggestion) => void;
}) {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState<PhotoSuggestion | null>(null);
  const [message, setMessage] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function analyse() {
    if (!consent || busy) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true); setMessage(""); setHint(null);
    try {
      const photo = new Image(); photo.src = url; await photo.decode();
      const scale = Math.min(1, 640 / Math.max(photo.naturalWidth, photo.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(photo.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(photo.naturalHeight * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("Could not prepare this photo.");
      context.drawImage(photo, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL("image/jpeg", 0.72);
      canvas.width = canvas.height = 0;
      if (request.signal.aborted) return;
      const proposal = await suggestReportFromPhoto(type, image, request.signal);
      if (request.signal.aborted) return;
      setHint(proposal);
      if (!proposal) setMessage("No safe AI suggestion is available. You can continue and enter the details yourself.");
    } catch {
      if (!request.signal.aborted) setMessage("AI is unavailable or you need to sign in. Continue with your own description.");
    } finally { if (!request.signal.aborted) setBusy(false); }
  }
  return <section className={styles.assist} aria-label="AI photo description">
    <strong><Sparkles size={15} aria-hidden /> Fill details from photo</strong>
    <label className="lost-check"><input type="checkbox" checked={consent} disabled={busy} onChange={event => {setConsent(event.target.checked); if (!event.target.checked) setHint(null);}} />
      I checked that this photo contains only the item, no faces, documents or personal information. Allow Cloudflare AI to analyse it.</label>
    <button type="button" disabled={!consent || busy} onClick={() => void analyse()}>{busy ? "Analysing photo…" : "Suggest item details"}</button>
    {message && <small role="status">{message}</small>}
    {hint && <div><strong>{hint.title} · {hint.category}</strong><p>{hint.description}</p>
      <small>Review before applying. Only blank fields are filled; AI may make mistakes.</small>
      <button type="button" onClick={() => { onAccept(hint); setHint(null); setMessage("Suggested details applied. Check them before publishing."); }}>Use AI details</button>
    </div>}
  </section>;
}
