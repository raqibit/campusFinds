import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { configureTestDatabase, connectTestDatabase } from "./support/test-database.js";

test("email verification and cookie sessions remain consistent across retries", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async t => {
  const databaseName = configureTestDatabase();
  const { createApp } = await import("../src/app.js");
  const { env } = await import("../src/config/env.js");
  const { EmailVerification } = await import("../src/models/email-verification.js");
  const { PushDevice } = await import("../src/models/push-device.js");
  const { University } = await import("../src/models/university.js");
  const { UserSession } = await import("../src/models/user-session.js");
  const { default: mongoose } = await import("mongoose");
  const { default: nodemailer } = await import("nodemailer");
  const db = await connectTestDatabase();
  assert.equal(db.name, databaseName);
  t.after(async () => {
    await db.dropDatabase();
    await mongoose.disconnect();
  });

  await University.create({ name: env.CAMPUS_NAME, shortName: "UI", emailDomain: "ui.edu.ng" });
  await EmailVerification.init();
  env.TRUST_PROXY_HOPS = 1;
  const listener = createApp().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  assert.ok(address && typeof address === "object");
  t.after(() => new Promise(resolve => listener.close(resolve)));
  const url = `http://127.0.0.1:${address.port}/api/auth`;
  const origin = env.CLIENT_ORIGIN.split(",")[0]!;
  const credentials = { email: "session.fixture@stu.ui.edu.ng", password: "Fixture password only" };
  const registration = { ...credentials, fullName: "Session Fixture", matricNumber: "219888" };

  function read(path: string, cookie: string) {
    return fetch(url + path, { headers: { cookie } });
  }
  function write(path: string, body: unknown, cookie?: string) {
    return fetch(url + path, {
      method: "POST",
      headers: { "content-type": "application/json", origin, "x-campusfind-client": "1", ...(cookie && { cookie }) },
      body: JSON.stringify(body),
    });
  }
  function cookies(response: Response) {
    const values = response.headers.getSetCookie();
    assert.equal(values.length, 2);
    return values.map(value => value.split(";")[0]).join("; ");
  }

  let transportOptions: Record<string, unknown> | undefined;
  const messages: { to: string; text: string; html: string }[] = [];
  let deliveryFails = false;
  t.mock.method(nodemailer, "createTransport", (options: Record<string, unknown>) => {
    transportOptions = options;
    return {
      sendMail: async (message: { to: string; text: string; html: string }) => {
        if (deliveryFails) throw Object.assign(new Error("Private relay response"), { code: "EAUTH" });
        messages.push(message);
      },
      close() {},
    };
  });
  Object.assign(env, { NODE_ENV: "production", SMTP_HOST: "smtp.fixture.invalid", SMTP_PORT: 2525, SMTP_SECURE: false, EMAIL_FROM: "mail@fixture.invalid", AUTH_COOKIE_SAME_SITE: "none" });

  const errors = t.mock.method(console, "error", () => {});
  const attempt = (suffix: number, client: string) => fetch(url + "/login", {
    method: "POST", body: "{}", headers: {
      origin, "content-type": "application/json", "x-campusfind-client": "1",
      forwarded: "for=192.0.2." + suffix, "x-forwarded-for": "192.0.2." + suffix + ", " + client,
    },
  });
  for (let i = 1; i <= 10; i++) assert.equal((await attempt(i, "198.51.100.1")).status, 422);
  assert.equal((await attempt(11, "198.51.100.1")).status, 429);
  assert.equal((await attempt(12, "198.51.100.2")).status, 422);
  assert.equal(errors.mock.calls.length, 0);
  errors.mock.restore();

  assert.equal((await read("/me?optional=true", "")).status, 204);
  assert.equal((await read("/me", "")).status, 401);
  const untrusted = await fetch(url + "/register", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://unapproved.example.invalid" },
    body: JSON.stringify(registration),
  });
  assert.equal(untrusted.status, 403);
  assert.equal(messages.length, 0);
  const invalid = await write("/register", { ...registration, email: "fixture@example.invalid" });
  assert.equal(invalid.status, 403);
  const missingMatric = await write("/register", { ...credentials, fullName: registration.fullName });
  assert.equal(missingMatric.status, 422);
  assert.equal((await missingMatric.json()).error.code, "MATRIC_NUMBER_REQUIRED");
  assert.equal(messages.length, 0);
  const beginning = await Promise.all([
    write("/register", { ...registration, email: "  " + credentials.email.toUpperCase() + "  " }),
    write("/register", registration),
  ]);
  assert.deepEqual(beginning.map(response => response.status), [201, 201]);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]!.to, credentials.email);
  assert.equal(transportOptions?.requireTLS, true);
  assert.equal(transportOptions?.port, 2525);
  assert.match(messages[0]!.html, /<html lang="en"/);
  const verification = messages[0]!.text.match(/\b\d{6}\b/)?.[0];
  assert.ok(verification);
  const wrong = await write("/verify-email", { email: credentials.email, code: verification === "000000" ? "000001" : "000000", registration });
  assert.equal(wrong.status, 400);
  const verified = await write("/verify-email", { email: credentials.email, code: verification, registration });
  assert.equal(verified.status, 200);
  assert.ok(verified.headers.getSetCookie().every(header => /HttpOnly/.test(header) && /Secure/.test(header) && /SameSite=None/i.test(header)));
  const first = cookies(verified);
  assert.equal((await read("/me?optional=true", first)).status, 200);
  const crossSite = await fetch(url + "/refresh", {
    method: "POST", headers: { cookie: first, origin: "https://unapproved.example.invalid", "x-campusfind-client": "1" },
  });
  assert.equal(crossSite.status, 403);
  const account = (await verified.json()).data.user;
  assert.equal(account.email, credentials.email);
  assert.equal(account.studentType, "regular");
  assert.equal(account.membership, "student");
  assert.equal(account.role, "student");
  assert.equal(account.matricNumber, registration.matricNumber);
  assert.equal(account.matricVerified, false);
  assert.equal(account.staffWorkspace, undefined);
  const deviceSession = await UserSession.findOne({ user: account.id }).orFail();
  await PushDevice.create({
    user: account.id, session: deviceSession._id, endpoint: "https://updates.push.services.mozilla.com/fixture",
    authHash: "fixture", enabledAt: new Date(),
  });

  const refreshed = await Promise.all([write("/refresh", {}, first), write("/refresh", {}, first)]);
  assert.deepEqual(refreshed.map(response => response.status).sort(), [204, 401]);
  const renewed = cookies(refreshed.find(response => response.status === 204)!);
  assert.notEqual(first, renewed);
  const refreshOnly = renewed.split("; ").filter(part => part.startsWith("campusfind_refresh=")).join("");
  const pending = await read("/me?optional=true", refreshOnly);
  assert.equal(pending.status, 401);
  assert.equal(pending.headers.getSetCookie().length, 0);
  assert.equal((await write("/refresh", {}, first)).status, 401);
  assert.equal((await read("/me", renewed)).status, 200);
  assert.equal(await UserSession.countDocuments({ user: account.id }), 1);
  assert.equal(await PushDevice.countDocuments({ session: deviceSession._id }), 1);

  env.AUTH_COOKIE_SAME_SITE = "lax";
  const login = await write("/login", { ...credentials, email: "  " + credentials.email.toUpperCase() + " " });
  assert.equal(login.status, 200);
  assert.ok(login.headers.getSetCookie().every(header => /SameSite=Lax/i.test(header)));
  const second = cookies(login);
  assert.equal((await write("/logout-all", {}, renewed)).status, 204);
  assert.equal((await read("/me", second)).status, 401);
  for (const stale of [second, refreshOnly]) {
    const guest = await read("/me?optional=true", stale);
    assert.equal(guest.status, 204);
    assert.match(guest.headers.get("cache-control") ?? "", /no-store/);
    const cleared = guest.headers.getSetCookie();
    assert.equal(cleared.length, 2);
    assert.ok(cleared.some(value => value.startsWith("campusfind_access=; Path=/;")));
    assert.ok(cleared.some(value => value.startsWith("campusfind_refresh=; Path=/api/auth;")));
  }
  assert.equal((await write("/refresh", {}, renewed)).status, 401);
  assert.equal(await PushDevice.countDocuments({ user: account.id }), 0);

  const reset = await write("/password-reset/request", { email: credentials.email });
  assert.equal(reset.status, 200);
  assert.equal(messages.length, 2);
  const resetCode = messages[1]!.text.match(/\b\d{6}\b/)?.[0];
  assert.ok(resetCode);
  await EmailVerification.updateOne({ email: credentials.email, purpose: "password_reset" }, { expiresAt: new Date(Date.now() - 10_000) });
  const expired = await write("/password-reset/confirm", { email: credentials.email, code: resetCode, password: "Another fixture password" });
  assert.equal(expired.status, 400);

  deliveryFails = true;
  const warn = t.mock.method(console, "warn", () => {});
  const failure = await write("/register", { ...registration, email: "another-fixture@ui.edu.ng", matricNumber: "219889" });
  assert.equal(failure.status, 503);
  assert.equal((await failure.json()).error.code, "EMAIL_DELIVERY_UNAVAILABLE");
  assert.ok(warn.mock.calls.some(call => String(call.arguments[0]).includes("EAUTH")));
  assert.ok(warn.mock.calls.every(call => !String(call.arguments[0]).includes("another-fixture")));
  deliveryFails = false;
  const retry = await write("/register", { ...registration, email: "another-fixture@ui.edu.ng", matricNumber: "219889" });
  assert.equal(retry.status, 201);
  assert.equal((await retry.json()).data.delivery, "email");
  assert.equal(messages.length, 3);
  await write("/resend-verification", { email: "another-fixture@ui.edu.ng" });
  assert.equal(messages.length, 3, "Successful delivery enforces the resend cooldown.");
});
