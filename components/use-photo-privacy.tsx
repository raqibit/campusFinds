import { useEffect, useState } from "react";
import { checkPhoto } from "@/lib/photo-privacy";

export function usePhotoPrivacy(files: File[]) {
  const [result, setResult] = useState<{ files: File[]; warnings: string[]; reviewed: boolean }>();
  useEffect(() => {
    if (!files.length) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function scan() {
      const warnings: string[] = [];
      for (const [index, file] of files.entries()) {
        const flags = await Promise.race([
          checkPhoto(file).catch(() => ["unable to check"]),
          new Promise<string[]>(resolve => { timer = setTimeout(() => resolve(["unable to check"]), 3500); }),
        ]);
        clearTimeout(timer!);
        if (cancelled) return;
        if (flags.length) warnings.push("Photo " + (index + 1) + " — " + flags.join(", "));
      }
      setResult({ files, warnings, reviewed: false });
    }
    void scan();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [files]);
  const pending = !!files.length && result?.files !== files;
  const flagged = result?.files === files && result.warnings.length > 0;
  const notice = pending ? <p role="status">Checking photos on this device…</p> : flagged ?
    <div className="lost-duplicates"><p role="alert">{result.warnings.join(". ")}. Cover private details or remove the photo.</p>
      <label><input type="checkbox" checked={result.reviewed} onChange={event => setResult({ ...result, reviewed: event.target.checked })} />
        I checked these photos and they are safe to share publicly.</label>
    </div> : files.length ? <p className="workflow-note">Check faces, names, numbers and codes before sharing. Automatic checks can miss them.</p> : null;
  return { notice, blocked: pending || (flagged && !result.reviewed), allowAI: !pending && !flagged };
}
