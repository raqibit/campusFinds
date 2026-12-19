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
  const { Claim } = await import("../src/models/claim.js");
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
  let replacementKey = "";
  const ordinary = await signIn(student!.email);
  const assignment = { role: "security", days: 30, email: staff!.email };

  await t.test("unauthorised and unverified sessions cannot grant themselves privileges", async () => {
    await api("staff/me", "", undefined, 401);
    await api("staff/me", ordinary, undefined, 403);
    await api("staff/owner-invite", ordinary, { password }, 403);
    await api("staff/invitations", staffSession, assignment, 403);
    await api("staff/team", ownerSession, undefined, 403);
    await api("staff/owner-invite", ownerSession, { password }, 201);
    const code = letters.get(owner!.email)!;
    await api("staff/setup", staffSession, { code, password, recovery: false }, 403);
    const result = await activate(ownerSession, code);
    ownerSession = result.cookie;
    await api("staff/team", ownerSession);
    const reportCheck = (await api("staff/report-health", ownerSession)).data;
    assert.equal(reportCheck.counts.public, 0);
    assert.deepEqual(Object.keys(reportCheck.counts).sort(), ["archivedOrRejected", "missingReporter", "outsideBinding", "public", "samples", "trash"]);
    await api("staff/invitations", ownerSession, { ...assignment, email: student!.email }, 403);
    await api("staff/invitations", ownerSession, { ...assignment, role: "owner" }, 422);
    const mine = (await api("staff/me", ownerSession)).data.grant;
    await api("staff/team/" + mine.id, ownerSession, { version: mine.version, action: "revoke", reason: "end" }, 409, "PATCH");
  });
  await t.test("temporary student review is opt-in, protects staff and supports one appeal without granting a session", async () => {
    const search = "staff/students/search";
    const member = "staff/students/" + student!.id;
    const input = { days: 1, reason: "privacy" };
    await api(search, ownerSession, {}, 403);
    env.FEATURE_STUDENT_REVIEW = true;
    await api(search, ordinary, {}, 403);
    await api("staff/students/" + owner!.id + "/suspend", ownerSession, input, 404);
    await api("staff/students/" + staff!.id + "/suspend", ownerSession, input, 404);
    const byEmail = await api(search, ownerSession, { query: student!.email });
    assert.equal(byEmail.data.results.length, 1);
    assert.deepEqual(Object.keys(byEmail.data.results[0]).sort(), ["email", "fullName", "id", "pendingDeletion", "review"]);
    const byNumber = await api(search, ownerSession, { query: student!.matricNumber });
    assert.equal(byNumber.data.results[0].id, student!.id);
    await api(member + "/suspend", ownerSession, { ...input, days: 1000 }, 422);
    const claim = await Claim.create({ claimant: student!._id, match: new mongoose.Types.ObjectId(), privateDetail: "Isolated evidence" });
    await api(member + "/suspend", ownerSession, input, 409);
    await Claim.updateOne({ _id: claim._id }, { status: "rejected" });
    await User.updateOne({ _id: student!._id }, { "deletionRequest.status": "pending" });
    await api(member + "/suspend", ownerSession, input, 404);
    await User.updateOne({ _id: student!._id }, { "deletionRequest.status": "declined" });
    const review = (await api(member + "/suspend", ownerSession, input)).data.review;
    assert.equal(review.reason, "privacy");
    await api(member + "/suspend", ownerSession, input, 404);
    await api("auth/me", ordinary, undefined, 401);
    await api("auth/refresh", ordinary, {}, 401);
    const credentials = { email: student!.email, password };
    await api("auth/login", "", credentials, 403);
    await api("auth/appeal", "", { ...credentials, password: "invalid", basis: "mistake" }, 401);
    const accepted = await api("auth/appeal", "", { ...credentials, basis: "mistake" }, 204);
    assert.equal(accepted.cookie, "");
    await api("auth/appeal", "", { ...credentials, basis: "mistake" }, 409);
    const queue = await api(search, ownerSession, { appeals: true });
    assert.equal(queue.data.results[0].review.appeal, "mistake");
    assert.equal(queue.data.results[0].review.canUphold, false);
    await api(member + "/decision", ownerSession, { decision: "uphold", reviewId: review.id }, 409);
    await api(member + "/decision", ownerSession, { decision: "restore", reviewId: review.id }, 200);
    await api(member + "/decision", ownerSession, { decision: "restore", reviewId: review.id }, 409);
    assert.equal((await User.findById(student!._id).select("+restriction"))?.restriction, undefined);
    await api("auth/me", ordinary, undefined, 401);
    const next = (await api(member + "/suspend", ownerSession, input)).data.review;
    assert.notEqual(next.id, review.id);
    await api(member + "/decision", ownerSession, { decision: "restore", reviewId: review.id }, 409);
    await User.updateOne({ _id: student!._id }, { "restriction.until": new Date(0) });
    const expired = await api("auth/me", await signIn(student!.email));
    assert.ok(!JSON.stringify(expired.data).includes(next.id));
    assert.equal((await api(search, ownerSession, {})).data.results.length, 0);
    assert.equal((await User.findById(student!._id))?.suspendedAt, null);
    assert.equal(await AuditEvent.countDocuments({ action: "student.appealed", targetId: student!.id }), 1);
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
    await api("staff/report-health", staffSession, undefined, 403);
    await api("staff/students/search", staffSession, {}, 403);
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
    replacementKey = replaced.key;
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
    const search = "staff/students/search";
    await api(search, signedIn, { appeals: true }, 403);
    const reviewer = (await api("staff/unlock", signedIn, { password, code: authenticator(replacementKey, 1) })).cookie;
    await api("staff/owner-invite", reviewer, { password }, 403);
    const member = "staff/students/" + student!.id;
    const review = (await api(member + "/suspend", ownerSession, { days: 3, reason: "safety" })).data.review;
    const decision = { decision: "uphold", reviewId: review.id };
    await api(member + "/decision", reviewer, decision, 409);
    const { appeal } = await import("../src/services/student-review.js");
    await appeal(student!.id, campus.id, "clarification");
    const pending = (await api(search, reviewer, { appeals: true })).data.results;
    assert.equal(pending[0].review.canUphold, true);
    const kept = (await api(member + "/decision", reviewer, decision)).data.review;
    assert.equal(kept.upheld, true);
    assert.equal(kept.until, review.until);
    await api(member + "/decision", reviewer, decision, 409);
    assert.deepEqual((await api(search, reviewer, { appeals: true })).data.results, []);
    await api(member + "/decision", ownerSession, { ...decision, decision: "restore" });
    await api(path, ownerSession, { ...change, action: "revoke", version: revised.version }, 204, "PATCH");
    await api("staff/me", reviewer, undefined, 401);
    const locked = await signIn(staff!.email);
    assert.equal((await api("staff/me", locked)).data.grant.state, "revoked");
    assert.equal((await User.findById(staff!._id))?.role, "student");
    assert.equal((await User.findById(staff!._id))?.suspendedAt, null);
  });
});
