import { randomUUID } from "node:crypto";

export function configureTestDatabase() {
  if (process.env.NODE_ENV !== "test") throw new Error("Set NODE_ENV=test before running database integration tests.");
  const database = new URL(process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017");
  if (database.protocol !== "mongodb:" || !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)
    || database.username || database.password || database.search || database.hash) {
    throw new Error("Database integration tests require an isolated, unauthenticated loopback MongoDB instance.");
  }
  // Ignore the caller's database name. Only the generated database can be cleaned up.
  database.pathname = "/campusfind_test_" + randomUUID().replaceAll("-", "");
  process.env.MONGODB_URI = database.href;
  process.env.SMTP_HOST = "";
  process.env.UPLOAD_STORAGE = "local-mongo";
  process.env.API_PUBLIC_URL = "http://127.0.0.1:5000";
  return database.pathname.slice(1);
}
