import { useEffect, useState } from "react";
import { CalendarDays, MapPin } from "lucide-react";
import { getMyAgenda, getStaffAgenda, type ApiSession, type StaffAppointment } from "@/lib/api";
import { campusTimeZone } from "@/lib/campus";
import { Pagination } from "./campusfind-ui";

const campusDay = new Intl.DateTimeFormat("en-NG", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: campusTimeZone });
const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", timeZone: campusTimeZone });
const dayName = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
type Appointment = StaffAppointment & { confirmed?: boolean; role?: string };

export function HandoverAgenda({ session, staff = false, onOpen }: { session: ApiSession; staff?: boolean; onOpen?: (id: string) => void }) {
  const [day, setDay] = useState(() => {
    const parts = campusDay.formatToParts(new Date());
    return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
  });
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: Appointment[]; pages: number; error?: string }>();
  const key = [day, page, staff, session.user.id, retry].join(".");
  const current = result?.key === key ? result : undefined;
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      if (staff) {
        const { data } = await getStaffAgenda(session.token, day, controller.signal);
        return { rows: data, pages: 1 };
      }
      const { data, meta } = await getMyAgenda(session.token, day, page, controller.signal);
      return { pages: Math.ceil(meta.total / meta.limit), rows: data.map(h => {
        const claimant = h.claim.claimant;
        const owner = (typeof claimant === "string" ? claimant : claimant._id ?? claimant.id) === session.user.id;
        return { ...h, title: h.claim.match.foundReport.title, role: owner ? "Owner" : "Finder", confirmed: Boolean(owner ? h.ownerConfirmedAt : h.finderConfirmedAt) };
      }) };
    }
    void load().then(value => { if (!controller.signal.aborted) setResult({ key, ...value }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, rows: [], pages: 0, error: "The agenda could not be loaded." }); });
    return () => controller.abort();
  }, [day, page, staff, key, session]);
  function choose(value: string) {
    if (!value || value === day) return;
    setDay(value); setPage(1); setSelectedId("");
  }
  const selected = current?.rows.find(row => row._id === selectedId);
  return <section className="agenda-panel">
    <header>
      <h2>{staff ? "Handover agenda" : "My handovers"}</h2>
      <label>Campus date <input type="date" value={day} onChange={e => choose(e.target.value)} /></label>
    </header>
    <div className="agenda-days" role="group" aria-label="Choose agenda day">{[-2,-1,0,1,2].map(offset => {
      const date = new Date(Date.parse(day) + offset * 86400000);
      const iso = date.toISOString().slice(0,10);
      return <button key={iso} type="button" aria-label={dayName.format(date)} aria-pressed={iso === day} onClick={() => choose(iso)}>{weekday.format(date)}<b>{date.getUTCDate()}</b></button>;
    })}</div>
    <div className="agenda-layout" data-selected={Boolean(staff && selected)}><div>
    {!current ? <p className="workflow-note" role="status">Loading appointments…</p> : current.error ? <div className="workflow-note"><p role="alert">{current.error}</p><button type="button" className="secondary-app-button" onClick={() => setRetry(value => value + 1)}>Retry</button></div>
      : current.rows.length ? <div className="appointment-list">{current.rows.map(item => <article className="appointment" key={item._id} data-selected={selectedId === item._id || undefined}>
        <time dateTime={item.scheduledFor}>{clock.format(new Date(item.scheduledFor))}</time>
        <div><h3>{item.title}</h3><p><MapPin size={16} aria-hidden="true" /> {item.handoverPoint}</p><small>{item.role && item.role + " · "}{item.completedAt ? "Returned" : item.confirmed ? "You confirmed · Waiting for the other person" : "Scheduled"}</small>
        {staff && <button type="button" aria-pressed={selectedId === item._id} onClick={() => setSelectedId(item._id)}>Appointment details</button>}
        {onOpen && <button type="button" onClick={() => onOpen(item._id)}>View handover</button>}</div></article>)}</div>
      : <div className="empty-workflow"><span><CalendarDays size={24} aria-hidden="true" /></span><h3>No handovers scheduled for this day</h3><p>{dayName.format(new Date(day))}</p></div>}
    </div>{staff && selected && <aside className="appointment-detail"><h3>{selected.title}</h3><dl>
      <dt>Meeting point</dt><dd>{selected.handoverPoint}</dd><dt>Campus time</dt><dd>{dayName.format(new Date(day))} · {clock.format(new Date(selected.scheduledFor))}</dd>
      <dt>Status</dt><dd>{selected.completedAt ? "Return confirmed by both participants" : "Awaiting handover confirmation"}</dd></dl>
      <button onClick={() => setSelectedId("")}>Close details</button></aside>}</div>
    {current && current.pages > 1 && <Pagination label="Appointment pages" page={page} pageCount={current.pages} onPage={setPage} />}
  </section>;
}
