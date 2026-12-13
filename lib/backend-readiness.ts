export type ProbeResult = "ready" | "database" | "unavailable";
type Phase = "starting" | "connected" | "offline" | "database" | "unavailable" | "restored";

export interface Readiness {
  phase: Phase;
  waiting: boolean;
  retrying: boolean;
  revision: number;
}

const initial: Readiness = { phase: "starting", waiting: true, retrying: true, revision: 0 };

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

export function abortable<T>(work: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Request cancelled.", "AbortError"));
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason ?? new DOMException("Request cancelled.", "AbortError"));
    signal.addEventListener("abort", cancel, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

export function createBackendReadiness(options: {
  probe: (signal: AbortSignal) => Promise<ProbeResult>;
  online: () => boolean;
  startupMs: number;
  probeTimeoutMs?: number;
  baseDelayMs?: number;
}) {
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let active: { controller: AbortController; result: Promise<Readiness> } | undefined;
  let restoredTimer: ReturnType<typeof setTimeout> | undefined;

  function set(phase: Phase, retrying: boolean, revision = snapshot.revision) {
    if (snapshot.phase === phase && snapshot.retrying === retrying && snapshot.revision === revision) return;
    snapshot = { phase, retrying, revision, waiting: !["connected", "restored"].includes(phase) };
    for (const notify of listeners) notify();
  }

  function offline() {
    clearTimeout(restoredTimer);
    active?.controller.abort();
    active = undefined;
    set("offline", false);
  }

  async function poll(signal: AbortSignal, recovering: boolean, revalidate: boolean) {
    const deadline = Date.now() + options.startupMs;
    let delay = options.baseDelayMs ?? 750;
    let status: ProbeResult = "unavailable";
    while (!signal.aborted && Date.now() < deadline) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      const timeout = setTimeout(cancel, Math.min(options.probeTimeoutMs ?? 14_000, deadline - Date.now()));
      try {
        status = await options.probe(controller.signal);
      } catch {
        status = "unavailable";
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      }
      if (signal.aborted) return snapshot;
      if (status === "ready") {
        set(recovering ? "restored" : "connected", false, snapshot.revision + Number(revalidate));
        if (recovering) restoredTimer = setTimeout(() => set("connected", false), 3_000);
        return snapshot;
      }
      set(status === "database" ? "database" : "starting", true);
      await pause(Math.min(Math.max(0, deadline - Date.now()), delay * (0.8 + Math.random() * 0.4)), signal);
      delay = Math.min(delay * 2, 8_000);
    }
    if (!signal.aborted) set(status === "database" ? "database" : "unavailable", false);
    return snapshot;
  }

  function ensure(force = false): Promise<Readiness> {
    if (!options.online()) {
      offline();
      return Promise.resolve(snapshot);
    }
    if (active) return active.result;
    if (!force && snapshot.phase !== "starting") return Promise.resolve(snapshot);
    clearTimeout(restoredTimer);
    const recovering = snapshot.phase !== "starting";
    const revalidate = recovering && snapshot.waiting;
    const controller = new AbortController();
    // Publish the shared promise before the probe or its listeners can schedule another.
    const result = Promise.resolve().then(() => poll(controller.signal, recovering, revalidate)).finally(() => {
      if (active?.controller === controller) active = undefined;
    });
    active = { controller, result };
    set("starting", true);
    return result;
  }

  function recover() {
    return ensure(snapshot.phase === "connected" || snapshot.phase === "restored");
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    initial,
    ensure,
    recover,
    offline,
  };
}

export async function readinessProbe(url: string, signal: AbortSignal): Promise<ProbeResult> {
  // Protected previews require the browser's same-origin cookie even for /ready.
  const response = await fetch(url, { cache: "no-store", signal, credentials: "same-origin" });
  if (response.status !== 200 && response.status !== 503) return "unavailable";
  const body = await response.json() as { service?: string; status?: string; reason?: string };
  if (body.service !== "campusfind-api") return "unavailable";
  if (response.ok && body.status === "ready") return "ready";
  if (response.status === 503 && body.status === "not_ready" && body.reason !== "starting") return "database";
  return "unavailable";
}
