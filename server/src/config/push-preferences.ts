export const pushKinds = ["lost", "found", "match", "claim", "handover", "chat", "forum"] as const;
export type PushKind = typeof pushKinds[number];
export type PushPreferences = Record<PushKind, boolean>;

export const defaultPushPreferences: PushPreferences = {
  lost: false,
  found: false,
  match: true,
  claim: true,
  handover: true,
  chat: false,
  forum: false,
};

const lagosClock = new Intl.DateTimeFormat("en-GB", { timeZone:"Africa/Lagos",hour:"2-digit",hourCycle:"h23" });
export function quietTime(now: Date) {
  const hour=Number(lagosClock.format(now));
  return hour>=22 || hour<7;
}

const allowedHosts = new Set(["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"]);

export function isSupportedPushEndpoint(value: string) {
  try {
    const endpoint = new URL(value);
    const host = endpoint.hostname.toLowerCase();
    return endpoint.protocol === "https:" && !endpoint.port && !endpoint.username && !endpoint.password && !endpoint.hash
      && (allowedHosts.has(host) || host.endsWith(".push.apple.com") || host.endsWith(".notify.windows.com"));
  } catch {
    return false;
  }
}
