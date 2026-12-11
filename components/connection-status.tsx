import { useEffect, useRef, useState } from "react";
import { ArrowPathIcon, CheckIcon, SignalSlashIcon, WifiIcon } from "@heroicons/react/24/outline";
import { checkConnection, connectionFailureEvent } from "@/lib/api";

type ConnectionPhase = "connected" | "offline" | "unavailable" | "checking" | "restored";

export function useConnectionStatus() {
  const [phase, setPhase] = useState<ConnectionPhase>("connected");
  const [revision, setRevision] = useState(0);
  const retry = useRef(() => {});

  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/campusfind-sw.js").catch(() => undefined);
    let interrupted = false;
    let delay = 2000;
    let timer: number | undefined;
    let probe: AbortController | undefined;

    function showOffline() {
      interrupted = true;
      window.clearTimeout(timer);
      probe?.abort();
      probe = undefined;
      setPhase("offline");
    }

    async function check(force = false) {
      if (!force && !navigator.onLine) { showOffline(); return; }
      if (probe) return;
      window.clearTimeout(timer);
      const current = new AbortController();
      probe = current;
      setPhase("checking");
      const deadline = window.setTimeout(() => current.abort(), 6000);
      let ready = false;
      try { ready = await checkConnection(current.signal); } catch { /* Try again on the next check. */ }
      window.clearTimeout(deadline);
      if (probe !== current) return;
      probe = undefined;
      if (ready) {
        interrupted = false;
        delay = 2000;
        setPhase("restored");
        setRevision((value) => value + 1);
        timer = window.setTimeout(() => setPhase("connected"), 3000);
      } else if (!navigator.onLine) {
        showOffline();
      } else {
        setPhase("unavailable");
        delay = Math.min(delay * 2, 30_000);
        timer = window.setTimeout(check, delay);
      }
    }

    function onFailure() {
      if (!navigator.onLine) { showOffline(); return; }
      if (interrupted) return;
      interrupted = true;
      window.clearTimeout(timer);
      setPhase("unavailable");
      timer = window.setTimeout(check, delay);
    }
    function onOnline() { if (interrupted) void check(); }
    retry.current = () => { void check(true); };
    window.addEventListener("offline", showOffline);
    window.addEventListener("online", onOnline);
    window.addEventListener(connectionFailureEvent, onFailure);
    if (!navigator.onLine) showOffline();
    return () => {
      window.clearTimeout(timer);
      probe?.abort();
      probe = undefined;
      window.removeEventListener("offline", showOffline);
      window.removeEventListener("online", onOnline);
      window.removeEventListener(connectionFailureEvent, onFailure);
    };
  }, []);

  return { phase, revision, retry: () => retry.current(), waiting: phase === "offline" || phase === "checking" || phase === "unavailable" };
}

const copy = {
  offline: ["You’re offline", "You can keep typing. We’ll check again when your network returns."],
  unavailable: ["Waiting for CampusFind", "The service hasn’t responded. We’ll try again shortly."],
  checking: ["Reconnecting…", "Checking whether CampusFind is available."],
  restored: ["Back online", "You can continue where you left off."],
};

export function ConnectionStatus({ connection }: { connection: ReturnType<typeof useConnectionStatus> }) {
  const { phase, retry } = connection;
  if (phase === "connected") return null;
  const [title, message] = copy[phase];
  const Icon = phase === "restored" ? CheckIcon : phase === "offline" ? SignalSlashIcon : WifiIcon;
  return <aside className="connection-card" data-state={phase} aria-label="Connection">
    <span className="connection-icon" aria-hidden="true"><Icon /></span>
    <div role="status" aria-live="polite" aria-atomic="true"><strong>{title}</strong><p>{message}</p></div>
    {phase !== "restored" && <button type="button" onClick={retry} disabled={phase === "checking"} aria-label="Check connection now" title="Check connection now"><ArrowPathIcon aria-hidden="true" /></button>}
  </aside>;
}
