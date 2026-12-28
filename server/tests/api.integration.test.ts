import assert from "node:assert/strict";
import test from "node:test";
import { startTestStorage } from "./support/s3-fixture.js";
import { configureTestDatabase, connectTestDatabase } from "./support/test-database.js";

if (process.env.RUN_API_INTEGRATION_TESTS !== "1") {
  test("API integration suite (set RUN_API_INTEGRATION_TESTS=1 to run)", { skip: "integration tests are opt-in" }, () => {});
} else {
  const databaseName = configureTestDatabase();
  const storage = await startTestStorage();
  test.after(storage.close);
  const { createApp } = await import("../src/app.js");
  const { env } = await import("../src/config/env.js");
  const { ChatMessage } = await import("../src/models/chat-message.js");
  const { CampusFollow } = await import("../src/models/campus-follow.js");
  const { CampusStatus, CampusStatusReaction } = await import("../src/models/campus-status.js");
  const { Claim } = await import("../src/models/claim.js");
  const { AuditEvent } = await import("../src/models/audit-event.js");
  const { Handover } = await import("../src/models/handover.js");
  const { ForumFlag } = await import("../src/models/forum-flag.js");
  const { Match } = await import("../src/models/match.js");
  const { MatchingJob } = await import("../src/models/matching-job.js");
  const { Notification } = await import("../src/models/notification.js");
  const { PushDevice } = await import("../src/models/push-device.js");
  const { deliverNextPush } = await import("../src/services/push-delivery.js");
  const { Report } = await import("../src/models/report.js");
  const { University } = await import("../src/models/university.js");
  const { User } = await import("../src/models/user.js");
  const { UserSession } = await import("../src/models/user-session.js");
  const { signAccessToken } = await import("../src/services/jwt.js");
  const { default: mongoose } = await import("mongoose");
  const { default: bcrypt } = await import("bcryptjs");

  type Session = { token: string; userId: string; sessionId: string };
  type Fixture = {
    owner: Session;
    finder: Session;
    outsider: Session;
    security: Session;
    admin: Session;
    matchId: string;
  };

  let baseUrl = "";
  let server: ReturnType<typeof createApp> extends never ? never : Awaited<ReturnType<typeof startServer>>;

  async function startServer(app: ReturnType<typeof createApp>) {
    const listener = app.listen(0);
    await new Promise<void>((resolve, reject) => {
      listener.once("listening", () => resolve());
      listener.once("error", reject);
    });
    const address = listener.address();
    if (!address || typeof address === "string") throw new Error("The integration server did not bind to a TCP port.");
    return { listener, url: `http://127.0.0.1:${address.port}` };
  }

  async function request(path: string, init?: RequestInit) {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers || {}) },
    });
    const body = response.status === 204 ? undefined : await response.json() as { data?: Record<string, unknown> | Array<unknown>; meta?: { total: number }; error?: { code?: string } };
    return { response, body };
  }

  function auth(session: Session) {
    return { Authorization: `Bearer ${session.token}` };
  }

  async function createFixture(): Promise<Fixture> {
    const university = await University.findOne({ shortName: "UI" }) ?? await University.create({
      name: "University of Ibadan",
      shortName: "UI",
      emailDomain: "stu.ui.edu.ng",
      campuses: ["Main campus"],
    });
    const users = await User.create([
      { fullName: "Integration Owner", email: `owner-${Date.now()}@ui.edu.ng`, matricNumber: `OWN-${Date.now()}`, university: university._id, verified: true, role: "student" },
      { fullName: "Integration Finder", email: `finder-${Date.now()}@ui.edu.ng`, matricNumber: `FND-${Date.now()}`, university: university._id, verified: true, role: "finder" },
      { fullName: "Integration Outsider", email: `outsider-${Date.now()}@ui.edu.ng`, matricNumber: `OUT-${Date.now()}`, university: university._id, verified: true, role: "student" },
      { fullName: "Integration Security", email: `security-${Date.now()}@integration.example.edu`, matricNumber: `SEC-${Date.now()}`, university: university._id, verified: true, role: "security" },
      { fullName: "Integration Admin", email: `admin-${Date.now()}@integration.example.edu`, matricNumber: `ADM-${Date.now()}`, university: university._id, verified: true, role: "admin" },
    ]);
    const [owner, finder, outsider, security, admin] = users;
    if (!owner || !finder || !outsider || !security || !admin) throw new Error("Fixture users were not created.");

    const tokenFor = async (user: typeof owner): Promise<Session> => {
      const session = await UserSession.create({
        user: user._id,
        refreshTokenHash: `integration-${user.id}-${Math.random().toString(36).slice(2)}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      return {
        userId: user.id,
        sessionId: session.id,
        token: signAccessToken({ sub: user.id, universityId: university.id, sid: session.id }),
      };
    };
    const [lostReport, foundReport] = await Report.create([
      {
        university: university._id,
        reporter: owner._id,
        type: "lost",
        title: "Black wallet",
        category: "Wallet",
        publicDescription: "Black leather wallet lost near the library.",
        privateDetails: "A small scratch beside the card slot.",
        location: { label: "Main library" },
        happenedAt: new Date(),
        status: "claimed",
      },
      {
        university: university._id,
        reporter: finder._id,
        type: "found",
        title: "Wallet found near library",
        category: "Wallet",
        publicDescription: "Black wallet found near the library.",
        privateDetails: "A small scratch beside the card slot.",
        location: { label: "Main library" },
        happenedAt: new Date(),
        status: "matched",
      },
    ]);
    const match = await Match.create({
      university: university._id,
      lostReport: lostReport._id,
      foundReport: foundReport._id,
      score: 92,
      factors: { image: 50, text: 95, attributes: 100, location: 100, date: 100 },
      status: "suggested",
      descriptionAssessment: { explanation: "Legacy generated text must stay out of the API." },
    });
    const [ownerSession, finderSession, outsiderSession, securitySession, adminSession] = await Promise.all([
      tokenFor(owner), tokenFor(finder), tokenFor(outsider), tokenFor(security), tokenFor(admin),
    ]);
    return { owner: ownerSession, finder: finderSession, outsider: outsiderSession, security: securitySession, admin: adminSession, matchId: match.id };
  }

  test.before(async () => {
    await connectTestDatabase();
    assert.equal(mongoose.connection.db?.databaseName, databaseName);
    await Report.init();
    const started = await startServer(createApp());
    server = started;
    baseUrl = started.url;
  });

  test.after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.listener.close((error) => error ? reject(error) : resolve()));
    if (mongoose.connection.db?.databaseName === databaseName) await mongoose.connection.dropDatabase();
    await mongoose.connection.close();
  });

  test("runs the authenticated recovery workflow end to end", async (context) => {
    const fixture = await createFixture();
    await context.test("upload a lost-item photo, publish once and open its normalised image", async t => {
      const previous = { API_PUBLIC_URL: env.API_PUBLIC_URL };
      Object.assign(env, { API_PUBLIC_URL: baseUrl });
      try {
        const { default: sharp } = await import("sharp");
        const png = await sharp({ create: { width: 12, height: 8, channels: 3, background: "navy" } }).png().toBuffer();
        const form = new FormData();
        form.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "keys.png");
        form.append("purpose", "report-media");
        const { S3Client } = await import("@aws-sdk/client-s3");
        const unavailable = t.mock.method(S3Client.prototype, "send", async () => { throw Object.assign(new Error(), { name: "CredentialsProviderError" }); });
        try {
          const failed = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: form });
          assert.equal(failed.status, 503);
          assert.equal((await failed.json()).error.code, "UPLOAD_STORAGE_UNAVAILABLE");
        } finally {
          unavailable.mock.restore();
        }
        const upload = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: form });
        assert.equal(upload.status, 201);
        const { data: photo } = await upload.json() as { data: { key: string; contentType: string; publicUrl: string } };
        assert.equal(photo.contentType, "image/jpeg");
        assert.equal((await fetch(photo.publicUrl)).status, 404);
        const input = {
          submissionId: "11".repeat(16), type: "lost", title: "Missing keyring", category: "Keys",
          location: { label: "Main library", noticedAt: "Zik" }, happenedAt: null, timeWindow: "afternoon",
          publicDescription: "Two copper keys attached to a navy loop.", imageKeys: [photo.key], photoKinds: ["reference"],
        };
        const publish = (session: Session) => request("/api/reports", { method: "POST", headers: auth(session), body: JSON.stringify(input) });
        assert.equal((await publish(fixture.finder)).response.status, 403);
        const first = await publish(fixture.owner);
        assert.equal(first.response.status, 201);
        const report = first.body!.data as { _id: string; imageUrls: string[]; photoKinds: string[]; happenedAt: string | null; location: { noticedAt: string } };
        assert.deepEqual(report.imageUrls, [photo.publicUrl]);
        assert.deepEqual(report.photoKinds, ["reference"]);
        assert.equal(report.happenedAt, null);
        assert.equal(report.location.noticedAt, "Nnamdi Azikiwe Hall");
        const byRoute = await request("/api/reports?landmark=Zik");
        assert.ok((byRoute.body!.data as { _id: string }[]).some(item => item._id === report._id));
        const candidates = await request("/api/reports/mine?active=true&type=lost&category=Keys", { headers: auth(fixture.owner) });
        assert.deepEqual((candidates.body!.data as { _id: string }[]).map(item => item._id), [report._id]);
        const edit = await request("/api/reports/" + report._id, {
          method: "PATCH", headers: auth(fixture.owner), body: JSON.stringify({ imageKeys: [photo.key], title: "Copper keyring" }),
        });
        assert.equal(edit.response.status, 202);
        assert.deepEqual((edit.body!.data as { photoKinds: string[] }).photoKinds, ["reference"]);
        const retry = await publish(fixture.owner);
        assert.equal(retry.response.status, 200);
        assert.equal((retry.body!.data as { _id: string })._id, report._id);
        const image = await fetch(report.imageUrls[0]);
        assert.equal(image.status, 200);
        assert.equal(image.headers.get("content-type"), "image/jpeg");
        assert.equal(image.headers.get("content-disposition"), "inline");
        assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).width, 12);
        assert.ok(image.url.startsWith(storage.base));
        assert.equal((await fetch(storage.base + photo.key)).status, 403);
        assert.equal(new URL(image.url).searchParams.get("X-Amz-Expires"), "300");
        const path = "/api/reports/" + report._id;
        await Report.updateOne({ _id: report._id }, { imageUrls: [report.imageUrls[0].replace(baseUrl, "https://previous.example.invalid")] });
        const relocated = (await request(path)).body!.data as { imageUrls: string[]; imageKeys?: string[] };
        assert.deepEqual(relocated.imageUrls, report.imageUrls);
        assert.equal(relocated.imageKeys, undefined);
        assert.ok(((await request("/api/reports?q=lost")).body!.data as { _id: string }[]).some(row => row._id === report._id));
        await Report.updateOne({ _id: report._id }, { trashedAt: new Date() });
        assert.equal((await request(path)).response.status, 404);
        assert.equal((await fetch(report.imageUrls[0])).status, 404);
        assert.ok(!((await request("/api/reports")).body!.data as { _id: string }[]).some(row => row._id === report._id));
        await Report.updateOne({ _id: report._id }, { $unset: { trashedAt: 1 } });
        const ownerAction = (suffix: string, method: string) => request(path + suffix, { method, headers: auth(fixture.owner) });
        assert.equal((await ownerAction("/permanent", "DELETE")).response.status, 404);
        assert.equal((await ownerAction("", "DELETE")).response.status, 204);
        assert.equal((await request(path)).response.status, 404);
        assert.equal((await fetch(report.imageUrls[0])).status, 404);
        const trash = await request("/api/reports/mine?trash=true", { headers: auth(fixture.owner) });
        assert.ok((trash.body!.data as { _id: string }[]).some(row => row._id === report._id));
        assert.equal((await request(path + "/restore", { method: "POST", headers: auth(fixture.outsider) })).response.status, 404);
        assert.equal((await ownerAction("/restore", "POST")).response.status, 204);
        assert.equal((await ownerAction("/restore", "POST")).response.status, 204);
        assert.equal((await fetch(report.imageUrls[0])).status, 200);
        const recover = () => request("/api/reports/" + report._id + "/resolve", {
          method: "POST", headers: auth(fixture.owner), body: JSON.stringify({ reason: "self_recovered" }),
        });
        assert.deepEqual((await recover()).body!.data, { id: report._id, status: "archived", resolution: "self_recovered" });
        assert.equal((await recover()).response.status, 200);
        const { createMatchSuggestions } = await import("../src/services/matching.js");
        assert.deepEqual(await createMatchSuggestions(report._id, 0, 0), []);
        assert.ok((await request("/api/reports/" + report._id, { method: "DELETE", headers: auth(fixture.owner) })).response.ok);
        assert.equal((await fetch(photo.publicUrl, { redirect: "manual" })).status, 404);
        storage.setClockOffset(301);
        try { assert.equal((await fetch(image.url)).status, 403); }
        finally { storage.setClockOffset(0); }
        assert.equal((await ownerAction("/permanent", "DELETE")).response.status, 204);
        assert.equal((await ownerAction("/restore", "POST")).response.status, 404);
      } finally {
        Object.assign(env, previous);
      }
    });
    const oldRetention = env.CHAT_RETENTION_DAYS;
    env.CHAT_RETENTION_DAYS = 10;
    context.after(() => { env.CHAT_RETENTION_DAYS = oldRetention; });

    const health = await request("/health");
    assert.equal(health.response.status, 200);
    const attention = (session: Session) => request("/api/cases/attention", { headers: auth(session) });
    assert.deepEqual((await attention(fixture.owner)).body?.data, { needsAttention: true });
    assert.deepEqual((await attention(fixture.finder)).body?.data, { needsAttention: false });
    const readiness = await request("/ready");
    assert.equal(readiness.response.status, 200);
    const reportPage = await request("/api/reports?page=1&limit=1");
    assert.equal(reportPage.response.status, 200);
    assert.equal((reportPage.body?.data as Array<unknown>).length, 1);
    assert.equal((reportPage.body?.meta as Record<string, unknown>).total, 2);
    const publicReport = (reportPage.body?.data as Array<Record<string, unknown>>)[0];
    assert.equal(publicReport?.privateDetails, undefined);
    const publicReporter = publicReport?.reporter as Record<string, unknown>;
    assert.equal(publicReporter?.fullName, undefined);
    assert.equal(publicReporter?._id, undefined);
    const outOfRangePage = await request("/api/reports?page=501");
    assert.equal(outOfRangePage.response.status, 422);

    const unauthorized = await request("/api/notifications");
    assert.equal(unauthorized.response.status, 401);
    assert.equal((await request("/api/cases/mine")).response.status, 401);
    const unrelatedCases = await request("/api/cases/mine", { headers: auth(fixture.outsider) });
    assert.deepEqual(unrelatedCases.body?.data, []);
    const casesBeforeClaim = await request("/api/cases/mine", { headers: auth(fixture.owner) });
    const firstCase = (casesBeforeClaim.body?.data as Array<Record<string, unknown>>)[0];
    assert.equal(firstCase.stage, "match");
    assert.equal(firstCase.needsAttention, true);

    for (const formerRoute of ["session", "register", "link"]) {
      const removed = await request("/api/auth/supabase/" + formerRoute, {
        method: "POST", headers: auth(fixture.owner), body: "{}",
      });
      assert.equal(removed.response.status, 404);
    }

    const universityList = await request("/api/auth/universities");
    assert.equal(universityList.response.status, 404);

    const chatBeforeClaim = await request(`/api/chats/${fixture.matchId}/messages`, { headers: auth(fixture.owner) });
    assert.equal(chatBeforeClaim.response.status, 404);

    const topics = await request("/api/forum/topics", { headers: auth(fixture.owner) });
    assert.equal(topics.response.status, 200);
    assert.deepEqual((topics.body?.data as Array<Record<string, unknown>>).map((topic) => topic.slug), ["fun-and-interests", "studies-and-study-groups"]);

    const thread = await request("/api/forum/topics/fun-and-interests/threads", {
      method: "POST",
      headers: auth(fixture.owner),
      body: JSON.stringify({ title: "Best place to take a study break?", body: "Share a peaceful place around campus to relax between classes." }),
    });
    assert.equal(thread.response.status, 201);
    const threadId = String((thread.body?.data as Record<string, unknown>)._id);
    assert.equal((await request("/api/forum/threads")).response.status, 401);
    const study = await request("/api/forum/topics/studies-and-study-groups/threads", {
      method: "POST", headers: auth(fixture.finder),
      body: JSON.stringify({ title: "Statistics revision meetup", body: "Looking for students to review probability exercises at the library." }),
    });
    assert.equal(study.response.status, 201);
    const studyId = (study.body?.data as { _id: string })._id;
    const studyFeed = await request("/api/forum/topics/studies-and-study-groups/threads", { headers: auth(fixture.owner) });
    assert.deepEqual((studyFeed.body?.data as { _id: string }[]).map(row => row._id), [studyId]);
    const overview = await request("/api/forum/threads?limit=1", { headers: auth(fixture.owner) });
    assert.equal(overview.response.status, 200);
    assert.deepEqual((overview.body?.data as { _id: string }[]).map(row => row._id), [studyId]);
    assert.equal((overview.body as unknown as { meta: { total: number } }).meta.total, 2);
    const next = await request("/api/forum/threads?page=2&limit=1", { headers: auth(fixture.owner) });
    assert.deepEqual((next.body?.data as { _id: string }[]).map(row => row._id), [threadId]);

    const reply = await request(`/api/forum/threads/${threadId}/replies`, {
      method: "POST",
      headers: auth(fixture.finder),
      body: JSON.stringify({ body: "The gardens near the library are calm in the afternoon." }),
    });
    assert.equal(reply.response.status, 201);
    const replyId = String((reply.body?.data as Record<string, unknown>)._id);

    const forumFlag = await request(`/api/forum/replies/${replyId}/flags`, {
      method: "POST",
      headers: auth(fixture.outsider),
      body: JSON.stringify({ reason: "other", details: "Test moderation report." }),
    });
    assert.equal(forumFlag.response.status, 201);
    assert.equal(await ForumFlag.countDocuments({ targetId: replyId, status: "open" }), 1);

    const forumFlags = await request("/api/admin/forum-flags", { headers: auth(fixture.admin) });
    assert.equal(forumFlags.response.status, 200);
    const securityForumFlags = await request("/api/admin/forum-flags", { headers: auth(fixture.security) });
    assert.equal(securityForumFlags.response.status, 403);
    const forumFlagId = String(((forumFlags.body?.data as Array<Record<string, unknown>>)[0])?._id);
    const moderated = await request(`/api/admin/forum-flags/${forumFlagId}`, {
      method: "PATCH",
      headers: auth(fixture.admin),
      body: JSON.stringify({ action: "hide", reviewNote: "Removed the reported reply during testing." }),
    });
    assert.equal(moderated.response.status, 200);
    const forumDetail = await request(`/api/forum/threads/${threadId}`, { headers: auth(fixture.owner) });
    assert.equal(forumDetail.response.status, 200);
    assert.equal(((forumDetail.body?.data as Record<string, unknown>).replies as Array<unknown>).length, 0);

    const claim = await request("/api/claims", {
      method: "POST",
      headers: auth(fixture.owner),
      body: JSON.stringify({ matchId: fixture.matchId, privateMark: "A small scratch beside the card slot.", privateDetail: "The scratch is beside the card slot." }),
    });
    assert.equal(claim.response.status, 201);
    const claimId = String((claim.body?.data as Record<string, unknown>).id);
    await context.test("claim evidence stays private and downloads only through a reviewer link", async () => {
      const previous = { API_PUBLIC_URL: env.API_PUBLIC_URL };
      Object.assign(env, { API_PUBLIC_URL: baseUrl });
      try {
        const bytes = "%PDF-1.4\nSynthetic proof fixture\n%%EOF\n";
        const form = new FormData();
        form.append("file", new Blob([bytes], { type: "application/pdf" }), "test-proof.pdf");
        form.append("purpose", "claim-evidence");
        const upload = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: form });
        assert.equal(upload.status, 201);
        const { data: { key } } = await upload.json() as { data: { key: string } };
        assert.equal((await request("/api/uploads/public?key=" + encodeURIComponent(key))).response.status, 404);
        await Claim.updateOne({ _id: claimId }, { proofKeys: [key] });
        const evidencePath = "/api/admin/claims/" + claimId + "/evidence/0";
        assert.equal((await request(evidencePath, { headers: auth(fixture.owner) })).response.status, 403);
        const approved = await request(evidencePath, { headers: auth(fixture.security) });
        assert.equal(approved.response.status, 200);
        const { url } = approved.body!.data as { url: string };
        const evidence = await fetch(url);
        assert.equal(evidence.headers.get("content-disposition"), "attachment");
        assert.equal(await evidence.text(), bytes);
        await Claim.updateOne({ _id: claimId }, { proofKeys: [] });
        assert.equal((await request("/api/uploads/release", { method: "POST", headers: auth(fixture.owner), body: JSON.stringify({ purpose: "claim-evidence", key }) })).response.status, 204);
        assert.equal((await fetch(url)).status, 404);
      } finally {
        Object.assign(env, previous);
      }
    });
    const unrelatedKey = `claim-evidence/${fixture.outsider.userId}/00000000-0000-4000-8000-000000000000.pdf`;
    await Claim.updateOne({ _id: claimId }, { proofKeys: [unrelatedKey] });
    const unrelatedEvidence = await request(`/api/admin/claims/${claimId}/evidence/0`, { headers: auth(fixture.security) });
    assert.equal(unrelatedEvidence.response.status, 404);
    assert.equal(unrelatedEvidence.body?.error?.code, "EVIDENCE_NOT_FOUND");
    await Claim.updateOne({ _id: claimId }, { proofKeys: [] });
    const ownerClaim = await request(`/api/claims/match/${fixture.matchId}`, { headers: auth(fixture.owner) });
    assert.equal(ownerClaim.response.status, 200);
    assert.equal((ownerClaim.body?.data as Record<string, unknown>)._id, claimId);
    const outsiderClaim = await request(`/api/claims/${claimId}`, { headers: auth(fixture.outsider) });
    assert.equal(outsiderClaim.response.status, 404);
    const inReview = await request("/api/cases/mine", { headers: auth(fixture.finder) });
    const finderCase = (inReview.body?.data as Array<{ stage: string; claim: Record<string, unknown> }>)[0];
    assert.equal(finderCase.stage, "review");
    assert.equal(finderCase.claim.id, undefined);
    assert.equal(JSON.stringify(finderCase).includes("scratch beside the card slot"), false);
    const relatedReports = await Match.findById(fixture.matchId).select("foundReport").lean();
    assert.ok(relatedReports);
    const foundPath = "/api/reports/" + relatedReports.foundReport;
    const locked = await request(foundPath + "/manage", { headers: auth(fixture.finder) });
    assert.equal((locked.body?.data as { editable: boolean }).editable, false);
    assert.equal((await request(foundPath, {
      method: "PATCH", headers: auth(fixture.finder), body: JSON.stringify({ title: "Edit during review" }),
    })).response.status, 409);



    const staffClaims = await request("/api/admin/claims", { headers: auth(fixture.security) });
    assert.equal(staffClaims.response.status, 200);
    assert.equal((staffClaims.body?.data as Array<unknown>).length, 1);

    assert.equal((staffClaims.body?.data as Array<{assessment: {clueAgreement: string}}>)[0].assessment.clueAgreement, "Exact private clue");
    const reviewInput: RequestInit = {
      method: "PATCH",
      headers: auth(fixture.security),
      body: JSON.stringify({
        status: "approved",
        reviewNote: "The private detail matches the found report.",
        handoverPoint: "Main library help desk",
        scheduledFor: new Date(Date.now() + 86_400_000).toISOString(),
      }),
    };
    const reviewResults = await Promise.all([
      request(`/api/admin/claims/${claimId}`, reviewInput),
      request(`/api/admin/claims/${claimId}`, reviewInput),
    ]);
    assert.deepEqual(reviewResults.map((review) => review.response.status).sort(), [200, 409]);

    const message = await request(`/api/chats/${fixture.matchId}/messages`, {
      method: "POST",
      headers: auth(fixture.owner),
      body: JSON.stringify({ clientMessageId: "library-arrival", body: "I can meet at the library help desk." }),
    });
    assert.equal(message.response.status, 201);
    assert.equal((await Notification.countDocuments({ user: fixture.finder.userId, kind: "chat" })), 1);

    await context.test("case chat streams updates and resumes without repeating a message", async () => {
      const path = "/api/chats/" + fixture.matchId;
      const stream = await fetch(baseUrl + path + "/events", { headers: auth(fixture.finder), signal: AbortSignal.timeout(5000) });
      assert.equal(stream.headers.get("content-type")?.split(";")[0], "text/event-stream");
      const reader = stream.body!.getReader();
      try {
        assert.match(new TextDecoder().decode((await reader.read()).value), /refresh/);
        const retry = await request(path + "/messages", { method: "POST", headers: auth(fixture.owner),
          body: JSON.stringify({ clientMessageId: "library-arrival", body: "I can meet at the library help desk." }) });
        const original = message.body!.data as { _id: string; createdAt: string };
        assert.equal((retry.body!.data as { _id: string })._id, original._id);
        await request(path + "/messages", { method: "POST", headers: auth(fixture.finder),
          body: JSON.stringify({ clientMessageId: "finder-arrival", body: "See you there." }) });
        assert.match(new TextDecoder().decode((await reader.read()).value), /refresh/);
        const resumed = await request(path + "/messages?after=" + original.createdAt + "&afterId=" + original._id, { headers: auth(fixture.owner) });
        assert.deepEqual((resumed.body?.data as {body:string}[]).map(row=>row.body), ["See you there."]);
      } finally { await reader.cancel(); }
    });

    const blockedMessage = await request(`/api/chats/${fixture.matchId}/messages`, {
      method: "POST",
      headers: auth(fixture.owner),
      body: JSON.stringify({ body: "Email me at owner@example.edu" }),
    });
    assert.equal(blockedMessage.response.status, 422);
    assert.equal(blockedMessage.body?.error?.code, "CONTACT_DETAILS_BLOCKED");

    const outsiderChat = await request(`/api/chats/${fixture.matchId}/messages`, { headers: auth(fixture.outsider) });
    assert.equal(outsiderChat.response.status, 403);

    const audit = await request("/api/admin/audit?limit=10", { headers: auth(fixture.admin) });
    assert.equal(audit.response.status, 200);
    assert.ok((audit.body?.data as Array<Record<string, unknown>>).some((event) => event.action === "claim.approved"));

    const notifications = await request("/api/notifications?page=1&limit=10", { headers: auth(fixture.finder) });
    assert.equal(notifications.response.status, 200);
    assert.equal((notifications.body?.data as Array<unknown>).length >= 1, true);
    assert.equal((notifications.body?.meta as Record<string, unknown>).unread, 3);
    assert.ok((notifications.body?.data as {actionPath?:string}[]).some(row=>row.actionPath?.startsWith("/cases/report/")));

    const handovers = await request("/api/handovers/my", { headers: auth(fixture.owner) });
    assert.equal(handovers.response.status, 200);
    const handoverId = String(((handovers.body?.data as Array<Record<string, unknown>>)[0])?._id);
    const handoverDetail = await request(`/api/handovers/${handoverId}`, { headers: auth(fixture.owner) });
    assert.equal(handoverDetail.response.status, 200);
    const scheduled = (handoverDetail.body?.data as { scheduledFor: string }).scheduledFor;
    const agendaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(scheduled));
    const staffAgenda = await request("/api/admin/handover-agenda?day=" + agendaDay, { headers: auth(fixture.security) });
    assert.equal(staffAgenda.response.status, 200);
    assert.ok((staffAgenda.body?.data as { _id: string }[]).some(item => item._id === handoverId));
    assert.equal((await request("/api/admin/handover-agenda?day=" + agendaDay, { headers: auth(fixture.owner) })).response.status, 403);
    const strangerAgenda = await request("/api/handovers/my?day=" + agendaDay, { headers: auth(fixture.outsider) });
    assert.deepEqual(strangerAgenda.body?.data, []);
    const outsiderHandover = await request(`/api/handovers/${handoverId}`, { headers: auth(fixture.outsider) });
    assert.equal(outsiderHandover.response.status, 404);

    const [ownerConfirmation, finderConfirmation] = await Promise.all([
      request(`/api/handovers/${handoverId}/confirm`, {
        method: "PATCH",
        headers: auth(fixture.owner),
        body: JSON.stringify({ party: "owner" }),
      }),
      request(`/api/handovers/${handoverId}/confirm`, {
        method: "PATCH",
        headers: auth(fixture.finder),
        body: JSON.stringify({ party: "finder" }),
      }),
    ]);
    assert.equal(ownerConfirmation.response.status, 200);
    assert.equal(finderConfirmation.response.status, 200);
    const replayedConfirmation = await request(`/api/handovers/${handoverId}/confirm`, {
      method: "PATCH",
      headers: auth(fixture.finder),
      body: JSON.stringify({ party: "finder" }),
    });
    assert.equal(replayedConfirmation.response.status, 200);
    assert.equal((replayedConfirmation.body?.data as Record<string, unknown>).replayed, true);

    assert.equal(await Claim.countDocuments({ _id: claimId, status: "approved" }), 1);
    assert.equal(await Handover.countDocuments({ _id: handoverId, completedAt: { $ne: null } }), 1);
    const stats = await request("/api/admin/overview?days=7", { headers: auth(fixture.admin) });
    assert.equal(stats.response.status, 200);
    const recoveryStats = stats.body?.data as { handoversCompleted: number; daily: { returned: number }[] };
    assert.equal(recoveryStats.handoversCompleted, 1);
    assert.equal(recoveryStats.daily.length, 7);
    assert.equal(recoveryStats.daily.reduce((sum, row) => sum + row.returned, 0), 1);
    assert.equal((await request("/api/admin/overview", { headers: auth(fixture.security) })).response.status, 403);
    assert.equal(await Report.countDocuments({ status: "returned" }), 2);
    const ownerActivity = await request("/api/auth/me/activity", { headers: auth(fixture.owner) });
    assert.equal(ownerActivity.response.status, 200);
    assert.deepEqual(ownerActivity.body?.data, { reports: 1, claims: 1, returns: 1 });
    const finderActivity = await request("/api/auth/me/activity", { headers: auth(fixture.finder) });
    assert.equal(finderActivity.response.status, 200);
    assert.deepEqual(finderActivity.body?.data, { reports: 1, claims: 0, returns: 1 });
    const completedCases = await request("/api/cases/mine", { headers: auth(fixture.owner) });
    const finishedCase = (completedCases.body?.data as Array<{ stage: string; foundReportedAt: string; matchedAt: string;
      claim: { submittedAt: string }; handover: { arrangedAt: string; completedAt: string } }>)[0];
    assert.match(completedCases.response.headers.get("cache-control") ?? "", /no-store/);
    assert.ok(Date.parse(finishedCase.foundReportedAt) <= Date.parse(finishedCase.matchedAt));
    assert.ok(Date.parse(finishedCase.claim.submittedAt) <= Date.parse(finishedCase.handover.arrangedAt));
    assert.ok(Date.parse(finishedCase.handover.arrangedAt) <= Date.parse(finishedCase.handover.completedAt));
    assert.equal("pickupCodeHash" in finishedCase.handover, false);
    assert.equal(finishedCase.stage, "returned");
    assert.ok(finishedCase.handover.completedAt);
    assert.ok(await Notification.exists({ user: fixture.owner.userId, kind: "handover", pushAvailableAt: { $exists: true } }));

    await context.test("closed cases refuse chat and schedule deletion under the configured policy", async () => {
      const path = "/api/chats/" + fixture.matchId;
      for (const suffix of ["/events", "/messages"]) assert.equal((await request(path + suffix, { headers: auth(fixture.owner) })).response.status, 409);
      assert.equal((await request(path + "/messages", { method: "POST", headers: auth(fixture.finder), body: JSON.stringify({ body: "Already returned." }) })).response.status, 409);
      const deadline = new Date(Date.parse(finishedCase.handover.completedAt) + 10 * 86400000);
      assert.equal(await ChatMessage.countDocuments({ match: fixture.matchId, expiresAt: deadline }), 2);
      assert.ok((await ChatMessage.collection.indexes()).some(index => index.key.expiresAt === 1 && index.expireAfterSeconds === 0));
    });
    const expiredFixture = await ChatMessage.create({ match: fixture.matchId, sender: fixture.owner.userId, body: "Expired fixture", clientMessageId: "expired-retention-fixture", expiresAt: new Date(Date.now() - 86400000) });
    const places = await request("/api/landmarks?q=KDL");
    assert.equal((places.body?.data as Array<{ name: string }>)[0].name, "Kenneth Dike Library");
    const owned = await request("/api/reports", {
      method: "POST", headers: auth(fixture.owner),
      body: JSON.stringify({
        title: "Unmatched calculator", type: "lost", category: "Electronics",
        publicDescription: "A dark blue calculator from an integration test.",
        happenedAt: new Date().toISOString(), location: { label: "KDL" },
      }),
    });
    assert.equal(owned.response.status, 201);
    const ownedId = String((owned.body?.data as { _id: string })._id);
    const managePath = "/api/reports/" + ownedId + "/manage";
    assert.equal((await request(managePath, { headers: auth(fixture.outsider) })).response.status, 404);
    const managed = await request(managePath, { headers: auth(fixture.owner) });
    assert.equal(managed.response.status, 200);
    assert.equal((managed.body?.data as { location: { label: string } }).location.label, "Kenneth Dike Library");
    const search = await request("/api/reports?q=KDL&category=Electronics");
    assert.equal((search.body?.data as Array<{ _id: string }>)[0]._id, ownedId);
    await context.test("combine date, status and landmark with text and keep unpinned results", async () => {
      const day = new Date().toISOString().slice(0, 10);
      const path = "/api/reports?q=calculator&landmark=KDL&status=open&from=" + day + "&until=" + day;
      assert.deepEqual(((await request(path)).body?.data as {_id:string}[]).map(r=>r._id), [ownedId]);
      assert.deepEqual((await request(path.replace("status=open","status=returned"))).body?.data, []);
      assert.equal((await request("/api/reports?from=2026-05-02&until=2026-05-01")).response.status, 422);
    });
    const editPath = "/api/reports/" + ownedId;
    const edit = await request(editPath, {
      method: "PATCH", headers: auth(fixture.owner),
      body: JSON.stringify({ title: "Updated calculator", revision: 0 }),
    });
    assert.equal(edit.response.status, 202);
    assert.equal((edit.body?.data as { title: string }).title, "Updated calculator");
    assert.equal((await request(editPath, {
      method: "PATCH", headers: auth(fixture.owner),
      body: JSON.stringify({ title: "Outdated edit", revision: 0 }),
    })).response.status, 409);

    const updatedPrefs = await request("/api/notifications/preferences", {
      method: "PATCH", headers: auth(fixture.owner), body: JSON.stringify({ chat: false, handover: true }),
    });
    assert.equal(updatedPrefs.response.status, 200);
    assert.equal((updatedPrefs.body?.data as { chat: boolean }).chat, false);
    const pushEndpoint = "https://fcm.googleapis.com/fcm/send/campusfind-local-test";
    await PushDevice.create({
      user: fixture.owner.userId, session: fixture.owner.sessionId,
      endpoint: pushEndpoint, authHash: "synthetic",
      enabledAt: new Date(Date.now() - 1000),
    });
    await Notification.updateMany({}, { $unset: { pushAvailableAt: 1 } });
    await Notification.create([
      { user: fixture.owner.userId, kind: "chat", title: "Private test message", message: "Quiet device category." },
      { user: fixture.owner.userId, kind: "handover", title: "Private test handover", message: "Device category enabled." },
    ]);
    const sent: string[] = [];
    const deliver = async ({ endpoint }: { endpoint: string }) => { sent.push(endpoint); };
    assert.equal(await deliverNextPush(deliver), true);
    assert.equal(await deliverNextPush(deliver), true);
    assert.equal(await deliverNextPush(deliver), false);
    assert.deepEqual(sent, [pushEndpoint]);
    await context.test("permanent device delivery failures appear in the campus administrator queue", async () => {
      const failed = await Notification.create({user:fixture.owner.userId,kind:"handover",title:"Test delivery",message:"Private notification fixture."});
      assert.equal(await deliverNextPush(async () => { throw Object.assign(new Error("Device refused"), {statusCode:400}); }),true);
      const queue = await request("/api/report-moderation?queue=delivery", {headers:auth(fixture.admin)});
      const row = (queue.body?.data as {_id:string;attempts:number;message?:string}[]).find(row=>row._id === failed.id);
      assert.equal(row?.attempts,1);
      assert.equal(row?.message,undefined);
    });
    assert.equal((await request("/api/notifications/push-subscriptions", { method: "DELETE", headers: auth(fixture.owner) })).response.status, 204);
    assert.equal(await PushDevice.countDocuments({ endpoint: pushEndpoint }), 0);
    assert.equal(await ChatMessage.countDocuments({ match: fixture.matchId, _id: { $ne: expiredFixture._id } }), 2);
    assert.equal(await AuditEvent.countDocuments({ targetId: handoverId, action: "handover.finder_confirmed" }), 1);

    await UserSession.updateOne({ _id: fixture.outsider.sessionId }, { revokedAt: new Date() });
    const revoked = await request("/api/notifications", { headers: auth(fixture.outsider) });
    assert.equal(revoked.response.status, 401);

    await User.updateOne({ _id: fixture.admin.userId }, { role: "student" });
    const demotedAdmin = await request("/api/admin/claims", { headers: auth(fixture.admin) });
    assert.equal(demotedAdmin.response.status, 403);

    const guestEdit = await request("/api/auth/me", {
      method: "PATCH",
      body: JSON.stringify({ fullName: "Guest Rename" }),
    });
    assert.equal(guestEdit.response.status, 401);
    const invalidProfileEdit = await request("/api/auth/me", {
      method: "PATCH",
      headers: auth(fixture.owner),
      body: JSON.stringify({ fullName: "Renamed Student", role: "admin" }),
    });
    assert.equal(invalidProfileEdit.response.status, 422);
    const editedProfile = await request("/api/auth/me", {
      method: "PATCH",
      headers: auth(fixture.owner),
      body: JSON.stringify({ fullName: "  Renamed Student  " }),
    });
    assert.equal(editedProfile.response.status, 200);
    assert.deepEqual(editedProfile.body?.data, { fullName: "Renamed Student" });
    const currentProfile = await request("/api/auth/me", { headers: auth(fixture.owner) });
    const profileUser = (currentProfile.body?.data as { user: Record<string, unknown> }).user;
    assert.equal(profileUser.fullName, "Renamed Student");
    assert.equal(profileUser.role, "student");
    assert.equal(profileUser.passwordHash, undefined);

    const privateProfile = await request(`/api/profiles/${fixture.owner.userId}`, { headers: auth(fixture.finder) });
    assert.equal(privateProfile.response.status, 404);
    const sharedBannerPath = `/api/profiles/${fixture.owner.userId}/banner`;
    const ownBannerPath = "/api/profiles/me/banner";
    assert.equal((await request(ownBannerPath, { headers: auth(fixture.owner) })).response.status, 404);
    const { default: sharp } = await import("sharp");
    const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#187354" } }).png().toBuffer();
    const form = new FormData();
    form.set("status", "Studying at KDL");
    form.set("course", "Computer Science");
    form.set("visibility", "campus");
    form.set("photo", new Blob([new Uint8Array(png)], { type: "image/png" }), "portrait.png");
    form.set("banner", new Blob([new Uint8Array(png)], { type: "image/png" }), "cover.png");
    const shared = await fetch(`${baseUrl}/api/profiles/me`, { method: "PATCH", headers: auth(fixture.owner), body: form });
    assert.equal(shared.status, 200);
    const sharedProfile = await request(`/api/profiles/${fixture.owner.userId}`, { headers: auth(fixture.finder) });
    const visible = sharedProfile.body?.data as Record<string, unknown>;
    assert.equal(visible.course, "Computer Science");
    assert.match(String(visible.photo), /^data:image\/jpeg;base64,/);
    assert.match(String(visible.bannerVersion), /^[a-f\d]{16}$/);
    assert.equal(visible.profileBanner, undefined);
    assert.equal(visible.email, undefined);
    assert.equal(visible.matricNumber, undefined);
    assert.equal((await request(`/api/profiles/${fixture.owner.userId}`)).response.status, 401);
    assert.equal((await request(sharedBannerPath)).response.status, 401);
    const cover = await fetch(baseUrl + sharedBannerPath, { headers: auth(fixture.finder) });
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get("content-type"), "image/webp");
    assert.equal(cover.headers.get("cache-control"), "private, no-store");
    const { width, height, exif } = await sharp(Buffer.from(await cover.arrayBuffer())).metadata();
    assert.deepEqual({ width, height, exif }, { width: 1200, height: 420, exif: undefined });
    const corrupt = new FormData();
    corrupt.set("course", "Uncommitted change");
    corrupt.set("banner", new Blob(["invalid image bytes"], { type: "image/png" }), "broken.png");
    const rejectedCover = await fetch(baseUrl + "/api/profiles/me", { method: "PATCH", headers: auth(fixture.owner), body: corrupt });
    assert.equal(rejectedCover.status, 415);
    const afterRejectedCover = await request("/api/profiles/me", { headers: auth(fixture.owner) });
    assert.equal((afterRejectedCover.body?.data as Record<string, unknown>).course, "Computer Science");
    assert.equal((afterRejectedCover.body?.data as Record<string, unknown>).bannerVersion, visible.bannerVersion);
    const restoredPrivacy = await request("/api/profiles/me", { method: "PATCH", headers: auth(fixture.owner), body: JSON.stringify({ visibility: "private", photoAction: "remove", avatar: "aso-oke", accent: "plum", theme: "dim" }) });
    assert.equal(restoredPrivacy.response.status, 200);
    assert.equal((restoredPrivacy.body?.data as Record<string, unknown>).photo, undefined);
    assert.equal((restoredPrivacy.body?.data as Record<string, unknown>).accent, "plum");
    assert.equal((restoredPrivacy.body?.data as Record<string, unknown>).theme, "dim");
    assert.equal((await request(sharedBannerPath, { headers: auth(fixture.finder) })).response.status, 404);
    const ownCover = await fetch(baseUrl + ownBannerPath, { headers: auth(fixture.owner) });
    assert.equal(ownCover.status, 200);
    await ownCover.arrayBuffer();
    const removedCover = await request("/api/profiles/me", { method: "PATCH", headers: auth(fixture.owner), body: JSON.stringify({ bannerAction: "remove" }) });
    assert.equal(removedCover.response.status, 200);
    assert.equal((removedCover.body?.data as Record<string, unknown>).bannerVersion, undefined);
    assert.equal((await request(ownBannerPath, { headers: auth(fixture.owner) })).response.status, 404);
    await User.updateOne({ _id: fixture.owner.userId }, { $set: { "profile.theme": "bright" } });
    const oldAppearance = await request("/api/profiles/me", { headers: auth(fixture.owner) });
    assert.equal((oldAppearance.body?.data as Record<string, unknown>).theme, "light");
    const matchWithoutGeneratedText = await request("/api/matches/" + fixture.matchId, { headers: auth(fixture.owner) });
    assert.equal(matchWithoutGeneratedText.response.status, 200);
    assert.equal((matchWithoutGeneratedText.body?.data as Record<string, unknown>).descriptionAssessment, undefined);
    assert.equal((await request(`/api/profiles/${fixture.owner.userId}`, { headers: auth(fixture.finder) })).response.status, 404);

    const ownDeletion = "/api/account-deletions/me";
    const deletionUser = await User.findById(fixture.outsider.userId).select("university").orFail();
    const deletionSession = await UserSession.create({ user: deletionUser._id, refreshTokenHash: "integration-deletion-session", expiresAt: new Date(Date.now() + 86_400_000) });
    const deletionAuth = { Authorization: "Bearer " + signAccessToken({ sub: deletionUser.id, universityId: deletionUser.university.toString(), sid: deletionSession.id }) };
    const coverToDelete = new FormData();
    coverToDelete.set("banner", new Blob([new Uint8Array(png)], { type: "image/png" }), "account-cover.png");
    assert.equal((await fetch(baseUrl + "/api/profiles/me", { method: "PATCH", headers: deletionAuth, body: coverToDelete })).status, 200);
    await CampusFollow.create([
      { university: deletionUser.university, follower: deletionUser.id, member: fixture.owner.userId },
      { university: deletionUser.university, follower: fixture.finder.userId, member: deletionUser.id },
    ]);
    const submitDeletion = { method: "POST", body: "{}", headers: deletionAuth };
    assert.equal((await request(ownDeletion, submitDeletion)).response.status, 201);
    assert.equal((await request(ownDeletion, submitDeletion)).response.status, 409);
    assert.equal((await request(ownDeletion, { method: "DELETE", headers: deletionAuth })).response.status, 204);
    assert.equal((await request(ownDeletion, submitDeletion)).response.status, 201);
    const queue = "/api/account-deletions";
    assert.equal((await request(queue, { headers: auth(fixture.security) })).response.status, 403);
    const doApprove = { method: "PATCH", body: JSON.stringify({ status: "approved" }) };
    assert.equal((await request(`${queue}/${fixture.outsider.userId}`, { ...doApprove, headers: auth(fixture.finder) })).response.status, 403);
    await User.updateOne({ _id: fixture.admin.userId }, { role: "admin" });
    assert.equal((await request(`${queue}/${fixture.admin.userId.toUpperCase()}`, { ...doApprove, headers: auth(fixture.admin) })).response.status, 403);
    const pendingQueue = await request(queue, { headers: auth(fixture.admin) });
    assert.ok((pendingQueue.body?.data as Array<{ id: string }>).some((entry) => entry.id === fixture.outsider.userId));
    assert.equal((await request(`${queue}/${fixture.outsider.userId}`, { ...doApprove, headers: auth(fixture.admin) })).response.status, 204);
    assert.equal((await request("/api/auth/me", { headers: deletionAuth })).response.status, 401);
    const deleted = await User.findById(fixture.outsider.userId).select("+deletionRequest +passwordHash +profile +profileBanner").lean();
    assert.equal(deleted?.fullName, "Deleted account");
    assert.equal(deleted?.deletionRequest?.decidedBy?.toString(), fixture.admin.userId);
    assert.equal(deleted?.profile, undefined);
    assert.equal(deleted?.profileBanner, undefined);
    assert.equal(deleted?.passwordHash, undefined);
    assert.equal(await CampusFollow.countDocuments({ $or: [{ member: deletionUser.id }, { follower: deletionUser.id }] }), 0);

    const password = "Integration-Original-Password";
    const retryBody = JSON.stringify({ submissionId: "a".repeat(32), type: "found", title: "Library keys",
      category: "Keys", publicDescription: "A ring with two silver keys.", privateDetails: "A mark inside the ring",
      location: { label: "Library" }, happenedAt: new Date().toISOString() });
    const publish = (session: Session) => request("/api/reports", { method: "POST", headers: auth(session), body: retryBody });
    const retries = await Promise.all([publish(fixture.owner), publish(fixture.owner)]);
    assert.deepEqual(retries.map((result) => result.response.status).sort(), [200, 201]);
    const firstReport = retries[0].body?.data as Record<string, unknown>;
    const secondReport = retries[1].body?.data as Record<string, unknown>;
    assert.equal(firstReport._id, secondReport._id);
    assert.equal(firstReport.privateDetails, undefined);
    assert.equal(await MatchingJob.countDocuments({ report: firstReport._id }), 1);
    await MatchingJob.updateOne({ report: firstReport._id }, { status: "completed" });
    assert.equal((await publish(fixture.owner)).response.status, 200);
    assert.equal((await MatchingJob.findOne({ report: firstReport._id }))?.status, "completed");
    const separateAccount = await publish(fixture.security);
    assert.equal(separateAccount.response.status, 201);
    assert.notEqual((separateAccount.body?.data as Record<string, unknown>)._id, firstReport._id);
    await context.test("moderation keeps reasons private and supports appeal with an audit trail", async () => {
      const path = "/api/report-moderation/" + firstReport._id;
      const action = (session: Session, decision: string) => request(path, { method: "POST", headers: auth(session), body: JSON.stringify({ action: decision, reason: "Review fixture " + decision }) });
      assert.equal((await action(fixture.security, "flag")).response.status, 204);
      assert.equal((await action(fixture.owner, "reject")).response.status, 403);
      assert.equal((await action(fixture.admin, "reject")).response.status, 204);
      assert.equal((await request("/api/reports/" + firstReport._id)).response.status, 404);
      const ownerRows = (await request("/api/reports/mine", { headers: auth(fixture.owner) })).body!.data as {_id:string; moderationHistory?:unknown; moderationDecision?:{reason:string}}[];
      const row = ownerRows.find(r=>r._id === firstReport._id);
      assert.equal(row?.moderationDecision?.reason, "Review fixture reject");
      assert.equal(row?.moderationHistory, undefined);
      assert.equal((await action(fixture.security, "appeal")).response.status, 403);
      assert.equal((await action(fixture.owner, "appeal")).response.status, 204);
      assert.equal((await action(fixture.admin, "restore")).response.status, 204);
      const publicRow = (await request("/api/reports/" + firstReport._id)).body?.data as Record<string,unknown>;
      assert.equal(publicRow.status, "open");
      assert.equal(publicRow.moderationHistory, undefined);
      const reviewed = (await request("/api/report-moderation?queue=reviewed", { headers: auth(fixture.admin) })).body?.data as {moderationHistory:{action:string}[]}[];
      assert.deepEqual(reviewed[0].moderationHistory.map(event=>event.action), ["flag","reject","appeal","restore"]);
    });
    await context.test("two eligible claimants can see only one approved handover for the item", async () => {
      const source = await Match.findById(fixture.matchId).lean();
      assert.ok(source);
      const sample = { title:"Leather case", category:"Wallet", publicDescription:"Brown case", happenedAt:new Date(), location:{ label:"Test hall" }, university:source.university };
      const found = await Report.create({ ...sample, type:"found", reporter:fixture.finder.userId });
      const claimants = [fixture.security, fixture.owner];
      const claims = await Promise.all(claimants.map(async (person,index) => {
        const lost = await Report.create({ ...sample, type:"lost", reporter:person.userId });
        const match = await Match.create({ university:source.university, lostReport:lost._id, foundReport:found._id, factors:source.factors, score:85, status:"reviewing" });
        return Claim.create({ match:match._id, claimant:person.userId, privateDetail:"Distinctive private mark " + index });
      }));
      const queue = (await request("/api/admin/claims?limit=1", { headers:auth(fixture.admin) })).body?.data as {competing:{privateDetail:string}[]}[];
      assert.equal(queue[0].competing.length, 1);
      assert.match(queue[0].competing[0].privateDetail, /private mark/);
      const decisions = await Promise.all(claims.map(c=>request("/api/admin/claims/" + c.id, { ...reviewInput, headers:auth(fixture.admin) })));
      assert.deepEqual(decisions.map(result=>result.response.status).sort(), [200,409]);
      assert.equal(await Handover.countDocuments({foundReport:found._id}), 1);
    });
    await context.test("another institution has its own directory, reports and member privileges", async t => {
      const mail = t.mock.method(console, "info", () => undefined);
      const previous = { SMTP_HOST:env.SMTP_HOST,NODE_ENV:env.NODE_ENV, CAMPUS_SHORT_NAME:env.CAMPUS_SHORT_NAME,CAMPUS_NAME:env.CAMPUS_NAME,CAMPUS_EMAIL_DOMAIN:env.CAMPUS_EMAIL_DOMAIN,CAMPUS_STAFF_EMAILS:env.CAMPUS_STAFF_EMAILS };
      await University.create({shortName:"SYN",name:"Synthetic Institute",emailDomain:"synthetic.example",active:true});
      try {
        Object.assign(env,{SMTP_HOST:"",NODE_ENV:"development",CAMPUS_SHORT_NAME:"SYN",CAMPUS_NAME:"Synthetic Institute",CAMPUS_EMAIL_DOMAIN:"synthetic.example",CAMPUS_STAFF_EMAILS:"staff@synthetic.example"});
        const { memberIdentity } = await import("../src/config/campus.js");
        const { bindCampusDatabase } = await import("../src/services/campus-workspace.js");
        assert.equal(memberIdentity("staff@synthetic.example").membership, "staff");
        assert.throws(()=>memberIdentity("student@ui.edu.ng"));
        await assert.rejects(bindCampusDatabase(), /another institution/);
        const email = "staff@synthetic.example";
        const registration = {fullName:"Synthetic Staff",matricNumber:"STAFF-TEST",password:"Synthetic-Pilot-Password"};
        const signup = await request("/api/auth/register",{method:"POST",body:JSON.stringify({email,...registration})});
        assert.equal(signup.response.status,201);
        const code = mail.mock.calls.map(call=>String(call.arguments[0])).find(value=>value.includes("local email_verification code"))?.match(/\d{6}$/)?.[0];
        assert.ok(code);
        const verified = await request("/api/auth/verify-email",{method:"POST", body:JSON.stringify({email,registration,code})});
        assert.equal(verified.response.status,200);
        const member = (verified.body?.data as {user:{membership:string;role:string}}).user;
        assert.equal(member.membership,"staff");
        assert.equal(member.role,"student");
        const headers = {Cookie:verified.response.headers.getSetCookie().map(cookie=>cookie.split(";")[0]).join("; "),Origin:env.CLIENT_ORIGIN.split(",")[0].trim(),"X-CampusFind-Client":"1"};
        assert.deepEqual((await request("/api/reports")).body?.data, []);
        assert.deepEqual((await request("/api/landmarks")).body?.data, []);
        assert.equal((await request("/api/reports/" + firstReport._id)).response.status,404);
        assert.equal((await request("/api/admin/claims",{headers})).response.status,403);
        assert.equal((await request("/api/chats/" + fixture.matchId + "/messages",{headers})).response.status,404);
        assert.equal((await request("/api/report-moderation?queue=reviewed",{headers:auth(fixture.admin)})).response.ok,false);
        const staffReport = await request("/api/reports",{method:"POST",headers,body:retryBody});
        assert.equal(staffReport.response.status,201);
        await User.updateOne({email},{role:"admin"});
        assert.deepEqual((await request("/api/report-moderation?queue=reviewed",{headers})).body?.data,[]);
        assert.deepEqual((await request("/api/admin/claims",{headers})).body?.data,[]);
        const key = "report-media/" + fixture.owner.userId + "/00000000-0000-4000-8000-000000000123.jpg";
        await Report.updateOne({_id:firstReport._id},{imageKeys:[key]});
        assert.equal((await request("/api/uploads/public?key="+encodeURIComponent(key))).response.status,404);
        await Report.updateOne({_id:firstReport._id},{imageKeys:[]});
        const {createMatchSuggestions} = await import("../src/services/matching.js");
        const alternateReportId = (staffReport.body?.data as {_id:string})._id;
        assert.deepEqual(await createMatchSuggestions(alternateReportId,0,100),[]);
      } finally { Object.assign(env,previous); }
    });
    await context.test("MongoDB erases an expired chat fixture while retaining unexpired messages", { timeout: 105000 }, async () => {
      const deadline = Date.now() + 95000;
      while (await ChatMessage.exists({ _id: expiredFixture._id }) && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      assert.equal(await ChatMessage.exists({ _id: expiredFixture._id }), null);
      assert.equal(await ChatMessage.countDocuments({ match: fixture.matchId }), 2);
    });
    const newPassword = "Integration-Updated-Password";
    const student = await User.findByIdAndUpdate(fixture.owner.userId, {
      passwordHash: await bcrypt.hash(password, 4),
    }).select("email");
    assert.ok(student);
    const mailSettings = { NODE_ENV: env.NODE_ENV, SMTP_HOST: env.SMTP_HOST };
    const localMail = context.mock.method(console, "info", () => undefined);
    try {
      Object.assign(env, { NODE_ENV: "development", SMTP_HOST: "" });
      const reset = await request("/api/auth/password-reset/request", {
        method: "POST",
        body: JSON.stringify({ email: student.email }),
      });
      assert.equal(reset.response.status, 200);
      const loggedCode = localMail.mock.calls
        .map((call) => String(call.arguments[0]))
        .find((message) => message.startsWith("[CampusFind local password_reset code]"));
      const code = loggedCode?.match(/\d{6}$/)?.[0];
      assert.ok(code, "a verified password account receives a reset code");
      const confirmed = await request("/api/auth/password-reset/confirm", {
        method: "POST",
        body: JSON.stringify({ email: student.email, code, password: newPassword }),
      });
      assert.equal(confirmed.response.status, 200);
      const previousSession = await request("/api/auth/me", { headers: auth(fixture.owner) });
      assert.equal(previousSession.response.status, 401);
      const updatedLogin = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: student.email, password: newPassword }),
      });
      assert.equal(updatedLogin.response.status, 200);

      const signedInHeaders = {
        Cookie: updatedLogin.response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; "),
        Origin: env.CLIENT_ORIGIN.split(",")[0].trim(),
        "X-CampusFind-Client": "1",
      };
      const replacementPassword = "Integration-Changed-Password";
      const incorrect = await request("/api/auth/password/change", {
        method: "POST",
        headers: signedInHeaders,
        body: JSON.stringify({ currentPassword: password, newPassword: replacementPassword }),
      });
      assert.equal(incorrect.response.status, 400);
      assert.equal(incorrect.body?.error?.code, "CURRENT_PASSWORD_INVALID");
      const changed = await request("/api/auth/password/change", {
        method: "POST",
        headers: signedInHeaders,
        body: JSON.stringify({ currentPassword: newPassword, newPassword: replacementPassword }),
      });
      assert.equal(changed.response.status, 204);
      assert.equal((await request("/api/auth/me", { headers: signedInHeaders })).response.status, 401);
      const oldPasswordLogin = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: student.email, password: newPassword }),
      });
      assert.equal(oldPasswordLogin.response.status, 401);
      const changedPasswordLogin = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: student.email, password: replacementPassword }),
      });
      assert.equal(changedPasswordLogin.response.status, 200);
      const providerOnly = await User.findById(fixture.finder.userId);
      assert.ok(providerOnly);
      await User.updateOne({ _id: providerOnly._id }, { $set: { passwordHash: null, identities: [{ provider: "google", subject: "integration-google-subject", email: providerOnly.email }] } });
      assert.equal((await request("/api/auth/password-reset/request", { method: "POST", body: JSON.stringify({ email: providerOnly.email }) })).response.status, 200);
      const googleRecoveryCode = localMail.mock.calls.map((call) => String(call.arguments[0])).reverse().find((message) => message.startsWith("[CampusFind local password_reset code] " + providerOnly.email + ":"))?.match(/\d{6}$/)?.[0];
      assert.ok(googleRecoveryCode);
      assert.equal((await request("/api/auth/password-reset/confirm", { method: "POST", body: JSON.stringify({ email: providerOnly.email, code: googleRecoveryCode, password: newPassword }) })).response.status, 200);
      assert.equal((await request("/api/auth/login", { method: "POST", body: JSON.stringify({ email: providerOnly.email, password: newPassword }) })).response.status, 200);
    } finally {
      Object.assign(env, mailSettings);
      localMail.mock.restore();
    }
  });

  test("sample reports seed once, appear under the right browse filters and stay out of matching", async () => {
    const { seedSampleReports } = await import("./support/sample-reports.js");
    const { createMatchSuggestions } = await import("../src/services/matching.js");
    const campus = await University.findOne({ shortName: "UI" }).select("_id").lean();
    assert.ok(campus);
    assert.deepEqual(await seedSampleReports(campus._id), { total: 8, inserted: 8 });
    assert.deepEqual(await seedSampleReports(campus._id), { total: 8, inserted: 0 });
    const list = async (suffix = "") => {
      const result = await request("/api/reports?limit=50" + suffix);
      assert.equal(result.response.status, 200);
      return (result.body?.data as { _id: string; type: string; isSample?: boolean }[]).filter(report => report.isSample);
    };
    const all = await list();
    assert.equal(all.length, 8);
    for (const type of ["lost", "found"]) {
      const rows = await list("&type=" + type);
      assert.equal(rows.length, 4);
      assert.ok(rows.every(report => report.type === type));
    }
    const sample = all[0];
    assert.deepEqual(await createMatchSuggestions(sample._id, 0, 100), []);
    const report = await wallet((await createFixture()).owner, "lost");
    assert.ok(report);
    const matches = await createMatchSuggestions(report.id, 0, 101);
    const sampleIds = new Set(all.map(row => row._id));
    assert.ok(matches.every(match => !sampleIds.has(String(match.foundReport))));
    const originalMode = env.NODE_ENV;
    try {
      env.NODE_ENV = "production";
      assert.deepEqual(await list(), []);
      assert.equal((await request("/api/reports/" + sample._id)).response.status, 404);
    } finally {
      env.NODE_ENV = originalMode;
    }
  });

  test("lost and found notices reach the campus and consented photos lead to a private claim and confirmed return", async t => {
    const fixture = await createFixture();
    const { startMatchingWorker } = await import("../src/services/matching-queue.js");
    const { startCampusNotices } = await import("../src/services/campus-notices.js");
    const { setTimeout: delay } = await import("node:timers/promises");
    const previous = { OPENAI_API_KEY: env.OPENAI_API_KEY, LOCAL_AI_URL: env.LOCAL_AI_URL, IMAGE_EMBEDDING_API_URL: env.IMAGE_EMBEDDING_API_URL };
    Object.assign(env, { OPENAI_API_KEY: "", LOCAL_AI_URL: "", IMAGE_EMBEDDING_API_URL: "" });
    const stopMatching = startMatchingWorker(), stopNotices = startCampusNotices();
    async function waitFor(check: () => Promise<boolean>) {
      const deadline = Date.now() + 30000;
      do { if (await check()) return; await delay(100); } while (Date.now() < deadline);
      assert.fail("Worker did not reach the expected state before timeout");
    }
    const keys = { title: "Brass keys on a green cord", category: "Keys", attributes: { colour: "green" },
      publicDescription: "Two brass keys tied together with a green cord.", location: { label: "Kenneth Dike Library" } };
    const send = (path: string, method: string, who: Session, body: object) => request(path, { method, headers: auth(who), body: JSON.stringify(body) });
    try {
      const { default: sharp } = await import("sharp");
      const pixels = Buffer.from(Array.from({ length: 40 * 28 * 3 }, (_, i) => (Math.floor(i / 3) % 40 < 19 ? 57 : 229) + (i % 3) * 6));
      const picture = await sharp(pixels, { raw: { width: 40, height: 28, channels: 3 } }).png().toBuffer();
      async function uploadPhoto(who: Session) {
        const form = new FormData();
        form.set("purpose", "report-media");
        form.set("file", new Blob([new Uint8Array(picture)], { type: "image/png" }), "test-keys.png");
        const receipt = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(who), body: form });
        assert.equal(receipt.status, 201);
        return (await receipt.json()).data.key as string;
      }
      const input = { ...keys, type: "found", privateDetails: "The third knot has a silver bead.", happenedAt: new Date().toISOString(), submissionId: "cc".repeat(16),
        consentImageAnalysis: true, imageKeys: [await uploadPhoto(fixture.finder)], photoKinds: ["actual"] };
      const published = await send("/api/reports", "POST", fixture.finder, input);
      assert.equal(published.response.status, 201);
      const id = (published.body!.data as { _id: string })._id;
      assert.equal((await send("/api/reports", "POST", fixture.finder, input)).response.status, 200);
      const actionPath = "/reports/" + id;
      await waitFor(async () => Boolean(await Notification.exists({ user: fixture.outsider.userId, kind: "found", actionPath })));
      for (const person of [fixture.owner, fixture.finder, fixture.outsider, fixture.security, fixture.admin]) {
        const inbox = await request("/api/notifications?kind=found", { headers: auth(person) });
        assert.equal((inbox.body!.data as { actionPath: string }[]).filter(n => n.actionPath === actionPath).length, 1);
      }
      const publicReport = await request("/api" + actionPath);
      assert.equal(publicReport.response.status, 200);
      assert.ok(!JSON.stringify(publicReport.body).includes("silver bead"));
      // The finder published first. The owner supplies the preceding day's loss date.
      const lost = await send("/api/reports", "POST", fixture.owner, { ...keys, type: "lost", happenedAt: new Date(Date.now() - 86400000).toISOString(),
        consentImageAnalysis: true, imageKeys: [await uploadPhoto(fixture.owner)], photoKinds: ["actual"] });
      assert.equal(lost.response.status, 201);
      const lostId = (lost.body!.data as { _id: string })._id;
      await waitFor(async () => Boolean(await Notification.exists({ user: fixture.outsider.userId, kind: "lost", actionPath: "/reports/" + lostId })));
      for (const person of [fixture.owner, fixture.finder, fixture.outsider, fixture.security, fixture.admin]) {
        assert.equal(await Notification.countDocuments({ user: person.userId, kind: "lost", actionPath: "/reports/" + lostId }), 1);
      }
      await waitFor(async () => Boolean(await Match.exists({ lostReport: lostId, foundReport: id, notifiedAt: { $ne: null } })));
      const pair = await Match.findOne({ lostReport: lostId, foundReport: id }).orFail();
      assert.equal(pair.imageCompared, true);
      assert.equal(pair.factors.image, 100);
      const path = "/matches/" + pair.id;
      assert.equal(await Notification.countDocuments({ kind: "match", actionPath: path }), 2);
      for (const who of [fixture.owner, fixture.finder]) assert.ok(await Notification.exists({ user: who.userId, actionPath: path }));
      assert.equal((await request("/api" + path, { headers: auth(fixture.outsider) })).response.status, 403);
      const detail = await request("/api" + path, { headers: auth(fixture.owner) });
      assert.ok(JSON.stringify(detail.body).includes("Both reports mention Kenneth Dike Library"));
      const claim = await send("/api/claims", "POST", fixture.owner, { matchId: pair.id, privateDetail: input.privateDetails });
      assert.equal(claim.response.status, 201);
      const claimId = (claim.body!.data as { id: string }).id;
      const review = await send("/api/admin/claims/" + claimId, "PATCH", fixture.security, { status: "approved", reviewNote: "Private knot detail agrees.",
        handoverPoint: "Campus security office", scheduledFor: new Date(Date.now() + 3600000).toISOString() });
      assert.equal(review.response.status, 200);
      const handover = await Handover.findOne({ claim: claimId }).orFail();
      const next = await request("/api/cases/attention?detail=true", { headers: auth(fixture.owner) });
      assert.deepEqual(next.body?.data, { needsAttention: true, next: { title: keys.title, kind: "handover", id: handover.id } });
      for (const party of ["owner", "finder"] as const) {
        const confirmation = await send("/api/handovers/" + handover.id + "/confirm", "PATCH", fixture[party], { party });
        assert.equal(confirmation.response.status, 200);
      }
      const returned = await request("/api" + actionPath);
      assert.equal((returned.body!.data as { status: string }).status, "returned");
      t.diagnostic("Verified campus inbox delivery, private pair alerts, staff approval and Returned via the original public report.");
    } finally { await Promise.all([stopMatching(), stopNotices()]); Object.assign(env, previous); }
  });

  test("the local inference adapter excludes reference photos and shadow scores cannot trigger alerts", async () => {
    const fixture = await createFixture();
    const { createServer } = await import("node:http");
    const { once } = await import("node:events");
    const { setTimeout: delay } = await import("node:timers/promises");
    const { startMatchingWorker, enqueueMatchingJob } = await import("../src/services/matching-queue.js");
    const { putPrivateObject } = await import("../src/services/object-storage.js");
    const { localVersion } = await import("../src/services/local-ai.js");
    const images: Buffer[] = [], texts: string[] = [];
    const adapter = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      if (req.url === "/image") images.push(body); else texts.push(body.toString());
      const vector = Array<number>(req.url === "/image" ? 512 : 384).fill(0); vector[0] = 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: localVersion, embedding: vector }));
    });
    adapter.listen(0, "127.0.0.1");
    await once(adapter, "listening");
    const addr = adapter.address();
    assert.ok(addr && typeof addr === "object");
    const previous = { LOCAL_AI_URL: env.LOCAL_AI_URL, LOCAL_AI_MODE: env.LOCAL_AI_MODE,
      OPENAI_API_KEY: env.OPENAI_API_KEY, IMAGE_EMBEDDING_API_URL: env.IMAGE_EMBEDDING_API_URL, MATCH_ALERT_THRESHOLD: env.MATCH_ALERT_THRESHOLD, MATCH_SCORING_VERSION: env.MATCH_SCORING_VERSION };
    Object.assign(env, { LOCAL_AI_URL: "http://127.0.0.1:" + addr.port, LOCAL_AI_MODE: "shadow", MATCH_ALERT_THRESHOLD: 95, MATCH_SCORING_VERSION: "baseline-v1", OPENAI_API_KEY: "", IMAGE_EMBEDDING_API_URL: "" });
    const stop = startMatchingWorker();
    async function processed(id: string) {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        if (await MatchingJob.exists({ report: id, status: "completed" })) return;
        await delay(100);
      }
      assert.fail("Model job timed out.");
    }
    try {
      const who = await User.findById(fixture.owner.userId).orFail();
      const { default: sharp } = await import("sharp");
      const bytes = await sharp({ create: { width: 20, height: 10, channels: 3, background: "green" } }).jpeg().toBuffer();
      const actual = "report-media/example-actual.jpg", reference = "report-media/example-reference.jpg";
      await putPrivateObject({ key: actual, body: bytes, contentType: "image/jpeg" });
      const common = { university: who.university, title: "Keys on a green cord", category: "Keys", publicDescription: "Pair of flat keys with an olive cord",
        privateDetails: "Test-only private knot", location: { label: "Kenneth Dike Library" }, happenedAt: new Date(), imageKeys: [reference, actual],
        photoKinds: ["reference","actual"], matchingConsentAt: new Date() };
      const found = await Report.create({ ...common, type: "found", reporter: fixture.finder.userId });
      const lost = await Report.create({ ...common, type: "lost", reporter: fixture.owner.userId });
      for (const id of [found.id, lost.id]) { await enqueueMatchingJob(id); await processed(id); }
      assert.equal(images.length, 2);
      assert.ok(images.every(img => img.equals(bytes)));
      assert.ok(texts.every(text => !text.includes(common.privateDetails)));
      const shadow = await MatchingJob.findOne({ report: lost._id }).select("+shadow").lean();
      assert.ok(shadow?.shadow?.top3.some((r: {score:number}) => r.score === 100));
      const pair = await Match.findOne({ lostReport: lost._id, foundReport: found._id }).orFail();
      assert.equal(pair.notifiedAt, null);
      env.LOCAL_AI_MODE = "live";
      await enqueueMatchingJob(lost.id); await processed(lost.id);
      assert.equal(await Notification.countDocuments({ kind: "match", actionPath: "/matches/" + pair.id }), 2);
      const oldCount = images.length;
      await Report.updateOne({ _id: lost._id }, { $set: { matchingConsentAt: null }, $unset: { localFeatures: 1 } });
      await enqueueMatchingJob(lost.id); await processed(lost.id);
      assert.equal(images.length, oldCount);
      assert.equal((await Match.findById(pair.id).orFail()).imageCompared, false);
      const publicRow = await request("/api/reports/" + lost.id);
      assert.ok(!JSON.stringify(publicRow.body).includes("localFeatures"));
    } finally {
      await stop(); Object.assign(env, previous);
      await new Promise<void>(resolve => adapter.close(() => resolve()));
    }
  });

  test("campus statuses protect photos and reactor identities, expire, and enter community moderation", async () => {
    const { randomUUID } = await import("node:crypto");
    const { default: sharp } = await import("sharp");
    const fixture = await createFixture();
    const api = "/api/statuses";
    const previous = { API_PUBLIC_URL: env.API_PUBLIC_URL };
    Object.assign(env, { API_PUBLIC_URL: baseUrl });
    const send = (path: string, method: string, who: Session, input?: object) => request(path, {
      method, headers: auth(who), ...(input && { body: JSON.stringify(input) }),
    });
    try {
      const outsideCampus = new mongoose.Types.ObjectId();
      const outsideId = new mongoose.Types.ObjectId();
      await CampusStatus.create({ _id: outsideId, university: outsideCampus, author: fixture.owner.userId,
        body: "Other institution update", tone: "sage", expiresAt: new Date(Date.now() + 60_000) });
      assert.equal((await request(api)).response.status, 401);
      assert.equal((await send(api + "/" + outsideId, "GET", fixture.owner)).response.status, 404);

      assert.equal((await send(api, "POST", fixture.owner, { submissionId: randomUUID(), body: "Contact me at student@ui.edu.ng" })).response.status, 422);
      assert.equal((await send(api, "POST", fixture.owner, { submissionId: randomUUID() })).response.status, 422);
      await User.updateOne({ _id: fixture.owner.userId }, { $set: { "profile.visibility": "campus" } });
      const studyUpdate = { submissionId: randomUUID(), body: "Who wants to review calculus together at the library?", tone: "sky" };
      const published = await send(api, "POST", fixture.owner, studyUpdate);
      assert.equal(published.response.status, 201);
      const studyId = (published.body!.data as { id: string }).id;
      const retry = await send(api, "POST", fixture.owner, studyUpdate);
      assert.equal(retry.response.status, 200);
      assert.equal((retry.body!.data as { id: string }).id, studyId);
      const studyPath = api + "/" + studyId;
      const status = await CampusStatus.findById(studyId).orFail();
      assert.ok(Math.abs(status.expiresAt.getTime() - status.createdAt.getTime() - 86400000) < 1000);
      const timeline = await send(api, "GET", fixture.finder);
      const rows = timeline.body!.data as { id: string; author: { profileAvailable: boolean } }[];
      assert.deepEqual(rows.map(row => row.id), [studyId]);
      assert.equal(rows[0]!.author.profileAvailable, true);
      assert.ok(!JSON.stringify(rows).includes("matricNumber") && !JSON.stringify(rows).includes("email"));

      for (const reaction of ["heart", "wave", "wave"]) {
        assert.equal((await send(studyPath + "/reaction", "PUT", fixture.finder, { reaction })).response.status, 204);
      }
      const peer = await send(studyPath, "GET", fixture.outsider);
      const peerDetail = peer.body!.data as { reactions: Record<string, number>; recentReactions?: unknown };
      assert.deepEqual(peerDetail.reactions, { wave: 1 });
      assert.equal(peerDetail.recentReactions, undefined);
      const author = await send(studyPath, "GET", fixture.owner);
      assert.deepEqual((author.body!.data as { recentReactions: { member: { id: string }; reaction: string }[] }).recentReactions.map(row => [row.member.id, row.reaction]), [[fixture.finder.userId, "wave"]]);
      assert.equal((await send(studyPath + "/reaction", "PUT", fixture.finder, { reaction: null })).response.status, 204);
      assert.equal(await CampusStatusReaction.countDocuments({ status: studyId }), 0);
      assert.equal((await send(studyPath, "DELETE", fixture.finder)).response.status, 404);
      await CampusStatus.updateOne({ _id: studyId }, { expiresAt: new Date(Date.now() - 1000) });
      assert.equal((await send(studyPath, "GET", fixture.owner)).response.status, 404);
      assert.deepEqual((await send(api, "GET", fixture.owner)).body!.data, []);

      const png = await sharp({ create: { width: 20, height: 12, channels: 3, background: "teal" } }).png().toBuffer();
      const media = new FormData();
      media.append("purpose", "status-media");
      media.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "campus.png");
      const upload = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: media });
      assert.equal(upload.status, 201);
      const { data: { key } } = await upload.json() as { data: { key: string } };
      assert.equal((await send(api, "POST", fixture.finder, { submissionId: randomUUID(), imageKey: key })).response.status, 403);
      const photo = await send(api, "POST", fixture.owner, { submissionId: randomUUID(), imageKey: key });
      assert.equal(photo.response.status, 201);
      const photoPath = api + "/" + (photo.body!.data as { id: string }).id;
      assert.equal((await request(photoPath + "/photo")).response.status, 401);
      const photoLink = await fetch(baseUrl + photoPath + "/photo", { headers: auth(fixture.finder), redirect: "manual" });
      assert.equal(photoLink.status, 302);
      const signedUrl = photoLink.headers.get("location")!;
      const image = await fetch(signedUrl);
      assert.equal(image.status, 200);
      assert.equal(image.headers.get("content-type"), "image/jpeg");
      await image.arrayBuffer();
      assert.equal((await send("/api/uploads/release", "POST", fixture.owner, { purpose: "status-media", key })).response.status, 409);

      const report = await send(photoPath + "/flags", "POST", fixture.finder, { reason: "personal_information" });
      assert.equal(report.response.status, 201);
      const flagId = (report.body!.data as { id: string }).id;
      const queue = await send("/api/admin/forum-flags", "GET", fixture.admin);
      assert.ok((queue.body!.data as { _id: string; targetType: string; target: { hasPhoto?: boolean } }[])
        .some(row => row._id === flagId && row.targetType === "status" && row.target.hasPhoto === true));
      assert.equal((await send("/api/admin/forum-flags/" + flagId, "PATCH", fixture.admin, {
        action: "hide", reviewNote: "The photo displays private information.",
      })).response.status, 200);
      assert.equal((await send(photoPath, "GET", fixture.admin)).response.status, 404);
      const hidden = await fetch(baseUrl + photoPath + "/photo", { headers: auth(fixture.finder), redirect: "manual" });
      assert.equal(hidden.status, 404);
      assert.ok(Number(new URL(signedUrl).searchParams.get("X-Amz-Expires")) <= 60);
      storage.setClockOffset(61);
      try { assert.equal((await fetch(signedUrl)).status, 403); }
      finally { storage.setClockOffset(0); }
      assert.equal((await send(photoPath, "DELETE", fixture.owner)).response.status, 204);
    } finally {
      Object.assign(env, previous);
    }
  });

  test("an owner can start a private claim without an automatic match", async () => {
    const fixture = await createFixture();
    const old = await Match.findById(fixture.matchId).orFail();
    const university = await User.findById(fixture.owner.userId).distinct("university");
    const found = await Report.create({ university: university[0], type: "found", reporter: fixture.finder.userId, category: "Wallet",
      title: "Wallet by the lecture theatre", publicDescription: "A wallet by the lecture theatre.", privateDetails: "A small repair inside the lining.", location: { label: "Lecture theatre" }, happenedAt: new Date() });
    const input = { lostId: old.lostReport.toString(), foundId: found.id };
    const as = (who: Session) => request("/api/matches/compare", { method: "POST", headers: auth(who), body: JSON.stringify(input) });
    assert.equal((await as(fixture.outsider)).response.status, 404);
    const choice = await as(fixture.owner);
    assert.equal(choice.response.status, 200);
    const id = (choice.body!.data as { id: string }).id;
    assert.deepEqual((await as(fixture.owner)).body?.data, choice.body?.data);
    assert.equal((await Match.findById(id).orFail()).scoringVersion, "member-selected");
    const claim = await request("/api/claims", { method: "POST", headers: auth(fixture.owner), body: JSON.stringify({ matchId: id, privateDetail: "A small repair inside the lining." }) });
    assert.equal(claim.response.status, 201);
    assert.equal((claim.body?.data as { status: string }).status, "pending");
  });

  test("case chat keeps identities private, respects mute and typing, and records mutual read receipts", async () => {
    const { owner, finder, security, outsider, matchId } = await createFixture();
    const call = (path: string, who: Session, method = "GET", data?: object) =>
      request(path, { method, headers: auth(who), body: data ? JSON.stringify(data) : undefined });
    const claim = await call("/api/claims", owner, "POST", { matchId, privateDetail: "A small scratch beside the card slot." });
    assert.equal(claim.response.status, 201);
    const claimId = (claim.body?.data as { id: string }).id;
    const review = await call("/api/admin/claims/" + claimId, security, "PATCH", {
      status: "approved", reviewNote: "Ownership detail matches the item", handoverPoint: "Library desk",
      scheduledFor: new Date(Date.now() + 3_600_000).toISOString(),
    });
    assert.equal(review.response.status, 200);

    const path = "/api/chats/" + matchId;
    const messages = path + "/messages";
    type ChatEntry = { _id: string; mine: boolean; sender: { label: string; profileId?: string } };
    type State = { typingCount: number; seen: { _id: string } | null; readThrough: { _id: string } | null };
    async function transcript(who: Session) {
      const result = await call(messages, who);
      assert.equal(result.response.status, 200);
      return result.body as unknown as { data: ChatEntry[]; meta: State };
    }

    assert.equal((await call(path + "/typing", outsider, "PUT", { active: true })).response.status, 403);
    assert.equal((await call(path + "/preferences", finder, "PATCH", { muted: true })).response.status, 200);
    assert.equal((await call(path + "/typing", owner, "PUT", { active: true })).response.status, 204);
    assert.equal((await transcript(finder)).meta.typingCount, 1);
    const message = await call(messages, owner, "POST", { body: "I can meet at the library.", clientMessageId: "chat-test-library" });
    assert.equal(message.response.status, 201);
    const id = (message.body?.data as ChatEntry)._id;
    const anonymous = await transcript(finder);
    assert.deepEqual(anonymous.data[0]?.sender, { label: "Owner" });
    assert.equal(anonymous.meta.typingCount, 0);
    assert.equal(await Notification.countDocuments({ user: finder.userId, kind: "chat" }), 0);
    await User.updateOne({ _id: owner.userId }, { $set: { "profile.visibility": "campus" } });
    await call(path + "/preferences", owner, "PATCH", { shareProfile: true, readReceipts: true, typing: false });
    assert.equal((await transcript(finder)).data[0]?.sender.profileId, owner.userId);
    await call(path + "/typing", owner, "PUT", { active: true });
    assert.equal((await transcript(finder)).meta.typingCount, 0);
    assert.equal((await call(path + "/read", finder, "PUT", { messageId: id })).response.status, 204);
    assert.equal((await transcript(owner)).meta.seen, null);
    await call(path + "/preferences", finder, "PATCH", { readReceipts: true });
    assert.equal((await transcript(owner)).meta.seen?._id, id);
    assert.equal((await call(path + "/read", finder, "PUT", { messageId: "1234567890abcdef12345678" })).response.status, 404);
    await User.updateOne({ _id: owner.userId }, { $set: { "profile.visibility": "private" } });
    assert.deepEqual((await transcript(finder)).data[0]?.sender, { label: "Owner" });
    const {ContactBlock}=await import("../src/models/enquiry.js");
    const university=(await User.findById(owner.userId).orFail()).university;
    await ContactBlock.create({university,actor:owner.userId,target:finder.userId});
    assert.equal((await call(messages,finder)).response.status,403);
    assert.equal((await call(messages,owner,"POST",{body:"Blocked"})).response.status,403);
    assert.equal((await call(path+"/typing",finder,"PUT",{active:true})).response.status,403);
  });

  test("campus rooms count unread messages, protect profiles and send reports to moderation", async () => {
    const { owner, finder, admin } = await createFixture();
    const path = "/api/chat-rooms";
    const call = (route: string, who: Session, method = "GET", data?: object) =>
      request(route, { method, headers: auth(who), body: data ? JSON.stringify(data) : undefined });
    const rooms = async () => (await call(path, finder)).body?.data as { id: string; unread: number; muted: boolean }[];
    const messages = path + "/study/messages";
    assert.equal((await request(path)).response.status, 401);
    assert.equal((await call(messages, finder)).response.status, 200);
    const unreadBefore = (await rooms()).find(room => room.id === "study")!.unread;
    const sent = { body: "Has anyone started the circuits revision?", clientMessageId: "campus-room-revision" };
    const post = await call(messages, owner, "POST", sent);
    assert.equal(post.response.status, 201);
    const { _id: id } = post.body?.data as { _id: string };
    assert.equal(((await call(messages, owner, "POST", sent)).body?.data as { _id: string })._id, id);
    assert.notEqual(((await call(path + "/campus-life/messages", owner, "POST", sent)).body?.data as { _id: string })._id, id);
    assert.equal((await rooms()).find(room => room.id === "study")!.unread, unreadBefore + 1);
    const feed = (await call(messages, finder)).body?.data as { _id: string; sender: { label: string; profileId?: string } }[];
    assert.match(feed.find(message => message._id === id)!.sender.label, /^Member /);
    assert.equal(feed.find(message => message._id === id)?.sender.profileId, undefined);
    assert.equal((await call(path + "/study/read", finder, "PUT", { messageId: id })).response.status, 204);
    assert.equal((await rooms()).find(room => room.id === "study")!.unread, 0);
    await call(path + "/study/preferences", finder, "PATCH", { muted: true });
    assert.equal((await rooms()).find(room => room.id === "study")!.muted, true);

    const channel=path+"/announcements/messages";
    assert.equal((await call(path+"/announcements/typing",owner,"PUT",{active:true})).response.status,403);
    assert.equal((await call(path+"/announcements/typing",admin,"PUT",{active:true})).response.status,204);
    assert.equal((await call(channel,owner,"POST",sent)).response.status,403);
    assert.equal((await call(channel,admin,"POST",sent)).response.status,201);
    const messagePath=messages+"/"+id;
    assert.equal((await call(messagePath,finder,"PATCH",{action:"edit",body:"Not mine"})).response.status,403);
    assert.equal((await call(messagePath,owner,"PATCH",{action:"edit",body:"Revising at KDL"})).response.status,204);
    assert.equal((await call(messagePath,finder,"PATCH",{action:"save",value:true})).response.status,204);
    const updated=(await call(messages,finder)).body?.data as { _id:string;body:string;saved:boolean;editedAt:string }[];
    assert.ok(updated.some(m=>m._id===id && m.body==="Revising at KDL" && m.editedAt && m.saved));
    const reply=await call(messages,finder,"POST",{body:"I will join",replyTo:id});
    const replyPath=messages+"/"+(reply.body?.data as {_id:string})._id;
    assert.equal((await call(replyPath,owner,"PATCH",{action:"hide"})).response.status,204);
    assert.equal((await call(path+"/study/read",owner,"PUT",{messageId:replyPath.split("/").at(-1)})).response.status,404);
    assert.equal((await call(replyPath+"/report",owner,"POST",{reason:"spam"})).response.status,404);
    assert.ok(!JSON.stringify((await call(messages,owner)).body).includes("I will join"));
    assert.equal((await call(replyPath,finder,"PATCH",{action:"delete"})).response.status,204);
    assert.ok(!JSON.stringify((await call(path,finder)).body).includes("I will join"));

    const report = messages + "/" + id + "/report";
    assert.equal((await call(report, owner, "POST", { reason: "spam" })).response.status, 404);
    assert.equal((await call(report, finder, "POST", { reason: "spam" })).response.status, 204);
    const flags = (await call("/api/admin/forum-flags", admin)).body?.data as { _id: string; targetId: string; targetType: string }[];
    const flag = flags.find(item => item.targetId === id);
    assert.equal(flag?.targetType, "room_message");
    assert.equal((await call("/api/admin/forum-flags/" + flag!._id, admin, "PATCH", { action: "hide", reviewNote: "Moderation test" })).response.status, 200);
    assert.ok(!((await call(messages, finder)).body?.data as { _id: string }[]).some(item => item._id === id));
    assert.equal((await call(messages, owner, "POST", sent)).response.status, 409);
  });

  test("study groups enforce capacity, share a status link and notify members when plans change", async () => {
    const fixture = await createFixture();
    const { randomUUID } = await import("node:crypto");
    const path = "/api/study-groups";
    const send = (path: string, method: string, who: Session, data: object) => request(path, { method, headers: auth(who), body: JSON.stringify(data) });
    const meeting = { title: "Robotics revision", course: "Computer Science", location: "Engineering study commons", scheduledFor: new Date(Date.now() + 86_400_000).toISOString(), capacity: 2 };
    const submission = { ...meeting, submissionId: randomUUID() };
    const created = await send(path, "POST", fixture.owner, submission);
    assert.equal(created.response.status, 200);
    const initial = created.body!.data as { id: string; participants: number; revision: number };
    assert.equal(initial.participants, 1);
    assert.equal(((await send(path, "POST", fixture.owner, submission)).body!.data as { id: string }).id, initial.id);
    const urls = path + "/" + initial.id;
    const races = await Promise.all([fixture.finder, fixture.outsider].map(who => send(urls + "/membership", "PUT", who, { joined: true })));
    assert.deepEqual(races.map(row => row.response.status).sort(), [200, 409]);
    const member = races[0]!.response.ok ? fixture.finder : fixture.outsider;
    const other = member === fixture.finder ? fixture.outsider : fixture.finder;
    const activity = await request(path + "?mine=true", { headers: auth(member) });
    assert.ok((activity.body!.data as { id: string }[]).some(row => row.id === initial.id));
    assert.equal((await send("/api/statuses", "POST", other, { body: meeting.title, studyGroupId: initial.id, submissionId: randomUUID() })).response.status, 404);
    const shared = await send("/api/statuses", "POST", member, { body: meeting.title, studyGroupId: initial.id, submissionId: randomUUID() });
    assert.equal(shared.response.status, 201);
    const opened = await request("/api/statuses/" + (shared.body!.data as { id: string }).id, { headers: auth(other) });
    assert.equal((opened.body!.data as { studyGroupId: string }).studyGroupId, initial.id);
    const changes = { ...meeting, location: "Main study commons", action: "edit", revision: initial.revision };
    assert.equal((await send(urls, "PATCH", member, changes)).response.status, 404);
    const edited = await send(urls, "PATCH", fixture.owner, changes);
    assert.equal(edited.response.status, 200);
    const nextRevision = (edited.body!.data as { revision: number }).revision;
    assert.equal((await send(urls, "PATCH", fixture.owner, changes)).response.status, 200);
    assert.equal(await Notification.countDocuments({ user: member.userId, actionPath: "/study-groups/" + initial.id }), 1);
    assert.equal((await send(urls, "PATCH", fixture.owner, { action: "cancel", revision: nextRevision })).response.status, 200);
    assert.equal(await Notification.countDocuments({ user: member.userId, actionPath: "/study-groups/" + initial.id }), 2);
    assert.equal((await send(urls + "/membership", "PUT", other, { joined: true })).response.status, 409);
  });

  test("study sessions and reading targets are private, counted once and removable", async () => {
    const fixture = await createFixture();
    const { randomUUID } = await import("node:crypto");
    const path = "/api/study-tracker";
    const owner = { headers: auth(fixture.owner) };
    assert.equal((await request(path)).response.status, 401);
    assert.equal((await request(path + "/goal", { ...owner, method: "PATCH", body: JSON.stringify({ goal: 45 }) })).response.status, 204);
    const input = { submissionId: randomUUID(), activity: "reading", minutes: 25, note: "Private reading notes" };
    const save = (body: object) => request(path + "/sessions", { ...owner, method: "POST", body: JSON.stringify(body) });
    assert.equal((await save(input)).response.status, 204);
    assert.equal((await save(input)).response.status, 204);
    assert.equal((await save({ ...input, submissionId: randomUUID(), activity: "revision", minutes: 15 })).response.status, 204);
    const summary = await request(path, owner);
    const log = summary.body!.data as { goal: number; week: { minutes: { reading: number; revision: number } }[]; recent: { id: string }[] };
    assert.equal(log.goal, 45);
    assert.deepEqual(log.week.at(-1)?.minutes, { reading: 25, revision: 15, assignment: 0 });
    assert.equal(log.recent.length, 2);
    const peer = await request(path, { headers: auth(fixture.finder) });
    assert.deepEqual((peer.body!.data as { recent: unknown[] }).recent, []);
    const entryPath = path + "/sessions/" + log.recent[0]!.id;
    assert.equal((await request(entryPath, { method: "DELETE", headers: auth(fixture.finder) })).response.status, 204);
    assert.equal(((await request(path, owner)).body!.data as { recent: unknown[] }).recent.length, 2);
    assert.equal((await request(entryPath, { ...owner, method: "DELETE" })).response.status, 204);
    assert.equal(((await request(path, owner)).body!.data as { recent: unknown[] }).recent.length, 1);
  });

  test("People searches only shared profiles and follows scope the active status feed", async () => {
    const { randomUUID } = await import("node:crypto");
    const fixture = await createFixture();
    const { owner, finder, outsider } = fixture;
    await CampusFollow.createIndexes();
    const otherCampus = new mongoose.Types.ObjectId();
    const visitingMember = await User.create({ fullName: "Other Campus Amina", email: "amina@following-test.example.edu", matricNumber: "FOLLOW-01",
      university: otherCampus, verified: true, profile: { visibility: "campus", course: "Computer Science" } });
    await Promise.all([
      User.updateOne({ _id: owner.userId }, { $set: { fullName: "Amina Bello", "profile.visibility": "campus", "profile.course": "Computer Science", "profile.career": "Robotics" } }),
      User.updateOne({ _id: finder.userId }, { $set: { fullName: "Sade Okoro", "profile.visibility": "campus", "profile.course": "Computer Science" } }),
      User.updateOne({ _id: outsider.userId }, { $set: { fullName: "Tolu Ayodele", "profile.visibility": "private", "profile.course": "Computer Science" } }),
    ]);
    const profiles = "/api/profiles";
    const followingStatuses = "/api/statuses?scope=following";
    const asFinder = (path: string, method = "GET") => request(path, { method, headers: auth(finder) });
    const followPath = `${profiles}/${owner.userId}/follow`;
    assert.equal((await request(profiles)).response.status, 401);
    assert.equal((await request(followPath, { method: "PUT" })).response.status, 401);
    const byCourse = await asFinder(profiles + "?q=computer%20science");
    assert.equal(byCourse.response.status, 200);
    assert.deepEqual(byCourse.body?.data, [{ id: owner.userId, fullName: "Amina Bello", avatar: "initials", course: "Computer Science", career: "Robotics", isFollowing: false }]);
    assert.deepEqual((await asFinder(profiles + "?q=amina%20robotics")).body?.data, byCourse.body?.data);
    assert.deepEqual((await asFinder(profiles + "?q=.*")).body?.data, []);
    assert.equal((await asFinder(`${profiles}/${visitingMember.id}/follow`, "PUT")).response.status, 404);
    assert.equal((await asFinder(`${profiles}/${outsider.userId}/follow`, "PUT")).response.status, 404);
    assert.equal((await asFinder(`${profiles}/${finder.userId.toUpperCase()}/follow`, "PUT")).response.status, 422);

    async function post(who: Session, body: string) {
      const sent = await request("/api/statuses", { method: "POST", headers: auth(who), body: JSON.stringify({ submissionId: randomUUID(), body }) });
      assert.equal(sent.response.status, 201);
      return (sent.body!.data as { id: string }).id;
    }
    const followedStatus = await post(owner, "Building a small robotics project");
    const unrelatedStatus = await post(outsider, "Reading by the study commons");
    const ownStatus = await post(finder, "Practising with our class group");
    assert.deepEqual((await asFinder(followingStatuses)).body?.data, []);
    const retries = await Promise.all([asFinder(followPath, "PUT"), asFinder(followPath, "PUT")]);
    assert.deepEqual(retries.map(result => result.response.status), [204, 204]);
    assert.equal(await CampusFollow.countDocuments({ follower: finder.userId, member: owner.userId }), 1);
    const followed = await asFinder(profiles + "?scope=following&limit=1");
    const people = followed.body!.data as { id: string; isFollowing: boolean }[];
    assert.deepEqual(people.map(({ id, isFollowing }) => ({ id, isFollowing })), [{ id: owner.userId, isFollowing: true }]);
    const ownerProfile = await asFinder(profiles + "/" + owner.userId);
    assert.equal((ownerProfile.body?.data as { isFollowing: boolean }).isFollowing, true);
    assert.equal(((await request(profiles + "/" + owner.userId, { headers: auth(outsider) })).body!.data as { isFollowing: boolean }).isFollowing, false);
    const scoped = await asFinder(followingStatuses);
    assert.deepEqual((scoped.body!.data as { id: string }[]).map(row => row.id), [followedStatus]);
    const all = await asFinder("/api/statuses");
    const allIds = (all.body!.data as { id: string }[]).map(row => row.id);
    for (const status of [followedStatus, unrelatedStatus, ownStatus]) assert.ok(allIds.includes(status));
    const first = "/api/statuses?limit=1";
    const beforeHidden = await asFinder(first);
    await User.updateOne({ _id: outsider.userId }, { $set: { suspendedAt: new Date() } });
    const afterHidden = await asFinder(first);
    assert.equal(afterHidden.body!.meta!.total, beforeHidden.body!.meta!.total - 1);
    assert.equal((afterHidden.body!.data as unknown[]).length, 1);
    await User.updateOne({ _id: outsider.userId }, { $set: { suspendedAt: null } });

    await User.updateOne({ _id: owner.userId }, { $set: { "profile.visibility": "private" } });
    assert.deepEqual((await asFinder(profiles + "?scope=following")).body?.data, []);
    assert.deepEqual((await asFinder(followingStatuses)).body?.data, []);
    assert.equal((await asFinder(profiles + "/" + owner.userId)).response.status, 404);
    assert.equal((await asFinder(followPath, "DELETE")).response.status, 204);
    assert.equal((await asFinder(followPath, "DELETE")).response.status, 204);
    await User.updateOne({ _id: owner.userId }, { $set: { "profile.visibility": "campus" } });
    assert.deepEqual((await asFinder(followingStatuses)).body?.data, []);
    assert.equal(await CampusFollow.countDocuments({ follower: finder.userId }), 0);
  });

  test("a campus watch prioritizes a matching new report without creating a second notice", async () => {
    const fixture = await createFixture();
    const { deliverCampusNoticeBatch } = await import("../src/services/campus-notices.js");
    const watchPath = "/api/report-watches";
    const save = (input: object) => request(watchPath, { method: "POST", headers: auth(fixture.owner), body: JSON.stringify(input) });
    assert.equal((await save({ type: "found" })).response.status, 422);
    const input = { q: "green canvas", category: "Bag", landmark: "Zik Hall", type: "found" };
    const saved = await save(input);
    assert.equal(saved.response.status, 200);
    const watch = saved.body!.data as { id: string; landmark: string };
    assert.equal(watch.landmark, "Nnamdi Azikiwe Hall");
    assert.deepEqual((await save({ ...input, q: "Canvas GREEN", landmark: "Nnamdi Azikiwe Hall" })).body!.data, saved.body!.data);
    assert.deepEqual((await request(watchPath, { headers: auth(fixture.outsider) })).body!.data, []);
    assert.equal((await request(watchPath + "/" + watch.id, { method: "DELETE", headers: auth(fixture.outsider) })).response.status, 204);
    const campus = (await Match.findById(fixture.matchId).orFail()).university;
    const older = new Date(Date.now() - 60_000);
    const seed = { university: campus, reporter: fixture.finder.userId, type: "found", title: "Green canvas bag",
      category: "Bag", publicDescription: "Found beside the steps.", location: { label: "Nnamdi Azikiwe Hall" }, campusNoticePending: true };
    const matching = await Report.create(seed);
    const mismatching = await Report.create({ ...seed, location: { label: "Another hall" } });
    const historical = await Report.create({ ...seed, createdAt: older });
    while (await deliverCampusNoticeBatch()) { /* Drain queued notices. */ }
    const latest = await Notification.create({ user: fixture.owner.userId, kind: "system", title: "New update", message: "An update",
      createdAt: new Date(Date.now() + 1000) });
    const path = "/reports/" + matching.id;
    const watched = "/api/notifications?kind=watched";
    const inbox = "/api/notifications";
    type Alert = { _id: string; actionPath?: string; watched?: boolean };
    const getAlerts = async (url: string, user = fixture.owner) => (await request(url, { headers: auth(user) })).body!.data as Alert[];
    const [alert] = await getAlerts(watched);
    assert.equal(alert?.actionPath, path);
    assert.ok(alert.watched);
    assert.deepEqual((await getAlerts(watched)).map(row => row.actionPath), [path]);
    assert.equal((await getAlerts(inbox))[0]?.actionPath, path);
    assert.equal(await Notification.countDocuments({ user: fixture.owner.userId, actionPath: path }), 1);
    assert.equal(await Notification.countDocuments({ user: fixture.owner.userId, watched: true, actionPath: { $in: ["/reports/" + mismatching.id, "/reports/" + historical.id] } }), 0);
    const otherAlerts = await getAlerts(inbox + "?kind=found", fixture.finder);
    assert.equal(otherAlerts.find(row => row.actionPath === path)?.watched, undefined);
    assert.equal((await request(inbox + "/" + alert._id + "/read", { method: "PATCH", headers: auth(fixture.owner) })).response.status, 204);
    assert.equal((await getAlerts(inbox))[0]?._id, latest.id);
    assert.equal((await getAlerts(watched))[0]?.actionPath, path);
    assert.equal((await request(watchPath + "/" + watch.id, { method: "DELETE", headers: auth(fixture.owner) })).response.status, 204);
    assert.deepEqual((await request(watchPath, { headers: auth(fixture.owner) })).body!.data, []);
  });

  test("desk collection uses an owner-only code once and records a confirmed return", async () => {
    const fixture = await createFixture();
    const pair = await Match.findById(fixture.matchId).orFail();
    const pickups = "/api/pickups";
    const send = (path: string, who: Session, data: object = {}, method = "POST") =>
      request(path, { method, headers: auth(who), body: JSON.stringify(data) });
    const intake = pickups + "/" + pair.foundReport + "/intake";
    const desk = { location: "Campus Security desk", hours: "Weekdays 9:00–16:00 campus time" };
    const summary = async () => (await request("/api/admin/match-quality", { headers: auth(fixture.admin) })).body!.data as { confirmedReturns: number; photoComparisons: { outcome: string; pairs: number }[] };
    const previousQuality = await summary();
    assert.equal((await request(pickups + "/staff", { headers: auth(fixture.owner) })).response.status, 403);
    assert.equal((await send(intake, fixture.finder, desk)).response.status, 403);
    assert.equal((await send(pickups + "/" + pair.lostReport + "/intake", fixture.security, desk)).response.status, 404);
    assert.equal((await send(intake, fixture.security, desk)).response.status, 201);
    assert.equal((await send(intake, fixture.security, desk)).response.status, 200);
    assert.equal((await send(intake, fixture.security, { ...desk, location: "Wrong desk" })).response.status, 409);
    assert.ok(!(JSON.stringify((await request("/api/reports/" + pair.foundReport)).body)).includes(desk.location));
    assert.equal((await request("/api/reports/" + pair.foundReport, { method: "DELETE", headers: auth(fixture.finder) })).response.status, 409);
    const claim = await send("/api/claims", fixture.owner, { matchId: pair.id, privateDetail: "The card slot has a small tear in its lining." });
    assert.equal(claim.response.status, 201);
    const { id: claimId } = claim.body!.data as { id: string };
    assert.ok(JSON.stringify((await request("/api/admin/claims", { headers: auth(fixture.security) })).body).includes(desk.location));
    const approved = await send("/api/admin/claims/" + claimId, fixture.security, { status: "approved", reviewNote: "Private description matches the item." }, "PATCH");
    assert.equal(approved.response.status, 200);
    assert.equal((approved.body!.data as { deskPickup: boolean }).deskPickup, true);
    const handover = await Handover.findOne({ claim: claimId }).orFail();
    assert.equal(handover.handoverPoint, desk.location);
    assert.equal(handover.pickupHours, desk.hours);
    const url = pickups + "/" + handover.id;
    const handoverPath = "/api/handovers/" + handover.id;
    assert.equal((await send(url + "/code", fixture.finder)).response.status, 404);
    assert.equal((await send(url + "/code", fixture.outsider)).response.status, 404);
    assert.equal((await send(url + "/code", fixture.security)).response.status, 404);
    assert.equal((await send(handoverPath + "/confirm", fixture.owner, { party: "owner" }, "PATCH")).body?.error?.code, "DESK_PICKUP_REQUIRED");
    const issued = await send(url + "/code", fixture.owner);
    assert.equal(issued.response.headers.get("cache-control"), "private, no-store");
    const { code } = issued.body!.data as { code: string };
    assert.match(code, /^\d{8}$/);
    assert.equal((await send(url + "/collect", fixture.owner, { code })).response.status, 403);
    const secret = await Handover.findById(handover.id).select("+pickupCodeHash").orFail();
    const read = JSON.stringify((await request(handoverPath, { headers: auth(fixture.finder) })).body);
    assert.ok(!read.includes(secret.pickupCodeHash!) && !read.includes('"pickupCodeHash"') && !read.includes('"code"'));
    await Handover.updateOne({ _id: handover.id }, { pickupCodeExpiresAt: new Date(Date.now() - 1000) });
    assert.equal((await send(url + "/collect", fixture.security, { code })).body?.error?.code, "PICKUP_CODE_REQUIRED");
    const currentCode = ((await send(url + "/code", fixture.owner)).body!.data as { code: string }).code;
    const wrong = currentCode === "00000000" ? "11111111" : "00000000";
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      assert.equal((await send(url + "/collect", fixture.security, { code: wrong })).body?.error?.code, attempt === 5 ? "PICKUP_CODE_LOCKED" : "PICKUP_CODE_INCORRECT");
    }
    assert.equal((await send(url + "/collect", fixture.security, { code: currentCode })).response.status, 409);
    const activeCode = ((await send(url + "/code", fixture.owner)).body!.data as { code: string }).code;
    const results = await Promise.all([send(url + "/collect", fixture.security, { code: activeCode }), send(url + "/collect", fixture.admin, { code: activeCode })]);
    assert.deepEqual(results.map(result => result.response.status).sort(), [200, 409]);
    assert.equal((await send(url + "/code", fixture.owner)).response.status, 409);
    assert.equal(await Report.countDocuments({ _id: { $in: [pair.lostReport, pair.foundReport] }, status: "returned" }), 2);
    assert.equal(await AuditEvent.countDocuments({ targetId: handover.id, action: "pickup.collected" }), 1);
    assert.equal(await Handover.countDocuments({ _id: handover.id, pickupCodeHash: { $exists: true } }), 0);
    assert.equal(await Notification.countDocuments({ dedupeKey: { $in: [`handover-complete:${handover.id}:${fixture.owner.userId}`, `handover-complete:${handover.id}:${fixture.finder.userId}`] } }), 2);
    assert.equal((await summary()).confirmedReturns, previousQuality.confirmedReturns + 1);
    const countReturnPhotos = (quality: Awaited<ReturnType<typeof summary>>) => quality.photoComparisons
      .filter(row => row.outcome === "returned").reduce((total, row) => total + row.pairs, 0);
    assert.equal(countReturnPhotos(await summary()), countReturnPhotos(previousQuality));
    await Match.updateOne({ _id: pair._id }, { imageCompared: true });
    await Report.updateOne({ _id: pair.foundReport }, { matchingConsentAt: new Date() });
    assert.equal(countReturnPhotos(await summary()), countReturnPhotos(previousQuality));
    await Report.updateOne({ _id: pair.lostReport }, { matchingConsentAt: new Date() });
    assert.equal(countReturnPhotos(await summary()), countReturnPhotos(previousQuality) + 1);
  });

  test("early parser failures are bounded, private and correlated", async () => {
    for (const [body, mime, status, code] of [
      ['{"password":"private-marker"', "application/json", 400, "INVALID_REQUEST_BODY"],
      [JSON.stringify({ note: "private-marker".repeat(4000) }), "application/json", 413, "REQUEST_TOO_LARGE"],
      ["{}", "application/json; charset=iso-8859-1", 415, "UNSUPPORTED_ENCODING"],
    ] as const) {
      const result = await request("/api/auth/login", { method: "POST", headers: { "content-type": mime }, body });
      assert.equal(result.response.status, status);
      assert.equal(result.body?.error?.code, code);
      assert.match(result.response.headers.get("cache-control") ?? "", /no-store/);
      assert.ok(result.response.headers.get("x-request-id"));
      assert.doesNotMatch(JSON.stringify(result.body), /private-marker/);
    }
  });

  test("match browse and detail agree on visibility and return only participant-safe fields", async () => {
    const fixture = await createFixture();
    const match = await Match.findById(fixture.matchId).orFail();
    const location = { label: "Main library", latitude: 7.446361, longitude: 3.896681 };
    await Report.updateOne({ _id: match.foundReport }, { $set: { location } });
    const list = () => request("/api/matches/my", { headers: auth(fixture.owner) });
    const detail = () => request("/api/matches/" + fixture.matchId, { headers: auth(fixture.finder) });
    const first = await list();
    assert.equal(first.response.status, 200);
    assert.equal(first.body?.meta?.total, 1);
    const row = (first.body?.data as Array<{ foundReport: { location: typeof location } }>)[0];
    assert.deepEqual(row, (await detail()).body?.data);
    assert.equal(row.foundReport.location.latitude, 7.446);
    assert.equal(row.foundReport.location.longitude, 3.897);
    assert.doesNotMatch(JSON.stringify(row), /privateDetails|feedback|descriptionAssessment|scratch beside|7\.446361/);
    assert.equal((await request("/api/matches/" + fixture.matchId, { headers: auth(fixture.outsider) })).response.status, 403);
    await Report.updateOne({ _id: match.foundReport }, { $set: { trashedAt: new Date() } });
    assert.equal((await list()).body?.meta?.total, 0);
    assert.equal((await detail()).response.status, 404);
    await Report.updateOne({ _id: match.foundReport }, {
      $unset: { trashedAt: 1 }, $set: { university: new mongoose.Types.ObjectId() },
    });
    assert.deepEqual((await list()).body?.data, []);
    assert.equal((await detail()).response.status, 404);
    await Report.updateOne({ _id: match.foundReport }, { $set: { university: match.university } });
  });

  test("report edits revoke photo processing and reject partial location pins", async () => {
    const fixture = await createFixture();
    const { foundReport } = await Match.findById(fixture.matchId).orFail();
    const path = "/api/reports/" + foundReport;
    const change = (fields: object) => request(path, { method: "PATCH", headers: auth(fixture.finder), body: JSON.stringify(fields) });
    assert.equal((await change({ location: { label: "KDL", latitude: 7.4 } })).response.status, 422);
    await Report.updateOne({ _id: foundReport }, { $set: { matchingConsentAt: new Date(), imageEmbedding: [1, 2], imageEmbeddingModel: "fixture" } });
    const response = await change({ consentImageAnalysis: false });
    assert.equal(response.response.status, 202);
    const record = await Report.findById(foundReport).select("+matchingConsentAt +imageEmbedding +imageEmbeddingModel").lean().orFail();
    assert.equal(record.matchingConsentAt, null);
    assert.equal(record.imageEmbedding, undefined);
    assert.equal(record.imageEmbeddingModel, undefined);
    const publicItem = await request(path);
    assert.equal(publicItem.response.status, 200);
    assert.doesNotMatch(JSON.stringify(publicItem.body), /imageEmbedding|privateDetails|matchingConsentAt|editRevision|moderationHistory/);
  });

  test("delivery metrics count real request outcomes without exposing addresses or media keys", async t => {
    const fixture = await createFixture();
    const path = "/api/admin/match-quality?days=7";
    const counts = async () => {
      const result = await request(path, { headers: auth(fixture.admin) });
      assert.equal(result.response.status, 200);
      assert.match(result.response.headers.get("cache-control") ?? "", /no-store/);
      const data = result.body!.data as { delivery?: { mailAccepted: number; mailFailed: number; uploadFailed: number; uploadSucceeded: number } };
      assert.doesNotMatch(JSON.stringify(data), /@|report-media|claim-evidence|test-secret/);
      return data.delivery;
    };
    assert.equal((await request(path, { headers: auth(fixture.security) })).response.status, 403);
    assert.equal((await request(path, { headers: auth(fixture.owner) })).response.status, 403);
    const before = await counts();
    const { default: nodemailer } = await import("nodemailer");
    const { sendVerificationCode } = await import("../src/services/email.js");
    const settings = { SMTP_HOST: env.SMTP_HOST, EMAIL_FROM: env.EMAIL_FROM };
    const mocked = t.mock.method(nodemailer, "createTransport", () => ({
      async sendMail({ to }: { to: string }) {
        if (to.startsWith("fail")) throw Object.assign(new Error("test-secret"), { code: "ETIMEDOUT" });
      },
      close() {},
    }));
    try {
      Object.assign(env, { SMTP_HOST: "smtp.fixture.invalid", EMAIL_FROM: "sender@fixture.invalid" });
      await sendVerificationCode("accepted@fixture.invalid", "120945", "email_verification");
      await assert.rejects(sendVerificationCode("fail@fixture.invalid", "145023", "password_reset"), { code: "EMAIL_DELIVERY_UNAVAILABLE" });
    } finally {
      mocked.mock.restore();
      Object.assign(env, settings);
    }
    const form = new FormData();
    form.append("purpose", "report-media");
    form.append("file", new Blob(["broken"], { type: "image/png" }), "test-secret.png");
    const failed = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: form });
    assert.ok(failed.status >= 400);
    const { default: sharp } = await import("sharp");
    const png = await sharp({ create: { width: 48, height: 32, channels: 3, background: "#414389" } }).png().toBuffer();
    form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "test-secret.png");
    const upload = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(fixture.owner), body: form });
    assert.equal(upload.status, 201);
    const metrics = ["uploadFailed", "uploadSucceeded", "mailFailed", "mailAccepted"] as const;
    let after = await counts();
    // Completion telemetry runs after the response, so let pending writes settle.
    for (let i = 0; i < 20 && metrics.some(key => (after?.[key] ?? 0) <= (before?.[key] ?? 0)); i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
      after = await counts();
    }
    for (const key of metrics) assert.equal(after?.[key], (before?.[key] ?? 0) + 1, key);
  });

  test("only the owner supplies a match dismissal reason and only admins see aggregate feedback", async () => {
    const fixture = await createFixture();
    const path = "/api/matches/" + fixture.matchId + "/dismiss";
    const dismiss = (who: Session, reason: string) => request(path, { method: "POST", headers: auth(who), body: JSON.stringify({ reason }) });
    const summaryPath = "/api/admin/match-quality";
    assert.equal((await dismiss(fixture.finder, "details")).response.status, 403);
    assert.equal((await dismiss(fixture.owner, "arbitrary text")).response.status, 422);
    assert.equal((await dismiss(fixture.owner, "details")).response.status, 200);
    assert.equal((await dismiss(fixture.owner, "other")).response.status, 200);
    assert.equal((await Match.findById(fixture.matchId).select("+feedback").orFail()).feedback?.reason, "details");
    assert.equal((await request(summaryPath, { headers: auth(fixture.security) })).response.status, 403);
    assert.equal((await request(summaryPath, { headers: auth(fixture.owner) })).response.status, 403);
    const result = await request(summaryPath, { headers: auth(fixture.admin) });
    assert.ok((result.body!.data as { reasons: { reason: string; count: number }[] }).reasons.some(row => row.reason === "details" && row.count > 0));
    assert.ok(!JSON.stringify(result.body).includes(fixture.matchId));
  });

  test("reporting station links resolve only configured campus locations", async () => {
    const saved = env.CAMPUS_REPORTING_STATIONS;
    try {
      env.CAMPUS_REPORTING_STATIONS = "";
      assert.equal((await request("/api/landmarks/stations/kdl")).response.status, 404);
      env.CAMPUS_REPORTING_STATIONS = "kdl,imaginary-location";
      assert.deepEqual((await request("/api/landmarks/stations/kdl")).body?.data, { id: "kdl", name: "Kenneth Dike Library" });
      assert.equal((await request("/api/landmarks/stations/imaginary-location")).response.status, 404);
    } finally {
      env.CAMPUS_REPORTING_STATIONS = saved;
    }
  });

  test("private belongings support owner-only attachments, linked reports and revocable recovery tags", async () => {
    const { owner, outsider } = await createFixture();
    const settings = { FEATURE_BELONGINGS: env.FEATURE_BELONGINGS, FEATURE_RECOVERY_TAGS: env.FEATURE_RECOVERY_TAGS, API_PUBLIC_URL: env.API_PUBLIC_URL };
    const belongs = "/api/belongings";
    assert.equal((await request(belongs, { headers: auth(owner) })).response.status, 404);
    Object.assign(env, { FEATURE_BELONGINGS: true, FEATURE_RECOVERY_TAGS: true, API_PUBLIC_URL: baseUrl });
    try {
      const { default: sharp } = await import("sharp");
      const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: "blue" } }).png().toBuffer();
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(image)], { type: "image/png" }), "calculator.png");
      form.append("purpose", "belonging-photo");
      const upload = await fetch(baseUrl + "/api/uploads", { method: "POST", headers: auth(owner), body: form });
      assert.equal(upload.status, 201);
      const { key } = (await upload.json()).data;
      const create = await request(belongs, {
        method: "POST", headers: auth(owner),
        body: JSON.stringify({ title: "Blue calculator", category: "Electronics", serialNumber: "FIXTURE-PRIVATE", photoKey: key }),
      });
      assert.equal(create.response.status, 201);
      const id = create.body?.data && "id" in create.body.data ? String(create.body.data.id) : "";
      assert.match(id, /^[a-f\d]{24}$/);
      const photo = await request(belongs + "/" + id + "/file?kind=photo", { headers: auth(owner) });
      assert.equal(photo.response.status, 200);
      const location = photo.body?.data && "url" in photo.body.data ? String(photo.body.data.url) : "";
      assert.ok(location.startsWith(storage.base));
      assert.equal((await fetch(location)).status, 200);
      assert.equal((await request(belongs + "/" + id + "/file?kind=photo", { headers: auth(outsider) })).response.status, 404);
      assert.deepEqual((await request(belongs, { headers: auth(outsider) })).body?.data, []);

      const published = await request("/api/reports", {
        method: "POST", headers: auth(owner),
        body: JSON.stringify({
          belongingId: id, type: "lost", title: "Blue calculator", category: "Electronics",
          publicDescription: "Blue calculator misplaced after a class.", location: { label: "KDL" }, happenedAt: new Date().toISOString(),
        }),
      });
      assert.equal(published.response.status, 201);
      assert.doesNotMatch(JSON.stringify(published.body), /FIXTURE-PRIVATE|belonging-photo|belonging/);
      const history = (await request(belongs, { headers: auth(owner) })).body?.data as { history: unknown[] }[];
      assert.equal(history[0]?.history.length, 1);
      const search = await request("/api/reports?q=" + encodeURIComponent("Blue calcuator lost near KDL"));
      assert.equal(search.response.status, 200);
      assert.ok((search.body?.data as { title: string }[]).some(item => item.title === "Blue calculator"));

      const generated = await request(belongs + "/" + id + "/tag", { method: "POST", headers: auth(owner), body: "{}" });
      const tag = generated.body?.data && "tag" in generated.body.data ? String(generated.body.data.tag) : "";
      assert.match(tag, /^[A-Za-z0-9_-]{32}$/);
      const landing = "/api/recovery-tags/" + tag;
      assert.deepEqual((await request(landing)).body?.data, { active: true });
      for (let i = 0; i < 2; i++) {
        const notified = await request(landing + "/notify", { method: "POST", headers: { "x-campusfind-client": "1" }, body: "{}" });
        assert.equal(notified.response.status, 202);
      }
      assert.equal(await Notification.countDocuments({ user: owner.userId, title: "Your recovery tag was scanned" }), 1);
      assert.equal((await request(belongs + "/" + id + "/tag", { method: "DELETE", headers: auth(owner) })).response.status, 204);
      assert.equal((await request(landing)).response.status, 404);
      assert.equal((await request(belongs + "/" + id, { method: "DELETE", headers: auth(owner) })).response.status, 204);
    } finally {
      Object.assign(env, settings);
    }
  });

  test("admin recovery cohort counts confirmed losses once with a full follow-up window", async () => {
    const fixture = await createFixture();
    const pair = await Match.findById(fixture.matchId).orFail();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const createdAt = new Date(today.getTime() - 14 * 86400000 + 1_000);
    const completedAt = new Date(createdAt.getTime() + 86400000);
    await Report.collection.updateOne({ _id: pair.lostReport }, { $set: { createdAt } });
    const claim = await Claim.create({ match: pair._id, claimant: fixture.owner.userId, privateDetail: "Cohort fixture", status: "approved" });
    await Handover.create({
      claim: claim._id, foundReport: pair.foundReport, handoverPoint: "Test desk", scheduledFor: completedAt,
      auditCode: "cohort-test-confirmed", finderConfirmedAt: completedAt, ownerConfirmedAt: completedAt, completedAt,
    });
    const result = await request("/api/admin/overview?days=1", { headers: auth(fixture.admin) });
    assert.equal(result.response.status, 200);
    const data = result.body?.data as { cohort?: { eligible: number; recovered: number; followUpDays: number } };
    assert.equal(data.cohort?.eligible, 1);
    assert.equal(data.cohort?.recovered, 1);
    assert.equal(data.cohort?.followUpDays, 14);
  });

  test("pilot totals isolate the campus, count completions in the window and time valid reports", async () => {
    const { summarizeReturns, pilotWindow } = await import("../src/pilot-returns.js");
    const db = mongoose.connection.db!;
    const id = () => new mongoose.Types.ObjectId();
    const campus = id(), other = id();
    await db.collection("universities").insertMany([
      { _id: campus, shortName: "PILOT", emailDomain: "pilot.example", active: true },
      { _id: other, shortName: "OTHERQA", emailDomain: "otherqa.example", active: true },
    ]);
    const { start, end } = pilotWindow("2026-04-15", "2026-04-15");
    async function returned(university: typeof campus, minutes: number | null, completedAt: Date | null) {
      const lost = id(), found = id(), match = id(), claim = id();
      if (minutes !== null) await db.collection("reports").insertOne({
        _id: lost, university, type: "lost", createdAt: new Date((completedAt ?? start).getTime() - minutes * 60000),
      });
      await db.collection("matches").insertOne({ _id: match, university, lostReport: lost, foundReport: found });
      await db.collection("claims").insertOne({ _id: claim, match, claimant: id() });
      await db.collection("handovers").insertOne({ claim, foundReport: found, auditCode: id().toString(), completedAt });
    }
    await returned(campus, 60, start);
    await returned(campus, 15, new Date(start.getTime() + 16 * 60000));
    await returned(campus, null, start);
    await returned(campus, 0, end);
    await returned(campus, 0, null);
    await returned(other, 10, start);
    const summary = await summarizeReturns(db, "PILOT", start, end);
    assert.equal(summary.lostReportsPublished, 2);
    assert.equal(summary.handoversCompleted, 3);
    assert.equal(summary.timedHandovers, 2);
    assert.equal(summary.medianReportToReturnMinutes, 37.5);
    const empty = await summarizeReturns(db, "PILOT", new Date(0), new Date(1));
    assert.equal(empty.handoversCompleted, 0);
    assert.equal(empty.medianReportToReturnMinutes, null);
    await assert.rejects(summarizeReturns(db, "UNKNOWN", start, end), /no active workspace/);
  });

  type CaseResponse = {id:string; revision:number; claim:string; contact:string; outcome:string; evidence: unknown[]};
  async function direct(who:Session, path:string, fields?:Record<string,unknown>, expected=200) {
    const response=await fetch(baseUrl+"/api/cases/direct/"+path,{
      method:fields?"POST":"GET", headers:{...auth(who),"content-type":"application/json"},
      body:fields ? JSON.stringify({command:crypto.randomUUID(),...fields}) : undefined,
    });
    const result=await response.json() as {data:CaseResponse;pin?:string;error?:{code?:string}};
    assert.equal(response.status,expected,String(fields?.action??"read")+" "+result.error?.code);
    return result;
  }
  async function wallet(poster:Session,type:"lost"|"found") {
    const {Enquiry}=await import("../src/models/enquiry.js");
    await Enquiry.createIndexes();
    const university=await University.findOne({shortName:"UI"}).orFail();
    return Report.create({university:university._id,reporter:poster.userId,type,title:"Black folding wallet",
      privateDetails:"Two green stitches inside the left card slot",publicDescription:"Black folding wallet",
      location:{label:"Kenneth Dike Library"},category:"Wallet",status:"open"});
  }
  const reason="Reviewed original accounts in person";
  const appointment={reason,point:"Library desk",scheduled:new Date(Date.now()+3600000).toISOString()};
  async function advance(user:Session,row:CaseResponse,action:string,fields:Record<string,unknown>={},expected=200){
    return direct(user,row.id,{revision:row.revision,action,...fields},expected);
  }

  test("One listing and request, independent evidence, two confirmations and one return",async()=>{
    const {owner,finder,outsider,security,admin}=await createFixture();
    const report=await wallet(owner,"lost");
    const total=await Report.countDocuments();
    const path="report/"+report.id;
    const body={action:"request",message:"I may have found it.",possession:"held",detail:"Two green threads repair the left pocket"};
    let {data:row}=await direct(finder,path,body);
    const tasks=async()=> (await request("/api/notifications?kind=tasks",{headers:auth(owner)})).body?.data as {actionPath:string}[];
    assert.equal((await tasks()).length,1);
    await request("/api/notifications/read-all",{method:"PATCH",headers:auth(owner)});
    assert.equal((await tasks()).length,1,"Reading does not resolve a request");
    assert.equal((await direct(finder,path,body)).data.id,row.id);
    assert.equal(await Notification.countDocuments({user:owner.userId,actionPath:"/cases/direct/"+row.id}),1);
    assert.equal(await Report.countDocuments(),total);
    assert.ok(!JSON.stringify(row).includes("green stitches"));
    assert.ok(!JSON.stringify(await direct(owner,row.id)).includes("green threads"));
    await direct(outsider,row.id,undefined,404);
    await direct(finder,row.id+"/messages",undefined,403);
    const lead=(await direct(outsider,path,{action:"request",possession:"sighting",message:"I saw this."})).data;
    assert.notEqual(lead.id,row.id);
    await advance(owner,lead,"claim",{staffCheck:true},409);
    await advance(outsider,lead,"wrong");
    row=(await advance(owner,row,"accept")).data;
    assert.equal((await tasks()).length,0);
    await direct(finder,row.id+"/messages");
    row=(await advance(owner,row,"claim",{detail:"Two green stitches inside left slot"})).data;
    await advance(finder,row,"withdraw",{},409);
    await advance(finder,row,"wrong",{},409);
    const reportPath="/api/reports/"+report.id;
    assert.equal((await request(reportPath,{method:"DELETE",headers:auth(owner)})).response.status,409);
    assert.equal((await request(reportPath+"/resolve",{method:"POST",headers:auth(owner),body:"{}"})).response.status,409);
    assert.deepEqual((await direct(admin,row.id)).data.evidence,[]);
    await direct(admin,path,{action:"request",possession:"sighting",message:"I saw the wallet."});
    await direct(admin,row.id,undefined,404);
    await advance(admin,row,"assign",{},404);
    const reviewerQueue=await direct(admin,"?review=true");
    assert.ok(!JSON.stringify(reviewerQueue.data).includes(row.id));
    row=(await advance(security,row,"assign")).data;
    assert.ok(row.evidence.length>=3);
    await advance(admin,row,"approve",appointment,404);
    row=(await advance(security,row,"more",{reason})).data;
    row=(await advance(owner,row,"claim",{detail:"Additional mark under the zip"})).data;
    row=(await advance(security,row,"approve",appointment)).data;
    row=(await advance(finder,row,"handed")).data;
    assert.equal(row.outcome,"open");
    const command=crypto.randomUUID();
    const returned=(await advance(owner,row,"received",{command})).data;
    assert.equal(returned.outcome,"returned");
    const {recoveryCohort}=await import("../src/services/recovery-cohort.js");
    const cohort=await recoveryCohort(mongoose.connection.db!,report.university,
      new Date(report.createdAt.getTime()+14*86400000),new Date(report.createdAt.getTime()+14*86400000+1));
    assert.equal(cohort.recovered,1);
    assert.equal((await advance(owner,row,"received",{command})).data.revision,returned.revision);
    assert.equal(await Notification.countDocuments({user:owner.userId,title:"Return confirmed",actionPath:"/cases/direct/"+row.id}),1);
    assert.equal((await Report.findById(report.id).orFail()).status,"returned");
  });

  test("Claim without report, competing claim, appeal, desk intake and single-use collection",async()=>{
    const {owner,finder,outsider,security}=await createFixture();
    const report=await wallet(finder,"found");
    const path="report/"+report.id;
    assert.equal(await Report.countDocuments({reporter:outsider.userId}),0);
    await direct(outsider,path,{action:"claim",detail:"I am the owner"},409);
    const claim={action:"claim",staffCheck:true};
    let row=(await direct(outsider,path,claim)).data;
    assert.equal(row.contact,"none");
    assert.equal((await direct(outsider,path,claim)).data.id,row.id);
    assert.equal(await Notification.countDocuments({user:finder.userId,actionPath:"/cases/direct/"+row.id}),1);
    await direct(finder,row.id+"/messages",undefined,403);
    const competitor=(await direct(owner,path,claim)).data;
    row=(await advance(security,row,"assign")).data;
    await advance(security,row,"approve",appointment,409);
    row=(await advance(security,row,"intake",{reason,desk:"Library desk"})).data;
    await advance(security,row,"approve",appointment,409);
    await advance(owner,competitor,"withdraw");
    row=(await advance(security,row,"reject",{reason})).data;
    row=(await advance(outsider,row,"appeal")).data;
    row=(await advance(security,row,"assign")).data;
    row=(await advance(security,row,"approve",appointment)).data;
    await advance(finder,row,"code",{},409);
    const reserved=await request("/api/reports/"+report.id);
    assert.equal((reserved.body?.data as {reserved?:boolean}).reserved,true);
    assert.ok(!JSON.stringify(reserved.body).includes(row.id));
    await advance(outsider,row,"code",{},409);
    const imminent={...appointment,scheduled:new Date(Date.now()+300000).toISOString()};
    row=(await advance(security,row,"schedule",imminent)).data;
    const previous=await advance(outsider,row,"code");
    row=(await advance(security,previous.data,"schedule",imminent)).data;
    await advance(security,row,"collect",{code:previous.pin},409);
    const issued=await advance(outsider,row,"code");
    assert.match(issued.pin!,/^\d{6}$/);
    assert.ok(!JSON.stringify((await direct(security,row.id)).data).includes(issued.pin!));
    const wrong=issued.pin==="111111"?"222222":"111111";
    const attempt={code:wrong,command:crypto.randomUUID()};
    await advance(security,issued.data,"collect",attempt,422);
    await advance(security,issued.data,"collect",attempt,422);
    row=(await direct(outsider,row.id)).data;
    assert.equal(row.revision,issued.data.revision+1);
    row=(await advance(security,row,"collect",{code:issued.pin})).data;
    assert.equal(row.outcome,"returned");
    await advance(security,row,"collect",{code:issued.pin},404);
    assert.equal(await Report.countDocuments({reporter:outsider.userId}),0);
  });

  test("A linked existing pair shares one case, private upload and disputed handover",async()=>{
    const {owner,finder,security,admin,outsider,matchId}=await createFixture();
    const pair=await Match.findById(matchId).orFail();
    const path="report/"+pair.foundReport;
    const bytes="%PDF-1.4\nSynthetic proof fixture\n%%EOF\n";
    const form=new FormData();
    form.append("file",new Blob([bytes],{type:"application/pdf"}),"test-proof.pdf");
    form.append("purpose","claim-evidence");
    const upload=await fetch(baseUrl+"/api/uploads",{method:"POST",headers:auth(owner),body:form});
    assert.equal(upload.status,201);
    const {data:{key}}=await upload.json() as {data:{key:string}};
    const body={action:"claim",proof:key,linked:String(pair.lostReport)};
    await direct(outsider,path,body,409);
    const prior=await Report.countDocuments();
    const {data:initial}=await direct(owner,path,{action:"request",message:"Could we verify it privately?"});
    let row=(await direct(owner,path,body)).data;
    assert.equal(initial.id,row.id);
    assert.equal(await Report.countDocuments(),prior);
    const duplicate = await request("/api/claims", {
      method: "POST", headers: auth(owner),
      body: JSON.stringify({matchId, privateDetail:"A small scratch beside the card slot."}),
    });
    assert.equal(duplicate.response.status,409);
    assert.equal(await Claim.countDocuments({match:matchId}),0);
    const proof=(row.evidence as {ref:string;hasProof:boolean}[]).find(e=>e.hasProof)!;
    const download=row.id+"/evidence/"+proof.ref;
    await direct(finder,download,undefined,404);
    await direct(outsider,download,undefined,404);
    await direct(admin,download,undefined,404);
    assert.equal((await request("/api/uploads/release",{method:"POST",headers:auth(owner),body:JSON.stringify({purpose:"claim-evidence",key})})).response.status,409);
    row=(await advance(security,row,"assign")).data;
    const signed=await request("/api/cases/direct/"+download,{headers:auth(security)});
    const url=(signed.body?.data as {url:string}).url;
    assert.ok(url.startsWith(storage.base));
    assert.equal(await (await fetch(url)).text(),bytes);
    storage.setClockOffset(61);
    try{assert.equal((await fetch(url)).status,403);}finally{storage.setClockOffset(0);}
    row=(await advance(finder,row,"custody")).data;
    row=(await advance(security,row,"approve",appointment)).data;
    row=(await advance(finder,row,"handed")).data;
    row=(await advance(owner,row,"dispute")).data;
    const {deliverCollectionReminders}=await import("../src/services/enquiry-notices.js");
    await deliverCollectionReminders(new Date(Date.parse(appointment.scheduled)-60000));
    assert.equal(await Notification.countDocuments({actionPath:"/cases/direct/"+row.id,title:"Collection coming up"}),0);
    await advance(owner,row,"withdraw",{},409);
    await advance(owner,row,"received",{},409);
    row=(await advance(admin,row,"assign")).data;
    row=(await advance(admin,row,"release",{reason})).data;
    await advance(admin,row,"approve",appointment,409);
    row=(await advance(finder,row,"custody")).data;
    row=(await advance(admin,row,"approve",appointment)).data;
    row=(await advance(owner,row,"received")).data;
    assert.equal(row.outcome,"open");
    row=(await advance(finder,row,"handed")).data;
    assert.equal(row.outcome,"returned");
    assert.equal(await Report.countDocuments({_id:{$in:[pair.lostReport,pair.foundReport]},status:"returned"}),2);
  });

  test("An active matched claim stays authoritative after a separate message",async()=>{
    const {owner,finder,matchId}=await createFixture();
    const pair=await Match.findById(matchId).orFail();
    const claim=await request("/api/claims",{
      method:"POST",headers:auth(owner),body:JSON.stringify({matchId,privateDetail:"A mark inside the pocket"})
    });
    assert.equal(claim.response.status,201);
    const path="report/"+pair.foundReport;
    const {data:row}=await direct(owner,path,{action:"request",message:"Could you check with staff?"});
    await advance(owner,row,"claim",{detail:"Extra detail to avoid a duplicate"},409);
    await advance(finder,row,"accept");
    assert.equal(await Claim.countDocuments({match:matchId}),1);
    assert.equal((await direct(owner,row.id)).data.claim,"none");
  });

  test("A matched review cannot approve an unseen resubmission or reveal staff notes",async()=>{
    const {owner,security,matchId}=await createFixture();
    const send=(privateDetail:string)=>request("/api/claims",{
      method:"POST",headers:auth(owner),body:JSON.stringify({matchId,privateDetail}),
    });
    const first=await send("An unusual mark inside the pocket");
    assert.equal(first.response.status,201);
    const id=(first.body?.data as {id:string}).id;
    const saved=await Claim.findById(id).orFail();
    const reviewNote="Internal reason for staff audit only";
    const decide=(status:string,expectedUpdatedAt:Date)=>request("/api/admin/claims/"+id,{
      method:"PATCH",headers:auth(security),body:JSON.stringify({
        status,reviewNote,expectedUpdatedAt,handoverPoint:"Library desk",scheduledFor:appointment.scheduled,
      }),
    });
    assert.equal((await decide("more_evidence",saved.updatedAt)).response.status,200);
    const before=await Claim.findById(id).orFail();
    const inbox=await request("/api/notifications",{headers:auth(owner)});
    assert.ok(!JSON.stringify(inbox.body).includes(reviewNote));
    assert.ok(!JSON.stringify((await request("/api/claims/"+id,{headers:auth(owner)})).body).includes(reviewNote));
    assert.equal((await send("Two initials inside the left pocket")).response.status,200);
    assert.equal((await decide("approved",before.updatedAt)).response.status,409);
    assert.equal(await Handover.countDocuments({claim:id}),0);
    const latest=await Claim.findById(id).orFail();
    assert.equal(latest.status,"pending");
    assert.equal((await decide("approved",latest.updatedAt)).response.status,200);
    assert.equal(await Handover.countDocuments({claim:id}),1);
  });

  test("Two simultaneous staff decisions leave exactly one reservation",async()=>{
    const {owner,finder,security}=await createFixture();
    const found=await wallet(finder,"found");
    const {data:first}=await direct(owner,"report/"+found.id,{action:"claim",staffCheck:true});
    const held=(await advance(finder,first,"custody")).data;
    const row=(await advance(security,held,"assign")).data;
    const decisions=await Promise.all([0,1].map(()=>fetch(baseUrl+"/api/cases/direct/"+row.id,{
      method:"POST",headers:{...auth(security),"content-type":"application/json"},
      body:JSON.stringify({...appointment,command:crypto.randomUUID(),action:"approve",revision:row.revision}),
    })));
    assert.deepEqual(decisions.map(r=>r.status).sort(),[200,409]);
    const saved=await Report.findById(found.id).select("+handoverClaim").orFail();
    assert.equal(String(saved.handoverClaim),row.id);
    assert.equal(await Notification.countDocuments({user:owner.userId,title:"Collection arranged",actionPath:"/cases/direct/"+row.id}),1);
    const {deliverCollectionReminders}=await import("../src/services/enquiry-notices.js");
    const due=new Date(Date.parse(appointment.scheduled)-60000);
    const filter={actionPath:"/cases/direct/"+row.id,title:"Collection coming up"};
    await deliverCollectionReminders();
    assert.equal(await Notification.countDocuments(filter),0);
    await Promise.all([deliverCollectionReminders(due),deliverCollectionReminders(due)]);
    await deliverCollectionReminders(due);
    assert.equal(await Notification.countDocuments(filter),2);
    assert.equal(await Notification.countDocuments({...filter,user:owner.userId}),1);
    const approved=(await direct(security,row.id)).data;
    const rescheduled=(await advance(security,approved,"schedule",{...appointment,scheduled:new Date(Date.now()+7200000).toISOString()})).data;
    const changed=(await advance(security,rescheduled,"schedule",{...appointment,scheduled:new Date(Date.now()+10800000).toISOString()})).data;
    await deliverCollectionReminders(new Date(Date.now()+6600000));
    assert.equal(await Notification.countDocuments(filter),2);
    const handed=(await advance(finder,changed,"handed")).data;
    await advance(owner,handed,"received");
    await deliverCollectionReminders(new Date(Date.now()+10200000));
    assert.equal(await Notification.countDocuments(filter),2);
  });

  test("Blocking ends accepted contact and preserves independent review",async()=>{
    const {finder,owner,security}=await createFixture();
    const found=await wallet(finder,"found");
    const body={action:"request",message:"Could this be mine?"};
    const settings="/api/cases/direct/settings";
    const preference=async(allowRequests:boolean)=>request(settings,{method:"PATCH",headers:auth(finder),body:JSON.stringify({allowRequests})});
    await preference(false);
    await direct(owner,"report/"+found.id,body,409);
    const {data:initial}=await direct(owner,"report/"+found.id,{action:"claim",staffCheck:true});
    await preference(true);
    let row=(await advance(owner,initial,"request",{message:body.message})).data;
    row=(await advance(finder,row,"accept")).data;
    row=(await advance(owner,row,"block")).data;
    await direct(finder,row.id+"/messages",undefined,403);
    await direct(owner,row.id+"/messages",undefined,403);
    assert.equal((await advance(security,row,"assign")).data.claim,"pending");
  });
}
