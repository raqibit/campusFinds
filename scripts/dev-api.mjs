import { resolve } from "node:path";

// Keep dotenv and all backend configuration in the API child process. The
// validation-only path must never connect to a provider or run migrations.
if (process.env.NODE_ENV !== "development") throw new Error("Development launcher only.");
try {
  await import("../server/src/config/env.ts");
} catch (error) {
  const prefix = "Invalid CampusFind API configuration. ";
  if (!(error instanceof Error) || !error.message.startsWith(prefix)) throw error;
  console.error("CampusFind needs development settings in", resolve(".env.local"));
  console.error(error.message.slice(prefix.length).replace(/\) (?=[A-Z0-9_]+ \()/g, ")\n"));
  console.error("Use a separate Atlas database and private Supabase S3 credentials. See docs/ENVIRONMENT.md.");
  process.exitCode = 78;
}

if (!process.exitCode) {
  if (process.argv.includes("--check")) {
    console.log("Development API configuration is valid. No provider connections were made.");
  } else {
    console.log("Starting the CampusFind API with the configured Atlas development database.");
    await import("../server/src/index.ts");
  }
}
