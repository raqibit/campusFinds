import { useSyncExternalStore } from "react";

const storageKey = "campusfind.data-saver";
const updateEvent = "campusfind:data-saver";
let preference: boolean | undefined;

function deviceConnection() {
  return (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection;
}

function getSnapshot() {
  if (preference !== undefined) return preference;
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored !== null) return stored === "on";
  } catch { /* Use the current device preference when storage is blocked. */ }
  return deviceConnection()?.saveData === true;
}

function subscribe(notify: () => void) {
  const connection = deviceConnection();
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) { preference = undefined; notify(); }
  };
  window.addEventListener(updateEvent, notify);
  window.addEventListener("storage", onStorage);
  connection?.addEventListener("change", notify);
  return () => {
    window.removeEventListener(updateEvent, notify);
    window.removeEventListener("storage", onStorage);
    connection?.removeEventListener("change", notify);
  };
}

export function useDataSaver() {
  const enabled = useSyncExternalStore(subscribe, getSnapshot, () => false);
  return {
    enabled,
    setEnabled(value: boolean) {
      preference = value;
      try { localStorage.setItem(storageKey, value ? "on" : "off"); } catch { /* Keep the setting for this page. */ }
      window.dispatchEvent(new Event(updateEvent));
    },
  };
}
