import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { suggestReportFromPhoto } from "@/lib/api";
import type { PhotoSuggestion } from "@/lib/found-photo";
import type { ReportType } from "@/lib/types";
import styles from "./found-report.module.css";

export function VisionPhotoAssistant({ url, type, onAccept }: {
  url: string; type: ReportType; onAccept: (hint: PhotoSuggestion) => boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const accept = useRef(onAccept);
  useEffect(() => { accept.current = onAccept; }, [onAccept]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function analyse() {
    if (busy || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true); setMessage("");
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
      if (!proposal) setMessage("No extra details found. You can keep editing.");
      else if (accept.current(proposal)) setMessage("AI details added. Check them before publishing.");
      else setMessage("Your details are unchanged. Review them in the next steps.");
    } catch {
      if (!request.signal.aborted) setMessage("AI is unavailable. You can still enter your own details.");
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return <section className={styles.vision} aria-label="AI photo description">
    {message ? <small role="status">{message}</small> : <>
      <small>Only use an item photo without faces, documents or personal details. Confirm to send this photo to Cloudflare AI.</small>
      <button type="button" disabled={busy} onClick={() => void analyse()}>
        <Sparkles size={16} aria-hidden />{busy ? "Analysing photo…" : "Confirm and suggest with AI"}
      </button>
    </>}
  </section>;
}
