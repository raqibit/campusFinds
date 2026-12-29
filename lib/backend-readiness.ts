export type ProbeResult = "ready" | "starting" | "database" | "unavailable" | "configuration" | "access";
type Phase = Exclude<ProbeResult, "ready"> | "checking" | "connecting" | "connected" | "offline" | "restored";

export interface Readiness {
  phase: Phase;
  waiting: boolean;
  retrying: boolean;
  revision: number;
}

const initial: Readiness = { phase: "checking", waiting: true, retrying: true, revision: 0 };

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
  fallbackProbe?: (signal: AbortSignal) => Promise<ProbeResult>;
  online: () => boolean;
  startupMs: number;
  probeTimeoutMs?: number;
  baseDelayMs?: number;
}) {
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let active: { controller: AbortController; result: Promise<Readiness> } | undefined;
  let restoredTimer: ReturnType<typeof setTimeout> | undefined;
  let nextResume = 0;
  let interrupt: (() => void) | undefined;
  let lastRetry = -Infinity;

  function set(phase: Phase, retrying: boolean, revision = snapshot.revision) {
    if (snapshot.phase === phase && snapshot.retrying === retrying && snapshot.revision === revision) return;
    snapshot = { phase, retrying, revision, waiting: !["connected", "restored"].includes(phase) };
    for (const notify of listeners) notify();
  }

  function offline() {
    clearTimeout(restoredTimer);
    active?.controller.abort();
    active = undefined;
    interrupt = undefined;
    nextResume = 0;
    set("offline", false);
  }

  async function poll(signal: AbortSignal, recovering: boolean, revalidate: boolean) {
    const deadline = Date.now() + options.startupMs;
    let delay = options.baseDelayMs ?? 750;
    let status: ProbeResult = "unavailable";
    let fallback = false;
    while (!signal.aborted && Date.now() < deadline) {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      // A manual check interrupts only the current attempt. Keep the shared
      // promise and its original deadline for every request waiting on it.
      let interrupted = false;
      const retry = () => { interrupted = true; cancel(); };
      interrupt = retry;
      const check: typeof options.probe = fallback && options.fallbackProbe ? options.fallbackProbe : options.probe;
      // Switch routes promptly, but still allow a slow mobile connection to complete.
      const budget = fallback ? 14_000 : options.probeTimeoutMs ?? 14_000;
      const timeout = setTimeout(cancel, Math.min(budget, deadline - Date.now()));
      try {
        status = await abortable(check(controller.signal), controller.signal);
      } catch {
        status = "unavailable";
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
      }
      if (signal.aborted) return snapshot;
      // Older servers may lack the alias during a rolling deployment.
      if (fallback && status === "configuration") status = "unavailable";
      fallback = Boolean(options.fallbackProbe && !fallback && status === "unavailable");
      if (interrupted) continue;
      if (status === "ready") {
        const announce = recovering && snapshot.phase !== "checking";
        set(announce ? "restored" : "connected", false, snapshot.revision + Number(revalidate));
        if (announce) restoredTimer = setTimeout(() => set("connected", false), 3_000);
        return snapshot;
      }
      if (status === "configuration" || status === "access") {
        set(status, false);
        return snapshot;
      }
      if (status !== "unavailable") set(status, true);
      else if (snapshot.phase !== "checking") set("connecting", true);
      // Try the API route immediately if only the root readiness route stalled.
      if (fallback) continue;
      const backoff = new AbortController();
      const wake = () => backoff.abort();
      interrupt = wake;
      signal.addEventListener("abort", wake, { once: true });
      const remaining = Math.max(0, deadline - Date.now());
      const retryDelay = delay * (0.8 + Math.random() * 0.4);
      await pause(Math.min(remaining, retryDelay), backoff.signal);
      signal.removeEventListener("abort", wake);
      // A timer capped at the deadline can wake a millisecond early. Only an
      // explicit retry should start a new probe in that final interval.
      if (remaining <= retryDelay && !backoff.signal.aborted) break;
      delay = Math.min(delay * 2, 8_000);
    }
    if (!signal.aborted) {
      nextResume = Date.now() + 10_000;
      set(status === "database" ? "database" : "unavailable", false);
    }
    return snapshot;
  }

  function ensure(force = false): Promise<Readiness> {
    if (!options.online()) {
      offline();
      return Promise.resolve(snapshot);
    }
    if (active) return active.result;
    // A fresh request after the cooldown can wake the API even without a focus event.
    const retryDue = (snapshot.phase === "database" || snapshot.phase === "unavailable") && Date.now() >= nextResume;
    if (!force && !retryDue && snapshot.phase !== "checking") return Promise.resolve(snapshot);
    clearTimeout(restoredTimer);
    const recovering = snapshot.phase !== "checking";
    const revalidate = recovering && snapshot.waiting;
    const controller = new AbortController();
    // Publish the shared promise before the probe or its listeners can schedule another.
    const notice = setTimeout(() => {
      if (!controller.signal.aborted && snapshot.phase === "checking") set("connecting", true);
    }, 4_000);
    const result = Promise.resolve().then(() => poll(controller.signal, recovering, revalidate)).finally(() => {
      clearTimeout(notice);
      if (active?.controller === controller) {
        active = undefined;
        interrupt = undefined;
      }
    });
    active = { controller, result };
    set(revalidate ? "connecting" : "checking", true);
    return result;
  }

  function retryNow() {
    if (!active || !options.online()) return ensure(true);
    const now = Date.now();
    if (interrupt && now - lastRetry >= 2_000) {
      lastRetry = now;
      interrupt();
    }
    return active.result;
  }

  function recover() {
    return ensure(snapshot.phase === "connected" || snapshot.phase === "restored");
  }

  function resume() {
    if (active) return active.result;
    const retry = snapshot.phase === "database" || snapshot.phase === "unavailable" || snapshot.phase === "offline";
    return retry && Date.now() >= nextResume ? ensure(true) : Promise.resolve(snapshot);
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
    retryNow,
    resume,
    offline,
  };
}

export async function readinessProbe(url: string, signal: AbortSignal): Promise<ProbeResult> {
  // Protected previews require the browser's same-origin cookie even for /ready.
  const response = await fetch(url, { cache: "no-store", signal, credentials: "same-origin" });
  if (response.status === 401 || response.status === 403) return "access";
  if (response.status === 404 || response.status === 405) return "configuration";
  if (response.status !== 200 && response.status !== 503) return "unavailable";
  const body = await response.json().catch(() => null) as { service?: string; status?: string; reason?: string } | null;
  // A provider may serve a temporary HTML page while a sleeping instance wakes.
  if (!body) return "unavailable";
  if (body.service !== "campusfind-api") return response.ok ? "configuration" : "unavailable";
  if (response.ok && body.status === "ready") return "ready";
  if (response.status === 503 && body.status === "not_ready") {
    if (body.reason === "starting" || body.reason === "database") return body.reason;
  }
  return "unavailable";
}
