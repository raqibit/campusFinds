import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

async function serve() {
  const { default: next } = await import("next");
  const app = next({ dev: true, webpack: true, hostname: "127.0.0.1" });
  await app.prepare();
  const web = createServer(app.getRequestHandler());
  web.listen(0, "127.0.0.1");
  await once(web, "listening");
  process.send(`http://127.0.0.1:${web.address().port}`);
  process.once("message", () => process.exit(0));
  process.once("disconnect", () => process.exit(0));
}

if (process.send && process.argv.includes("--serve")) await serve();

export async function startWebServer(t, env) {
  const child = fork(fileURLToPath(import.meta.url), ["--serve"], {
    env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1", ...env },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
    execArgv: [],
  });
  let output = "";
  const capture = chunk => { output = (output + chunk.toString()).slice(-4000); };
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);
  const closed = once(child, "exit");
  t.after(async () => {
    if (child.connected) child.send("stop");
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill(); }, 3_000);
    child.stdout.destroy();
    child.stderr.destroy();
    try { await closed; }
    finally { clearTimeout(timer); }
  });
  const timeout = new AbortController();
  try {
    return await Promise.race([
      once(child, "message", { signal: timeout.signal }).then(([origin]) => origin),
      closed.then(([code]) => { throw new Error(`Next.js stopped (${code}). ${output}`); }),
      delay(60_000, undefined, { signal: timeout.signal }).then(() => { throw new Error(`Next.js failed to start. ${output}`); }),
    ]);
  } finally {
    timeout.abort();
  }
}
