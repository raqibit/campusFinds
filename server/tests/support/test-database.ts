import { randomUUID } from "node:crypto";
import mongoose from "mongoose";

let isolatedUri: string | undefined;

export function assertTestDatabase(mode: string | undefined, name?: string) {
  if (mode !== "test" || !name || !/^campusfind_test_[a-f0-9]{32}$/.test(name)) {
    throw new Error("A generated CampusFind test database is required.");
  }
}

export function configureTestDatabase() {
  if (process.env.NODE_ENV !== "test") throw new Error("Set NODE_ENV=test before running database integration tests.");
  if (!process.env.MONGODB_URI || !URL.canParse(process.env.MONGODB_URI)) throw new Error("Set the isolated test service URI.");
  const database = new URL(process.env.MONGODB_URI);
  if (database.protocol !== "mongodb:" || !["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)
    || database.username || database.password || database.search || database.hash) {
    throw new Error("Database integration tests require an isolated, unauthenticated loopback MongoDB instance.");
  }
  // Ignore the caller's database name. Only the generated database can be cleaned up.
  database.pathname = "/campusfind_test_" + randomUUID().replaceAll("-", "");
  isolatedUri = database.href;
  delete process.env.MONGODB_URI;
  process.env.SMTP_HOST = "";
  process.env.SMTP_USER = "";
  process.env.SMTP_PASSWORD = "";
  process.env.UPLOAD_STORAGE = "s3";
  for (const name of ["S3_ENDPOINT", "S3_PUBLIC_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) delete process.env[name];
  process.env.API_PUBLIC_URL = "http://127.0.0.1:5000";
  return database.pathname.slice(1);
}

export async function connectTestDatabase({ autoIndex = true } = {}) {
  if (!isolatedUri) throw new Error("Configure the disposable database first.");
  const expected = new URL(isolatedUri).pathname.slice(1);
  assertTestDatabase(process.env.NODE_ENV, expected);
  mongoose.set("strictQuery", true);
  await mongoose.connect(isolatedUri, { autoIndex, autoCreate: autoIndex, serverSelectionTimeoutMS: 10_000 });
  if (mongoose.connection.name !== expected) throw new Error("Unexpected test database.");
  return mongoose.connection;
}
