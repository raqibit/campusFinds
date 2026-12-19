import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import test from "node:test";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import { configureTestDatabase } from "./support/test-database.js";
import { authenticator } from "../../tests/support/authenticator.mjs";

test("the staff pilot requires a fresh, scoped grant throughout its lifecycle", {
  skip: process.env.RUN_API_INTEGRATION_TESTS !== "1",
}, async t => {
  const name = configureTestDatabase();
  const { createApp } = await import("../src/app.js");
  const { env } = await import("../src/config/env.js");
  const { connectDatabase } = await import("../src/config/database.js");
  const { StaffGrant } = await import("../src/models/staff-grant.js");
  const { University } = await import("../src/models/university.js");
  const { AuditEvent } = await import("../src/models/audit-event.js");
  const { User } = await import("../src/models/user.js");
  const db = await connectDatabase();
  assert.equal(db.name, name);
  t.after(async () => {
    if (db.name === name) await db.dropDatabase();
    await mongoose.disconnect();
  });
  const campus = await University.create({ name: env.CAMPUS_NAME, shortName: "UI", emailDomain: "ui.edu.ng" });
  await StaffGrant.init();
  const password = "Only for isolated tests";
  const passwordHash = await bcrypt.hash(password, 4);
  const [owner, staff, student] = await Promise.all(["owner", "staff", "student"].map((person, i) => User.create({
    email: person + "@ui.edu.ng", passwordHash, university: campus._id, fullName: "Test " + person,
    verified: true, matricNumber: "TEST" + i, membership: i === 1 ? "staff" : "student",
  })));
  const letters = new Map<string, string>();
  let fail = false;
  t.mock.method(nodemailer, "createTransport", () => ({
    sendMail: async ({ to, text }: { to: string; text: string }) => {
      if (fail) throw new Error("Fake mail outage");
      letters.set(to, text.match(/\b[a-f\d]{24}\b/)![0]!);
    },
    close() {},
  }));
  Object.assign(env, {
    FEATURE_STAFF_ACCESS: true, STAFF_OWNER_ID: owner!.id, STAFF_MFA_KEY: randomBytes(32).toString("base64url"),
    CAMPUS_STAFF_EMAILS: staff!.email + ",delivery@ui.edu.ng,late@ui.edu.ng", SMTP_HOST: "smtp.test.invalid", EMAIL_FROM: "no-reply@test.invalid",
  });
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  async function api(path: string, cookie = "", body?: unknown, status = 200, method = body ? "POST" : "GET") {
    const res = await fetch("http://127.0.0.1:" + (address as { port: number }).port + "/api/" + path, {
      method, headers: { cookie, origin: env.CLIENT_ORIGIN.split(",")[0]!, "x-campusfind-client": "1", "content-type": "application/json" },
      body: body && JSON.stringify(body) || undefined,
    });
    const payload = res.status === 204 ? null : await res.json();
    assert.equal(res.status, status, path + " " + (payload?.error?.code ?? ""));
    return { data: payload?.data, cookie: res.headers.getSetCookie().map(v => v.split(";")[0]).join("; ") };
  }
  const signIn = async (email: string) => (await api("auth/login", "", { email, password })).cookie;
  async function activate(cookie: string, code: string, recovery = false) {
    const { data } = await api("staff/setup", cookie, { code, password, recovery });
    const challenge = { expires: data.expires, token: data.token, recovery, code: authenticator(data.key) };
    const result = await api("staff/activate", cookie, challenge);
    assert.equal(result.data.recoveryCodes.length, 6);
    await api("staff/activate", cookie, challenge, 401);
    return { ...result, key: data.key };
  }
  let ownerSession = await signIn(owner!.email);
  let staffSession = await signIn(staff!.email);
  const ordinary = await signIn(student!.email);
  const assignment = { role: "security", days: 30, email: staff!.email };

  await t.test("unauthorised and unverified sessions cannot grant themselves privileges", async () => {
    await api("staff/me", "", undefined, 401);
    await api("staff/me", ordinary, undefined, 403);
    await api("staff/owner-invite", staffSession, { password }, 403);
    await api("staff/invitations", staffSession, assignment, 403);
    await api("staff/team", ownerSession, undefined, 403);
    await api("staff/owner-invite", ownerSession, { password }, 201);
    const code = letters.get(owner!.email)!;
    await api("staff/setup", staffSession, { code, password, recovery: false }, 403);
    const result = await activate(ownerSession, code);
    ownerSession = result.cookie;
    await api("staff/team", ownerSession);
    await api("staff/invitations", ownerSession, { ...assignment, email: student!.email }, 403);
    await api("staff/invitations", ownerSession, { ...assignment, role: "owner" }, 422);
    const mine = (await api("staff/me", ownerSession)).data.grant;
    await api("staff/team/" + mine.id, ownerSession, { version: mine.version, action: "revoke", reason: "end" }, 409, "PATCH");
  });
  await t.test("delivery failures and expired invitations do not grant access", async () => {
    fail = true;
    await api("staff/invitations", ownerSession, { ...assignment, email: "delivery@ui.edu.ng" }, 503);
    fail = false;
    const failed = await StaffGrant.findOne({ state: "failed" }).select("+inviteHash");
    assert.ok(failed && !failed.inviteHash);
    assert.equal((await api("staff/operations", ownerSession)).data.failedInvites, 1);
    await api("staff/invitations", ownerSession, assignment, 201);
    await api("staff/invitations", ownerSession, assignment, 429);
    await StaffGrant.updateOne({ email: staff!.email }, { inviteExpiresAt: new Date(0), sentAt: new Date(0) });
    const code = letters.get(staff!.email)!;
    await api("staff/setup", staffSession, { code, password, recovery: false }, 403);
    await api("staff/invitations", ownerSession, assignment, 201);
    await api("staff/setup", staffSession, { code, password, recovery: false }, 403);
  });
  await t.test("staff can work assigned cases but cannot appoint staff or see admin analytics", async () => {
    const result = await activate(staffSession, letters.get(staff!.email)!);
    staffSession = result.cookie;
    await api("staff/team", staffSession, undefined, 403);
    await api("admin/overview", staffSession, undefined, 403);
    await api("staff/operations", staffSession, undefined, 403);
    await api("admin/handover-agenda?day=2026-12-19", staffSession);
    const user = (await api("auth/me", staffSession)).data.user;
    assert.equal(user.role, "security");
    assert.ok(user.staffRemainingMs > 0 && user.staffRemainingMs <= 900000);
    await api("staff/lock", staffSession, {}, 204);
    await api("admin/handover-agenda", staffSession, undefined, 403);
    const freshCode = authenticator(result.key, 1);
    const unlocked = await api("staff/unlock", staffSession, { password, code: freshCode });
    staffSession = unlocked.cookie;
    await api("staff/unlock", staffSession, { password, code: freshCode }, 409);
    const recovery = result.data.recoveryCodes[0];
    const replaced = await activate(staffSession, recovery, true);
    staffSession = replaced.cookie;
    await api("staff/setup", staffSession, { password, code: recovery, recovery: true }, 403);
    const team = (await api("staff/team", ownerSession)).data;
    assert.doesNotMatch(JSON.stringify(team), /"(recoveryHashes|factor|inviteHash|lastStep|passwordHash)":/);
    assert.ok(!JSON.stringify(await AuditEvent.find()).includes(recovery));
  });
  await t.test("a role change or revocation takes effect without changing the base account", async () => {
    const current = (await api("staff/me", staffSession)).data.grant;
    const path = "staff/team/" + current.id;
    const change = { action: "admin", version: current.version, reason: "assignment" };
    await api(path, ownerSession, change, 204, "PATCH");
    await api(path, ownerSession, change, 409, "PATCH");
    await api("staff/me", staffSession, undefined, 401);
    const signedIn = await signIn(staff!.email);
    await api("admin/overview", signedIn, undefined, 403);
    const revised = (await api("staff/me", signedIn)).data.grant;
    assert.equal(revised.role, "admin");
    await api(path, ownerSession, { ...change, action: "revoke", version: revised.version }, 204, "PATCH");
    await api("staff/me", signedIn, undefined, 401);
    const locked = await signIn(staff!.email);
    assert.equal((await api("staff/me", locked)).data.grant.state, "revoked");
    assert.equal((await User.findById(staff!._id))?.role, "student");
    assert.equal((await User.findById(staff!._id))?.suspendedAt, null);
  });
});
