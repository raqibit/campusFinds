// Bound connection waits separately from operation deadlines. Index builds and
// maintenance jobs use their own budgets, never the interactive query timeout.
export const databaseOptions = {
  autoIndex: false,
  autoCreate: false,
  bufferCommands: false,
  serverSelectionTimeoutMS: 8_000,
  waitQueueTimeoutMS: 4_000,
  maxPoolSize: 20,
  minPoolSize: 0,
  maxIdleTimeMS: 60_000,
};

export const interactiveQueryMs = 5_000;

const connectionErrors = new Set([
  "MongoServerSelectionError", "MongooseServerSelectionError", "MongoNetworkError",
  "MongoNetworkTimeoutError", "MongoWaitQueueTimeoutError", "MongoPoolClearedError",
  "MongoOperationTimeoutError", "MongoTopologyClosedError",
]);

export function isTransientDatabaseError(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (connectionErrors.has(error.name)) return true;
  return error.name === "MongoServerError" && "code" in error &&
    typeof error.code === "number" && [50, 91, 189, 10107, 11600, 11602, 13435].includes(error.code);
}

// Retry only the initial connection. Never retry a migration or a submitted write here.
export async function connectWithRetry<T>(connect: () => Promise<T>, wait: (ms: number) => Promise<void>) {
  for (let attempt = 0; ; attempt++) {
    try { return await connect(); }
    catch (error) {
      if (attempt >= 2 || !isTransientDatabaseError(error)) throw error;
      await wait(750 * 2 ** attempt);
    }
  }
}
