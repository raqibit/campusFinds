import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { CompactHeader } from "@/components/campusfind-ui";
import {
  changeBelonging, getBelongingFile, listBelongings, releaseUpload, resolveReport, saveBelonging, uploadFile,
  type ApiBelonging, type ApiSession, type BelongingInput,
} from "@/lib/api";
import { downloadQrLabel } from "@/lib/profile-qr";
import { reportCategories } from "@/server/src/config/report-options";
import type { CreatePrefill, ItemCategory } from "@/lib/types";

const fields = [
  ["brand", "Brand", 60], ["model", "Model", 60], ["colour", "Colour", 40],
  ["serialNumber", "Serial number", 100],
] as const;

export function BelongingsView({ session, onBack, onLost }: { session: ApiSession; onBack: () => void; onLost: (prefill: CreatePrefill) => void }) {
  const [items, setItems] = useState<ApiBelonging[]>();
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<ApiBelonging | "new" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inProgress = useRef(false);
  const token = session.token;
  const tags = session.user.features?.recoveryTags;
  const record = editing !== "new" ? editing : null;

  function reload() { setRevision(value => value + 1); }

  useEffect(() => {
    const controller = new AbortController();
    void listBelongings(token, controller.signal).then(value => {
      if (!controller.signal.aborted) setItems(value);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Could not open your belongings.");
    });
    return () => controller.abort();
  }, [token, revision]);

  async function perform(operation: () => void | Promise<void>) {
    if (inProgress.current) return;
    inProgress.current = true;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (issue) { setError(issue instanceof Error ? issue.message : "This action could not be completed."); }
    finally { setBusy(false); inProgress.current = false; }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = {
      title: String(form.get("title") ?? ""),
      category: String(form.get("category")) as ItemCategory,
      brand: String(form.get("brand") ?? ""),
      model: String(form.get("model") ?? ""),
      colour: String(form.get("colour") ?? ""),
      serialNumber: String(form.get("serialNumber") ?? ""),
      distinguishingFeatures: String(form.get("distinguishingFeatures") ?? ""),
    } satisfies BelongingInput;
    void perform(async () => {
      const inputs: BelongingInput = values;
      const uploaded: Array<{ key: string; purpose: "belonging-photo" | "belonging-proof" }> = [];
      try {
        for (const kind of ["photo", "proof"] as const) {
          const file = form.get(kind);
          const purpose = kind === "photo" ? "belonging-photo" : "belonging-proof";
          const property = kind === "photo" ? "photoKey" : "proofKey";
          if (file instanceof File && file.size > 0) {
            const { key } = await uploadFile(token, file, purpose);
            inputs[property] = key;
            uploaded.push({ key, purpose });
          } else if (form.get("remove-" + kind)) inputs[property] = null;
        }
      } catch (issue) {
        await Promise.allSettled(uploaded.map(file => releaseUpload(token, file.key, file.purpose)));
        throw issue;
      }
      await saveBelonging(token, inputs, record?._id);
      setEditing(null);
      reload();
    });
  }

  function change(item: ApiBelonging, action: "remove" | "recovered" | "new-tag" | "remove-tag") {
    void perform(async () => {
      const latest = item.history[0];
      if (action === "recovered" && latest && ["open", "matched"].includes(latest.status)) {
        await resolveReport(token, latest.id, "self_recovered");
      }
      await changeBelonging(token, item._id, action);
      setConfirmRemove(undefined);
      reload();
    });
  }

  return <main className="mobile-page">
    <CompactHeader title="My belongings" onBack={() => editing ? setEditing(null) : onBack()} backDisabled={busy} />
    <p>Save items privately. If one goes missing, use its basic details to start a lost report.</p>
    {error && <p className="workflow-error" role="alert">{error}</p>}
    {editing ? <form className="mobile-form" onSubmit={save} key={record?._id ?? "new"}>
      <fieldset disabled={busy}>
        <legend>{record ? "Edit belonging" : "Register a belonging"}</legend>
        <label>Item name<input name="title" required minLength={2} maxLength={80} defaultValue={record?.title} /></label>
        <label>Category<select name="category" defaultValue={record?.category ?? "Other"}>{reportCategories.map(category => <option key={category}>{category}</option>)}</select></label>
        {fields.map(([name, label, maximum]) => <label key={name}>{label}<input name={name} maxLength={maximum} defaultValue={record?.[name]} /></label>)}
        <label>Private identifying marks<textarea name="distinguishingFeatures" rows={3} maxLength={500} defaultValue={record?.distinguishingFeatures} /></label>
        <label>Photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
        {record?.hasPhoto && <label><input type="checkbox" name="remove-photo" /> Remove existing photo</label>}
        <label>Proof of ownership<input name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
        {record?.hasProof && <label><input type="checkbox" name="remove-proof" /> Remove existing proof</label>}
        <p>Use a photo or an ownership receipt with payment details covered.</p>
      </fieldset>
      <button type="submit" className="primary-app-button" disabled={busy}>{busy ? "Saving…" : "Save belonging"}</button>
    </form> : <>
      <button type="button" className="primary-app-button" disabled={busy} onClick={() => setEditing("new")}>Add belonging</button>
      {!items && !error && <p role="status">Opening your belongings…</p>}
      {!items && error && <button className="secondary-app-button" type="button" onClick={reload}>Retry</button>}
      {items?.length === 0 && <p className="mobile-empty">Your saved belongings will appear here.</p>}
      {items?.map(item => {
        const latest = item.history[0];
        const active = latest && ["open", "matched", "claimed"].includes(latest.status);
        return <article className="publish-summary" key={item._id}>
          <h2>{item.title}</h2>
          <p>{[item.category, item.brand, item.model, item.colour].filter(Boolean).join(" · ")}</p>
          <small>Registered {new Date(item.createdAt).toLocaleDateString("en-GB")}</small>
          {item.recoveredAt && <p>Marked recovered {new Date(item.recoveredAt).toLocaleDateString("en-GB")}</p>}
          {(item.serialNumber || item.distinguishingFeatures || item.hasPhoto || item.hasProof) && <details>
            <summary>Private item details</summary>
            {item.serialNumber && <p>Serial number {item.serialNumber}</p>}
            {item.distinguishingFeatures && <p>{item.distinguishingFeatures}</p>}
            {(["photo", "proof"] as const).map(kind => (kind === "photo" ? item.hasPhoto : item.hasProof) &&
              <button key={kind} type="button" className="secondary-app-button" disabled={busy} onClick={() => void perform(async () => {
                window.location.assign(await getBelongingFile(token, item._id, kind));
              })}>Download {kind}</button>)}
          </details>}
          {item.history.length > 0 && <details>
            <summary>Report history</summary>
            <ul>{item.history.map(row => <li key={row.id}>{row.title} · {row.status}</li>)}</ul>
          </details>}
          <div className="belonging-actions">
            <button type="button" className="secondary-app-button" disabled={busy} onClick={() => setEditing(item)}>Edit</button>
            {!active && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => onLost({
              type: "lost", skipTypeStep: true, belongingId: item._id, title: item.title, category: item.category,
              attributes: { brand: item.brand, model: item.model, colour: item.colour },
            })}>Mark as lost</button>}
            {latest?.status !== "claimed" && <button type="button" className="secondary-app-button" disabled={busy} onClick={() => change(item, "recovered")}>Mark as recovered</button>}
            <button type="button" className="secondary-app-button" disabled={busy} onClick={() => setConfirmRemove(item._id)}>Remove</button>
          </div>
          {confirmRemove === item._id && <div className="settings-confirm">
            <p>Remove this belonging and deactivate its recovery tag?</p>
            <button type="button" className="student-danger-button" disabled={busy} onClick={() => change(item, "remove")}>Remove belonging</button>
            <button type="button" className="secondary-app-button" onClick={() => setConfirmRemove(undefined)}>Keep belonging</button>
          </div>}
          {tags && <details>
            <summary>Recovery tag</summary>
            {item.tag ? <>
              <p>Replacing the label deactivates the previous one.</p>
              <div className="belonging-actions">
                <button type="button" className="secondary-app-button" onClick={() => void perform(() => {
                  const url = new URL("/recovery-tag#" + item.tag, window.location.origin);
                  downloadQrLabel(url.href, "campusfind-recovery-label.png");
                })}>Download QR label</button>
                <Link href={`/recovery-tag#${item.tag}`} target="_blank" rel="noopener">View finder page</Link>
                <button type="button" className="secondary-app-button" disabled={busy} onClick={() => change(item, "new-tag")}>Replace tag</button>
                <button type="button" className="secondary-app-button" disabled={busy} onClick={() => change(item, "remove-tag")}>Deactivate tag</button>
              </div>
            </> : <button type="button" className="secondary-app-button" disabled={busy} onClick={() => change(item, "new-tag")}>Create recovery tag</button>}
          </details>}
        </article>;
      })}
    </>}
  </main>;
}
