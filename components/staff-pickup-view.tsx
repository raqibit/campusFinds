import { useEffect, useState, type FormEvent } from "react";
import { MapPin, PackageCheck, Search } from "lucide-react";
import { Pagination } from "@/components/campusfind-ui";
import { collectDeskItem, listStaffPickups, receiveDeskItem, type ApiStaffPickup, type PickupStage } from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";

const campusDate = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: campusTimeZone });
const stages = { held: "At the desk", intake: "Receive an item", collected: "Collected" } as const;

export function StaffPickupView({ token, showToast }: { token: string; showToast: (message: string) => void }) {
  const [stage, setStage] = useState<PickupStage>("held");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof listStaffPickups>>>();
  const [openId, setOpenId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void listStaffPickups(token, stage, search, page, controller.signal).then(rows => {
      if (!controller.signal.aborted) setResult(rows);
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError((issue as Error).message);
    });
    return () => controller.abort();
  }, [token, stage, search, page, revision]);

  function refresh(nextPage = 1) {
    setResult(undefined);
    setLoadError("");
    setActionError("");
    setOpenId(undefined);
    setPage(nextPage);
    setRevision(count => count + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>, item: ApiStaffPickup) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setActionError("");
    try {
      if (item.handover) {
        await collectDeskItem(token, item.handover.id, String(fields.get("code") ?? ""));
        showToast("Collection recorded");
        setStage("collected");
      } else {
        await receiveDeskItem(token, item.id, { location: String(fields.get("location")), hours: String(fields.get("hours")) });
        showToast("Item logged at the desk");
        setStage("held");
      }
      setQuery(item.title);
      setSearch(item.title);
      refresh();
    } catch (issue) {
      setActionError((issue as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="pickup-console">
    <header className="claim-queue-heading"><h2>Pickup desks</h2><p>Log items when they reach the desk and record collection after a claim is approved.</p></header>
    <div className="segmented-tools" aria-label="Pickup stage">{(Object.keys(stages) as PickupStage[]).map(value =>
      <button key={value} type="button" disabled={busy} aria-pressed={value === stage} onClick={() => { setStage(value); refresh(); }}>{stages[value]}</button>
    )}</div>
    <form className="mobile-form pickup-search" onSubmit={event => { event.preventDefault(); setSearch(query.trim()); refresh(); }}>
      <label>Find a report<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Item name, landmark or report ID" maxLength={120} /></label>
      <button className="secondary-app-button" disabled={busy}><Search size={16} /> Search</button>
    </form>
    {loadError ? <div className="workflow-note"><p role="alert">{loadError}</p><button className="secondary-app-button" type="button" onClick={() => refresh(page)}>Retry</button></div>
      : !result ? <p className="workflow-note" role="status">Loading pickup records…</p>
      : result.data.length === 0 && <p className="workflow-note">No reports match this view.</p>}
    <ul className="watch-list">
      {result?.data.map(item => <li className="watch-panel" key={item.id}>
        <h3><PackageCheck size={18} aria-hidden="true" /> {item.title}</h3>
        <p>{item.category} · {item.reportedLocation || "Location unknown"} · Reported {campusDate.format(new Date(item.reportedAt))}</p>
        {item.pickupDesk && <div className="pickup-record">
          <p><MapPin size={16} aria-hidden="true" /> <strong>{item.pickupDesk.location}</strong> · {item.pickupDesk.hours}</p>
          <p>Received {campusDate.format(new Date(item.pickupDesk.receivedAt))}</p>
          {item.handover ? <p>Reference {item.handover.reference} · {item.handover.completedAt
            ? `Collected ${campusDate.format(new Date(item.handover.completedAt))}` : "Claim approved"}</p> : <p>Awaiting an approved claim</p>}
        </div>}
        {(!item.pickupDesk || (item.handover && !item.handover.completedAt)) && (openId !== item.id
          ? <button type="button" className="secondary-app-button" disabled={busy} onClick={() => { setOpenId(item.id); setActionError(""); }}>{item.handover ? "Verify pickup code" : "Log desk intake"}</button>
          : <form className="mobile-form" onSubmit={event => void submit(event, item)}>
            {item.handover ? <label>Owner’s 8-digit pickup code<input name="code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} autoComplete="off" required /></label> : <>
              <label>Desk location<input name="location" placeholder="e.g. Campus Security Office, main desk" minLength={3} maxLength={150} required /></label>
              <label>Collection hours<input name="hours" placeholder="e.g. Mon–Fri, 9:00 AM–4:00 PM campus time" minLength={3} maxLength={150} required /></label>
            </>}
            {actionError && <p className="workflow-error" role="alert">{actionError}</p>}
            <div className="watch-actions">
              <button className="primary-app-button" disabled={busy}>{busy ? "Saving…" : item.handover ? "Confirm collection" : "Record receipt"}</button>
              <button type="button" className="secondary-app-button" disabled={busy} onClick={() => setOpenId(undefined)}>Cancel</button>
            </div>
          </form>)}
      </li>)}
    </ul>
    {result && <Pagination label="Pickup pages" page={page} pageCount={Math.ceil(result.meta.total / result.meta.limit)} disabled={busy} onPage={refresh} />}
  </section>;
}
