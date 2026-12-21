import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { parse } from "dotenv";

const fileEnv = Object.assign({}, ...[".env", ".env.development", ".env.local", ".env.development.local"]
  .filter((file) => existsSync(file)).map((file) => parse(readFileSync(file))));

const demo = (process.env.NEXT_PUBLIC_DEMO_MODE ?? fileEnv.NEXT_PUBLIC_DEMO_MODE) === "true";
const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || fileEnv.NEXT_PUBLIC_API_BASE_URL || "/api";
const proxyTarget = process.env.API_PROXY_TARGET || fileEnv.API_PROXY_TARGET || "http://127.0.0.1:5000";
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

async function probe(origin) {
  try {
    const response = await fetch(new URL("/ready", origin), { signal: AbortSignal.timeout(3000), redirect: "manual" });
    const health = await response.json().catch(() => null);
    if (health?.service !== "campusfind-api") throw new Error("The API port is occupied by another service. Check API_PROXY_TARGET.");
    return response.ok && health.status === "ready" ? "ready" : "starting";
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return "absent";
    if (error.name === "TimeoutError") return "starting";
    throw error;
  }
}

async function main() {
  // Pin the port so Next cannot silently move to 3001 behind a stale checkout.
  const args = process.argv.slice(2);
  const portFlag = args.findIndex(arg => arg === "-p" || arg === "--port");
  const port = args.find(arg => arg.startsWith("--port="))?.slice(7)
    ?? (portFlag >= 0 ? args[portFlag + 1] : undefined)
    ?? process.env.PORT ?? "3000";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("Invalid web port.");
  console.log("CampusFind development folder:", process.cwd());
  await new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once("error", error => reject(error.code === "EADDRINUSE"
      ? new Error("Web port " + port + " is busy. Stop the previous web process before restarting CampusFind.")
      : error));
    listener.listen(Number(port), () => listener.close(resolve));
  });
  const upstream = /^\/api\/?$/.test(apiBase) ? proxyTarget : apiBase;
  let api;
  try { if (upstream && !demo) api = new URL(upstream); } catch { /* The web app displays configuration errors. */ }
  if (api) {
    if (["127.0.0.1", "localhost", "[::1]"].includes(api.hostname)) {
      let state = await probe(api.origin);
      if (state !== "absent") {
        throw new Error("Local API port " + api.port + " is busy. Stop the old API before running npm run dev.");
      }
      if (api.protocol !== "http:" || !api.port) throw new Error("Choose a local HTTP API port in API_PROXY_TARGET.");
      console.log("Starting the CampusFind API with the configured Atlas database.");
      const server = run(["--import", "tsx", "server/src/index.ts"], {
        ...process.env, PORT: api.port, NODE_ENV: "development",
      });

      const deadline = Date.now() + 75_000;
      let wait = 300;
      while (state !== "ready") {
        if (server.exitCode !== null || server.signalCode !== null) {
          throw new Error("API startup failed. Check the fields above and the .env.local file in " + process.cwd());
        }
        if (Date.now() >= deadline) throw new Error("The API did not become ready. Check Atlas access and the migration logs.");
        await delay(wait);
        state = await probe(api.origin);
        wait = Math.min(2000, wait * 2);
      }
      server.once("exit", (code) => { process.exitCode = code || 1; stop(); });
    }
  }

  const web = run(["node_modules/next/dist/bin/next", "dev", ...args], {
    ...process.env, PORT: port, NEXT_PUBLIC_API_BASE_URL: apiBase, API_PROXY_TARGET: proxyTarget,
  });
  web.once("exit", (code) => { process.exitCode = code || 0; stop(); });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
main().catch((error) => {
  stop();
  console.error(error.message);
  process.exitCode = 1;
  stop();
});
