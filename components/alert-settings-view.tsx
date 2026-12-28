import { useEffect, useState, type FormEvent } from "react";
import { BellRing, Smartphone } from "lucide-react";
import { CompactHeader } from "@/components/campusfind-ui";
import { enableAlertAudio, getAlertSound, playAlertChime, setAlertSound, type AlertSound } from "@/lib/alert-sounds";
import {
  disableDeviceAlerts, enableDeviceAlerts, getAlertPreferences, saveAlertPreferences,
  type AlertPreferences, type ApiSession,
} from "@/lib/api";

const options = [
  { key: "lost", label: "Lost on campus" },
  { key: "found", label: "Found on campus" },
  { key: "match", label: "Suggested matches" },
  { key: "claim", label: "Claim decisions and requests for evidence" },
  { key: "handover", label: "Handover scheduling and confirmation" },
  { key: "chat", label: "Case messages" },
  { key: "forum", label: "Discussion and study group updates" },
  { key: "quietHours", label: "Silence device notifications from 10 pm to 7 am (Lagos)" },
] as const;

export function AlertSettingsView({ session, onBack }: { session: ApiSession; onBack: () => void }) {
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getAlertPreferences>> | null>(null);
  const [draft, setDraft] = useState<AlertPreferences | null>(null);
  const [worker, setWorker] = useState<ServiceWorkerRegistration | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [failure, setFailure] = useState("");
  const [browserError, setBrowserError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [sound, setSound] = useState(() => getAlertSound(session.user.id));
  const configuredKey = settings?.pushPublicKey;

  useEffect(() => {
    let active = true;
    void getAlertPreferences(session.token).then((result) => {
      if (active) { setSettings(result); setDraft(result.preferences); }
    }).catch((issue) => {
      if (active) setFailure(issue instanceof Error ? issue.message : "Alert settings could not be loaded.");
    });
    return () => { active = false; };
  }, [attempt, session.token]);

  useEffect(() => {
    if (!configuredKey || !window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
    let active = true;
    void navigator.serviceWorker.register("/campusfind-sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then(async (registration) => {
        const existing = await registration.pushManager.getSubscription();
        if (active) { setWorker(registration); setSubscription(existing); }
      }).catch(() => {
        if (active) setBrowserError("This browser could not prepare device alerts.");
      });
    return () => { active = false; };
  }, [configuredKey]);

  const supported = typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window;

  async function toggleDevice() {
    if (!settings || busy) return;
    setBusy(true);
    setFailure("");
    setNotice("");
    let created: PushSubscription | null = null;
    try {
      if (settings.deviceEnabled) {
        await disableDeviceAlerts(session.token);
        await subscription?.unsubscribe().catch(() => undefined);
        setSubscription(null);
        setSettings({ ...settings, deviceEnabled: false });
        setNotice("Device alerts turned off.");
      } else if (worker && configuredKey) {
        created = subscription ? null : await worker.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: configuredKey,
        });
        const activeSubscription = subscription ?? created!;
        await enableDeviceAlerts(session.token, activeSubscription.toJSON());
        setSubscription(activeSubscription);
        setSettings({ ...settings, deviceEnabled: true });
        setNotice("Device alerts turned on.");
      }
    } catch (issue) {
      await created?.unsubscribe().catch(() => undefined);
      setFailure(issue instanceof DOMException && issue.name === "NotAllowedError"
        ? "Notifications are blocked. You can allow them in your browser’s site settings."
        : issue instanceof Error ? issue.message : "Device alerts could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !settings || busy) return;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const changed = Object.fromEntries(options.filter(({ key }) => draft[key] !== settings.preferences[key]).map(({ key }) => [key, draft[key]]));
      const preferences = await saveAlertPreferences(session.token, changed);
      setSettings({ ...settings, preferences });
      setDraft(preferences);
      setNotice("Alert preferences saved.");
    } catch (issue) {
      setFailure(issue instanceof Error ? issue.message : "Alert preferences could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="mobile-page profile-page alert-settings-page">
    <CompactHeader title="Alert settings" onBack={onBack} />
    {!settings && !failure && <p className="workflow-note" role="status">Loading alert settings…</p>}
    {failure && <div className="workflow-error" role="alert">
      <p>{failure}</p>
      {!settings && <button type="button" className="secondary-app-button" onClick={() => { setFailure(""); setAttempt((value) => value + 1); }}>Try again</button>}
    </div>}
    <section className="alert-device-card" aria-labelledby="alert-sound-title">
      <div><h2 id="alert-sound-title">In-app sound</h2><p>Play a short chime for new alerts while CampusFind is open.</p></div>
      <div className="alert-sound-choice"><label className="sr-only" htmlFor="in-app-alert-sound">Play sounds for</label>
        <select id="in-app-alert-sound" value={sound} onChange={event => {
        const choice = event.target.value as AlertSound;
        setAlertSound(session.user.id, choice);
        setSound(choice);
        if (choice !== "off") void enableAlertAudio();
      }}><option value="off">Off</option><option value="recovery">Matches, claims and handovers</option>
        <option value="recovery-and-reports">Recovery and campus reports</option></select></div>
      <button type="button" className="secondary-app-button" onClick={async () => {
        if (await enableAlertAudio() && playAlertChime()) setNotice("Test chime played.");
        else setNotice("Your browser blocked the test chime.");
      }}>Test sound</button>
    </section>
    {settings && draft && <>
      <section className="recovery-center-intro">
        <span aria-hidden="true"><Smartphone size={22} /></span>
        <div><h1>Device alerts</h1><p>Receive a private reminder while CampusFind is closed. The lock screen only shows that you have an update.</p></div>
      </section>
      <section className="alert-device-card">
        <div><strong>{settings.deviceEnabled ? "Alerts are on for this device" : "Alerts are off for this device"}</strong>
          <p>{!configuredKey ? "Device delivery is unavailable on this deployment."
            : !supported ? "This browser cannot receive device alerts here."
            : browserError || (settings.deviceEnabled ? "You can turn them off any time." : "Your browser will ask for permission when you turn them on.")}</p></div>
        <button type="button" className="secondary-app-button" disabled={busy || (!settings.deviceEnabled && !worker)} onClick={() => void toggleDevice()}>
          {settings.deviceEnabled ? "Turn off device alerts" : "Turn on device alerts"}
        </button>
      </section>
      <form className="alert-preferences-form" onSubmit={(event) => void save(event)}>
        <fieldset disabled={busy}>
          <legend><BellRing size={18} aria-hidden="true" />Send device alerts for</legend>
          {options.map(({ key, label }) => <label className="alert-preference" key={key}>
            <span>{label}</span><input type="checkbox" checked={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} />
          </label>)}
        </fieldset>
        <p>Your full alert history is available in CampusFind.</p>
        <button type="submit" className="primary-app-button" disabled={busy || options.every(({ key }) => draft[key] === settings.preferences[key])}>Save preferences</button>
      </form>
    </>}
    <p className={notice ? "workflow-note" : "sr-only"} role="status">{notice}</p>
  </main>;
}
