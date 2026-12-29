// Bounded process-local counters only. No paths, payloads, sessions or account identifiers.
export function createRequestHealth() {
  const minutes = new Map<number, { requests: number; errors: number; slow: number }>();
  function expire(now: number) {
    const minute = Math.floor(now / 60_000);
    for (const key of minutes.keys()) if (key <= minute - 15 || key > minute) minutes.delete(key);
    return minute;
  }
  return {
    record(status: number, elapsed: number, now = Date.now()) {
      const minute = expire(now);
      const row = minutes.get(minute) ?? { requests: 0, errors: 0, slow: 0 };
      row.requests++;
      if (status >= 500) row.errors++;
      if (elapsed >= 2000) row.slow++;
      minutes.set(minute, row);
    },
    snapshot(now = Date.now()) {
      expire(now);
      const total = { requests: 0, errors: 0, slow: 0 };
      for (const row of minutes.values()) {
        total.requests += row.requests;
        total.errors += row.errors;
        total.slow += row.slow;
      }
      return total;
    },
  };
}

export const requestHealth = createRequestHealth();
