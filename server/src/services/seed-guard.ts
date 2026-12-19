export function assertSeedAllowed(nodeEnv: string | undefined, uri: string) {
  const database = URL.canParse(uri) ? new URL(uri) : null;
  if (nodeEnv !== "test" || !database || database.protocol !== "mongodb:" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname) ||
      database.username || database.password || database.search || database.hash ||
      !/^\/campusfind_test_[a-z0-9_]+$/.test(database.pathname)) {
    throw new Error("Seeding is restricted to an isolated campusfind_test_* database in test mode.");
  }
}
