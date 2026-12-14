import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "dotenv";

const fileEnv = Object.assign({}, ...[".env", ".env.development", ".env.local", ".env.development.local"]
  .filter((file) => existsSync(file)).map((file) => parse(readFileSync(file))));
const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? fileEnv.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:5000/api";
const demo = (process.env.NEXT_PUBLIC_DEMO_MODE ?? fileEnv.NEXT_PUBLIC_DEMO_MODE) === "true";
const proxyTarget = process.env.API_PROXY_TARGET ?? fileEnv.API_PROXY_TARGET;
const localDatabase = "mongodb://127.0.0.1:27017/campusfind";
const children = new Set();

function run(args, env) {
  const child = spawn(process.execPath, args, { env, stdio: "inherit" });
  children.add(child);
  child.once("exit", () => children.delete(child));
  return child;
}

function stop() {
  for (const child of children) child.kill();
}

async function ready(origin) {
  try {
    const response = await fetch(new URL("/ready", origin), { signal: AbortSignal.timeout(800) });
    if (!response.ok) return false;
    const health = await response.json();
    return health.status === "ready" && health.service === "campusfind-api";
  } catch {
    return false;
  }
}

async function main() {
  const upstream = /^\/api\/?$/.test(apiBase) ? proxyTarget : apiBase;
  let api;
  try { if (upstream && !demo) api = new URL(upstream); } catch { /* The web app displays configuration errors. */ }
  if (api) {
    if (["127.0.0.1", "localhost", "[::1]"].includes(api.hostname) && !await ready(api.origin)) {
      const mongoUri = process.env.MONGODB_URI || localDatabase;
      console.log(mongoUri === localDatabase ? "Starting the CampusFind API with local MongoDB." : "Starting the CampusFind API with the database selected in your shell.");
      const server = run(["--import", "tsx", "server/src/index.ts"], {
        ...process.env, PORT: api.port || "5000", NODE_ENV: "development", MONGODB_URI: mongoUri,
      });
      const deadline = Date.now() + 35_000;
      let connected = false;
      while (Date.now() < deadline && server.exitCode === null && server.signalCode === null) {
        if (await ready(api.origin)) { connected = true; break; }
        await delay(350);
      }
      if (!connected) throw new Error("The API did not become ready. Check that MongoDB is running and the API port is free.");
      server.once("exit", (code) => { process.exitCode = code || 1; stop(); });
    }
  }

  const web = run(["node_modules/next/dist/bin/next", "dev", ...process.argv.slice(2)], {
    ...process.env, NEXT_PUBLIC_API_BASE_URL: apiBase,
  });
  web.once("exit", (code) => { process.exitCode = code || 0; stop(); });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
  stop();
});
