import { useEffect, useSyncExternalStore } from "react";
import { ArrowPathIcon, CheckIcon, SignalSlashIcon, WifiIcon } from "@heroicons/react/24/outline";
import { webConfig } from "@/lib/client-config";
import { backend, getConnection, initialConnection } from "@/lib/connection";

const serverSnapshot = () => initialConnection;

export function useConnectionStatus() {
  const connection = useSyncExternalStore(backend.subscribe, getConnection, serverSnapshot);

  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/campusfind-sw.js").catch(() => undefined);
    if (webConfig.mode !== "app") return;
    const check = () => { void backend.ensure(true); };
    window.addEventListener("offline", backend.offline);
    window.addEventListener("online", check);
    void backend.ensure();
    return () => {
      window.removeEventListener("offline", backend.offline);
      window.removeEventListener("online", check);
    };
  }, []);

  return { ...connection, retry: () => backend.ensure(true) };
}

const copy = {
  offline: ["You’re offline", "Keep your report open to keep editing. CampusFind will reconnect when your network returns."],
  starting: ["Getting CampusFind ready…", "The server is starting up. This can take a little longer than usual."],
  unavailable: ["CampusFind is unavailable", "Try reconnecting in a moment."],
  database: ["Reports are temporarily unavailable", "CampusFind is waiting for its database connection."],
  restored: ["Connection restored", "You can continue where you left off."],
};

export function ConnectionStatus({ connection }: { connection: ReturnType<typeof useConnectionStatus> }) {
  const { phase, retrying, retry } = connection;
  if (phase === "connected") return null;
  const [title, message] = copy[phase];
  const Icon = phase === "restored" ? CheckIcon : phase === "offline" ? SignalSlashIcon : WifiIcon;
  return <aside className="connection-card" data-state={phase} aria-label="Connection">
    <span className="connection-icon" aria-hidden="true"><Icon /></span>
    <div role="status" aria-live="polite" aria-atomic="true"><strong>{title}</strong><p>{message}</p></div>
    {!retrying && phase !== "restored" && phase !== "offline" &&
      <button type="button" onClick={() => void retry()} aria-label="Check connection now" title="Check connection now"><ArrowPathIcon aria-hidden="true" /></button>}
  </aside>;
}
