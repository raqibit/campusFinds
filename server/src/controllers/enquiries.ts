import { createHmac, randomInt } from "node:crypto";
import type { Request } from "express";
import mongoose, { Types } from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { AppError, asyncRoute } from "../lib/errors.js";
import { Enquiry, ContactBlock, blocked, type Recovery } from "../models/enquiry.js";
import { Report } from "../models/report.js";
import { Match } from "../models/match.js";
import { User } from "../models/user.js";
import {
  activeDirectClaim,
  activeMatchedClaim,
  involvedInRecovery,
  reviewExclusions,
  recoveryTransaction,
} from "../services/recovery-scope.js";
import { ChatMember } from "../models/chat-member.js";

import { compareAccounts } from "../services/evidence-review.js";
import { flushNotices, queueNotice } from "../services/enquiry-notices.js";
import { checkChatText, notifyChat, type ChatScope } from "../services/chat-state.js";
import { createDownloadUrl, getObjectMetadata } from "../services/object-storage.js";
import { isSafeUploadKey, maxUploadBytes } from "../services/storage-keys.js";

const id = z.string().regex(/^[a-f\d]{24}$/);
const text = z.string().trim().max(1000);
const command = z
  .object({
    action: z.enum([
      "request",
      "claim",
      "observation",
      "accept",
      "decline",
      "block",
      "report",
      "wrong",
      "withdraw",
      "custody",
      "appeal",
      "dispute",
      "assign",
      "more",
      "approve",
      "reject",
      "intake",
      "schedule",
      "release",
      "handed",
      "received",
      "code",
      "collect",
      "role",
    ]),
    command: z.string().uuid(),
    revision: z.number().int().nonnegative().optional(),
    possession: z.enum(["held", "reported", "sighting"]).optional(),
    desk: text.optional(),
    message: text.optional(),
    detail: text.optional(),
    mark: text.optional(),
    place: text.optional(),
    when: z.coerce.date().optional(),
    noticedAt: z.coerce.date().optional(),
    foundAt: z.coerce.date().optional(),
    proof: z.string().max(500).optional(),
    staffCheck: z.boolean().optional(),
    linked: id.optional(),
    reason: text.optional(),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    point: z.string().trim().max(120).optional(),
    scheduled: z.coerce.date().optional(),
  })
  .strict();
type Input = z.infer<typeof command>;
type Actor = NonNullable<Request["auth"]>;
const unavailable = () => new AppError(404, "This case is unavailable.", "CASE_UNAVAILABLE");
function requireState(valid: unknown, message = "This action is unavailable. Refresh the case."): asserts valid {
  if (!valid) throw new AppError(409, message, "CASE_CONFLICT");
}
const staff = (a: Actor) => a.role === "security" || a.role === "admin";
const participant = (c: Recovery, u: string) => c.poster.equals(u) || c.respondent.equals(u);
export const peer = (c: Recovery, u: string) => String(c.poster.equals(u) ? c.respondent : c.poster);
export const chatScope = (c: Recovery): ChatScope => ({
  university: String(c.university),
  kind: "case",
  conversation: "direct-" + c.id,
});
const refs = (c: Recovery) => [c.report, ...(c.linked ? [c.linked] : [])];
const live = {
  trashedAt: null,
  isSample: { $ne: true },
  status: { $in: ["open", "matched", "claimed"] as const },
};
const reviewer = (c: Recovery, a: Actor) => staff(a) && !participant(c, a.userId) && c.reviewer?.equals(a.userId);
const queue: Recovery["claim"][] = ["pending", "more", "disputed", "approved"];

async function canAccess(c: Recovery, a: Actor, session: mongoose.ClientSession | null = null) {
  if (participant(c, a.userId)) return true;
  return (
    staff(a) &&
    c.outcome === "open" &&
    queue.includes(c.claim) &&
    !(await involvedInRecovery(c.university, refs(c), a.userId, session))
  );
}

export async function readCase(request: Request) {
  const a = request.auth!;
  const c = await Enquiry.findOne({ _id: id.parse(request.params.id), university: a.universityId });
  if (!c || !(await canAccess(c, a))) throw unavailable();
  return c;
}

export async function contactAllowed(c: Recovery) {
  if (c.outcome !== "open" || c.contact === "blocked" || c.claim === "disputed") return false;
  const [deny, users, report] = await Promise.all([
    blocked(String(c.university), String(c.poster), String(c.respondent)),
    User.countDocuments({
      _id: { $in: [c.poster, c.respondent] },
      university: c.university,
      verified: true,
      suspendedAt: null,
    }),
    Report.exists({
      _id: c.report,
      university: c.university,
      ...live,
      $or: [{ handoverClaim: null }, { handoverClaim: c._id }],
    }),
  ]);
  return Boolean(!deny && users === 2 && report);
}

function summary(c: Recovery, a: Actor) {
  const u = a.userId;
  return {
    id: c.id,
    report: String(c.report),
    title: c.title,
    type: c.type,
    updated: c.updatedAt,
    created: c.createdAt,
    mine: c.poster.equals(u),
    staff: !participant(c, u),
    assigned: Boolean(reviewer(c, a)),
    taken: Boolean(c.reviewer),
    reviewSince: staff(a) && !participant(c, u) ? c.reviewSince : undefined,
    claimant: !!c.claimant?.equals(u),
    finder: !!c.finder?.equals(u),
    witness: !!c.witness?.equals(u),
    lead: !!c.witness,
    revision: c.__v,
    claim: c.claim,
    contact: c.contact,
    outcome: c.outcome,
    custody: c.custody,
    point: participant(c, u) || reviewer(c, a) ? c.point : undefined,
    scheduled: participant(c, u) || reviewer(c, a) ? c.scheduled : undefined,
    released: c.released,
    received: c.received,
    completed: c.completedAt,
  };
}

async function present(c: Recovery, a: Actor) {
  const inspect = reviewer(c, a);
  const member = participant(c, a.userId);
  const canContact = member && (await contactAllowed(c));
  const facts = c.evidence.filter((e) => inspect || e.author.equals(a.userId));
  const newest = [...facts].reverse();
  const last = (author?: Types.ObjectId | null) =>
    newest.find(
      (e) => author && e.author.equals(author) && e.source !== "previous report" && (e.detail || e.mark),
    );
  const owner = last(c.claimant),
    finder = last(c.finder);
  const known = facts.map((e) => e.publicFacts).join(" ");
  const shared = c.messages.map((m) => m.body).join(" ");
  const source = [owner, finder].map((e) => (e ? "#" + (facts.indexOf(e) + 1) : "—")).join(" / ");
  const lastSeen = newest.find((e) => e.when && c.claimant?.equals(e.author));
  const noticed = newest.find((e) => e.noticedAt && c.claimant?.equals(e.author));
  const found = newest.find((e) => e.foundAt);
  const retained = c.messages.filter((m) => !m.expiresAt || m.expiresAt > new Date());
  return {
    ...summary(c, a),
    canContact,
    linked: !!c.linked,
    desk: member || inspect ? c.desk : undefined,
    request: member && c.contact === "pending" && canContact ? retained[0]?.body : undefined,
    evidence: facts.map((e, i) => ({
      ref: String(e._id),
      version: i + 1,
      at: e.at,
      detail: e.detail,
      place: e.place,
      when: e.when,
      noticedAt: e.noticedAt,
      foundAt: e.foundAt,
      mark: e.mark,
      party: e.author.equals(c.claimant) ? "Owner" : "Finder",
      hasProof: !!e.proof,
      shared: e.shared,
      source: e.source,
      afterContact: e.afterContact,
      ...(inspect && { publicFacts: e.publicFacts, photoCount: e.publicPhotos.length }),
    })),
    comparison: inspect
      ? compareAccounts(owner?.detail ?? "", finder?.detail ?? "", known, shared, {
          ownerMark: owner?.mark,
          finderMark: finder?.mark,
          shared: !!(owner?.shared || finder?.shared),
          visible: facts.some((e) => e.publicPhotos.length > 0),
          lastSeenAt: lastSeen?.when,
          noticedAt: noticed?.noticedAt,
          foundAt: found?.foundAt,
        }).map((row) => ({
          ...row,
          source: row.field.startsWith("Last seen")
            ? [lastSeen, row.field.endsWith("discovery") ? found : noticed]
                .map((e) => (e ? "#" + (facts.indexOf(e) + 1) : "—"))
                .join(" / ")
            : source,
        }))
      : undefined,
    history: c.history
      .filter((h) => h.action !== "message")
      .map((h) => ({ action: h.action, at: h.at, ...(inspect && { reason: h.reason }) })),
  };
}

export const list = asyncRoute(async (req, res) => {
  const a = req.auth!;
  const review = req.query.review === "true";
  if (review && !staff(a)) throw unavailable();
  const excluded = review ? await reviewExclusions(a.universityId, a.userId) : [];
  const filter = review
    ? {
        $and: [{ report: { $nin: excluded } }, { linked: { $nin: excluded } }],
        claim: { $in: queue },
        outcome: "open" as const,
        poster: { $ne: a.userId },
        respondent: { $ne: a.userId },
      }
    : { $or: [{ poster: a.userId }, { respondent: a.userId }] };
  const rows = await Enquiry.find({
    ...filter,
    university: a.universityId,
    ...(req.query.report && { report: id.parse(req.query.report) }),
  })
    .select("-messages -outbox -history -evidence -codeDigest")
    .sort({ updatedAt: req.query.review === "true" ? 1 : -1 })
    .limit(60);
  const conversations = rows.filter(
    (c) => c.contact === "accepted" && c.outcome === "open" && participant(c, a.userId),
  );
  const reads = conversations.length
    ? await ChatMember.find({
        university: a.universityId,
        user: a.userId,
        kind: "case",
        conversation: { $in: conversations.map((c) => chatScope(c).conversation) },
      })
        .select("conversation readAt")
        .lean()
    : [];
  const lastRead = new Map(reads.map((r) => [r.conversation, r.readAt?.getTime() ?? 0]));
  res.json({
    data: rows.map((c) => ({
      ...summary(c, a),
      unread:
        c.contact === "accepted" &&
        c.outcome === "open" &&
        participant(c, a.userId) &&
        !!c.lastMessageAt &&
        !c.lastSender?.equals(a.userId) &&
        c.lastMessageAt.getTime() > (lastRead.get(chatScope(c).conversation) ?? 0),
    })),
  });
});
export const get = asyncRoute(async (req, res) => {
  const c = await readCase(req);
  res.json({ data: await present(c, req.auth!) });
});
export const download = asyncRoute(async (req, res) => {
  const c = await readCase(req);
  const e = c.evidence.find((row) => String(row._id) === req.params.ref);
  if (!e?.proof || (!e.author.equals(req.auth!.userId) && !reviewer(c, req.auth!))) throw unavailable();
  res.set("Cache-Control", "private, no-store").json({ data: { url: await createDownloadUrl(e.proof, 60) } });
});

function record(c: Recovery, actor: string, input: Input) {
  c.history.push({
    actor: new Types.ObjectId(actor),
    action: input.action,
    command: input.command,
    version: c.history.length + 1,
    reason: input.reason,
    at: new Date(),
  });
}
function digest(c: Recovery, code: string) {
  return createHmac("sha256", env.JWT_SECRET)
    .update("desk/" + c.id + "/" + code)
    .digest("hex");
}

async function apply(c: Recovery, a: Actor, input: Input, session: mongoose.ClientSession | null) {
  const u = a.userId,
    uid = new Types.ObjectId(u);
  const poster = c.poster.equals(u),
    owner = c.claimant?.equals(u),
    finder = c.finder?.equals(u);
  const other = peer(c, u);
  const { action, reason } = input;
  const report = await Report.findOne({ _id: c.report, university: c.university, ...live })
    .select("+handoverClaim +privateDetails +pickupDesk")
    .session(session);
  if (!report || (report.handoverClaim && !report.handoverClaim.equals(c._id))) throw unavailable();
  const member = participant(c, u);
  const notice = (title: string, message: string, kind = "claim") => queueNotice(c, other, title, message, kind);
  const both = (title: string, message: string, kind = "claim") => {
    for (const who of [c.poster, c.respondent]) queueNotice(c, String(who), title, message, kind);
  };
  if (!member && action !== "assign" && !reviewer(c, a)) throw unavailable();
  requireState(c.outcome === "open" && c.history.length < 600);
  const now = new Date();
  const saveEvidence = async (source: string) => {
    requireState(
      c.evidence.filter((e) => e.author.equals(u) && !e.source.includes("report")).length < 10,
      "Please contact staff for further changes.",
    );
    if (input.proof) {
      requireState(isSafeUploadKey(input.proof, "claim-evidence", u));
      const meta = await getObjectMetadata(input.proof);
      requireState(
        meta.contentLength &&
          meta.contentLength <= maxUploadBytes &&
          /^(image\/(jpeg|png|webp)|application\/pdf)$/.test(meta.contentType ?? ""),
      );
    }
    const shared = c.messages.some((m) =>
      [input.detail, input.mark].some((v) => v && m.body.toLowerCase().includes(v.toLowerCase())),
    );
    c.evidence.push({
      author: uid,
      source,
      at: now,
      detail: input.detail,
      mark: input.mark,
      place: input.place,
      when: owner ? input.when : undefined,
      noticedAt: owner ? input.noticedAt : undefined,
      foundAt: finder ? input.foundAt : undefined,
      proof: input.proof,
      publicFacts: [report.title, report.publicDescription, report.location?.label].join(" "),
      publicPhotos: report.imageUrls,
      afterContact: c.messages.length > 0,
      shared,
    });
  };
  record(c, u, input);
  switch (action) {
    case "request": {
      requireState(
        member && !poster && c.contact === "none" && input.message && !input.proof && (await contactAllowed(c)),
      );
      requireState(
        await User.exists({ _id: c.poster, allowRequests: { $ne: false } }),
        "The poster has turned off requests.",
      );
      await checkChatText(input.message, u);
      if (input.possession === "sighting") {
        requireState(c.claim === "none");
        c.witness = uid;
        c.finder = c.type === "found" ? c.poster : undefined;
        c.claimant = c.type === "lost" ? c.poster : undefined;
      } else if (c.type === "lost" && input.possession) {
        requireState(!c.witness);
        c.custody = input.possession;
        if (input.possession === "reported") {
          requireState(input.desk, "Enter the desk name.");
          c.desk = input.desk;
        } else c.custodian = uid;
      }
      if (input.detail) {
        requireState(c.finder?.equals(u) && !c.witness);
        await saveEvidence("observation");
      }
      c.messages.push({
        sender: uid,
        body: input.message,
        createdAt: now,
        expiresAt: new Date(Date.now() + (env.CHAT_RETENTION_DAYS ?? 90) * 86400000),
      });
      c.contact = "pending";
      queueNotice(
        c,
        String(c.poster),
        c.type === "lost" && !c.witness ? "Someone may have found your item" : "New private request",
        "Review request",
      );
      break;
    }
    case "accept":
    case "decline":
      requireState(poster && c.contact === "pending" && (await contactAllowed(c)));
      c.contact = action === "accept" ? "accepted" : "declined";
      notice(
        action === "accept" ? "Private request accepted" : "Request closed",
        action === "accept" ? "Open chat" : "View outcome",
        "chat",
      );
      break;
    case "role":
      requireState(!poster && member && c.witness?.equals(u) && c.claim === "none");
      c.witness = undefined;
      if (c.type === "found") c.claimant = uid;
      else c.finder = uid;
      notice("Participation changed", "View case");
      break;
    case "claim": {
      requireState(owner && c.finder && !c.witness && ["none", "more"].includes(c.claim));
      requireState(
        input.staffCheck ||
          input.proof ||
          ((input.detail?.length ?? 0) >= 10 && !/^i am (the )?owner[. !]*$/i.test(input.detail!)),
        "Add an independent detail, attach proof or request a staff check.",
      );
      if (input.linked && !c.linked) {
        requireState(
          c.type === "found" &&
            (await Report.exists({
              _id: input.linked,
              ...live,
              university: c.university,
              reporter: u,
              type: "lost",
              handoverClaim: null,
            }).session(session)),
        );
        c.linked = new Types.ObjectId(input.linked);
        const match = await Match.findOne({
          university: c.university,
          lostReport: c.linked,
          foundReport: c.report,
        }).session(session);
        if (match) c.match = match._id;
      }
      if (c.claim === "none") {
        const parties = { claimant: uid, finder: c.finder };
        requireState(
          !(await activeMatchedClaim(c.university, refs(c), session, parties)) &&
            !(await activeDirectClaim(c.university, refs(c), parties).session(session)),
          "You already have a claim for this item. Open it in Activity.",
        );
      }
      await saveEvidence(input.staffCheck ? "staff check" : "claim");
      // Serialize submission with edits, closure, competing approval and linked
      // report changes in the same Atlas transaction as the evidence.
      const guarded = await Report.updateMany(
        { _id: { $in: refs(c) }, university: c.university, ...live, handoverClaim: null },
        { $inc: { editRevision: 1 } },
        { session: session ?? undefined },
      );
      requireState(guarded.matchedCount === refs(c).length, "A linked report changed. Refresh before submitting.");
      c.claim = "pending";
      c.reviewSince = now;
      queueNotice(c, u, "Claim submitted", "Track case");
      notice("A claim is under review", "View case");
      if (c.reviewer) queueNotice(c, String(c.reviewer), "Claim updated", "Review update");
      break;
    }
    case "observation":
      requireState(finder && c.claim !== "approved" && (input.detail || input.proof));
      await saveEvidence("observation");
      if (c.reviewer) queueNotice(c, String(c.reviewer), "Private observation added", "Review update");
      break;
    case "custody":
      requireState(finder && c.custody !== "desk" && c.claim !== "approved");
      if (input.desk) {
        c.desk = input.desk;
        c.custody = "reported";
        c.custodian = undefined;
      } else {
        c.custody = "held";
        c.custodian = uid;
      }
      notice("Custody updated", "View case");
      break;
    case "wrong":
    case "withdraw":
      requireState(member && !c.released && !c.received && c.claim !== "approved" && !report.handoverClaim);
      requireState(c.claim === "none" || (action === "withdraw" && owner && c.claim !== "disputed"));
      c.outcome = action === "wrong" ? "wrong" : "withdrawn";
      c.reviewSince = undefined;
      notice("Enquiry closed", "View outcome");
      break;
    case "block":
      requireState(member);
      await ContactBlock.updateOne(
        { university: c.university, actor: u, target: other },
        { $setOnInsert: { actor: u, target: other } },
        { upsert: true, session: session ?? undefined },
      );
      c.contact = "blocked";
      c.blockedBy = uid;
      break;
    case "appeal":
    case "dispute":
    case "report":
      requireState(member && c.claim !== "disputed" && (action !== "appeal" || (owner && c.claim === "rejected")));
      c.claim = "disputed";
      c.reviewSince = now;
      c.reminderAt = undefined;
      c.codeDigest = undefined;
      c.codeUntil = undefined;
      c.reviewer = undefined;
      notice("Staff review requested", "View case");
      break;
    case "assign":
      requireState(staff(a) && !member && !c.reviewer && queue.includes(c.claim));
      c.reviewer = uid;
      break;
    case "more":
    case "reject":
    case "release": {
      requireState(reviewer(c, a) && reason && reason.length >= 5);
      requireState((!c.released && !c.received) || (action === "release" && c.claim === "disputed"));
      // A partial receipt requires an explicit, audited staff reset after a dispute.
      if (c.released || c.received) {
        c.custody = "unknown";
        c.custodian = undefined;
        c.desk = undefined;
      }
      c.released = undefined;
      c.received = undefined;
      requireState(action === "release" ? !!report.handoverClaim : ["pending", "disputed"].includes(c.claim));
      await Report.updateMany(
        { _id: { $in: refs(c) }, university: c.university, handoverClaim: c._id },
        { $unset: { handoverClaim: 1 }, $set: { status: "open" } },
        { session: session ?? undefined },
      );
      c.codeDigest = undefined;
      c.codeUntil = undefined;
      c.scheduled = undefined;
      c.point = undefined;
      c.claim = action === "reject" ? "rejected" : action === "more" ? "more" : "pending";
      c.reviewSince = action === "release" ? now : undefined;
      c.reminderAt = undefined;
      if (c.claimant)
        queueNotice(
          c,
          String(c.claimant),
          action === "more"
            ? "Please add another detail that was not visible in the post."
            : action === "reject"
              ? "Claim declined"
              : "Review reopened",
          action === "more" ? "Add evidence" : "View outcome",
        );
      if (c.finder) queueNotice(c, String(c.finder), "Review updated", "View case");
      break;
    }
    case "intake":
      requireState(reviewer(c, a) && c.custody !== "desk" && input.desk && reason && !c.released && !c.received);
      c.custody = "desk";
      c.desk = input.desk;
      c.custodian = uid;
      both("Desk receipt confirmed", "View case");
      break;
    case "schedule":
    case "approve": {
      requireState(
        reviewer(c, a) &&
          !c.witness &&
          c.evidence.some((e) => e.source === "claim" || e.source === "staff check") &&
          c.finder &&
          c.claimant &&
          reason &&
          reason.length >= 5 &&
          !c.released &&
          !c.received,
      );
      requireState(action === "approve" ? ["pending", "disputed"].includes(c.claim) : c.claim === "approved");
      requireState(
        c.custodian && (c.custody === "desk" || c.custody === "held"),
        "Confirm physical custody before approval.",
      );
      requireState(
        input.point && input.scheduled && input.scheduled > now,
        "Choose a public collection point and future time.",
      );
      if (action === "approve") {
        const competing = await Enquiry.exists({
          _id: { $ne: c._id },
          university: c.university,
          outcome: "open",
          $or: [{ report: { $in: refs(c) } }, { linked: { $in: refs(c) } }],
          claim: { $in: ["pending", "approved", "disputed", "more"] },
        }).session(session);
        requireState(
          !competing && !(await activeMatchedClaim(c.university, refs(c), session)),
          "Resolve other active claims before authorising collection.",
        );
        const lock = await Report.updateMany(
          {
            _id: { $in: refs(c) },
            university: c.university,
            ...live,
            $or: [{ handoverClaim: null }, { handoverClaim: c._id }],
          },
          { $set: { handoverClaim: c._id, status: "claimed" } },
          { session: session ?? undefined },
        );
        requireState(lock.matchedCount === refs(c).length, "Another handover has reserved this item.");
      }
      c.claim = "approved";
      c.point = input.point;
      c.scheduled = input.scheduled;
      c.reviewSince = undefined;
      // A short-notice appointment already delivers the schedule alert.
      const reminderAt = new Date(input.scheduled.getTime() - 30 * 60000);
      c.reminderAt = reminderAt > now ? reminderAt : undefined;
      c.codeDigest = undefined;
      c.codeUntil = undefined;
      c.failures = 0;
      both("Collection arranged", "View collection", "handover");
      break;
    }
    case "code":
    case "collect":
    case "handed":
    case "received": {
      requireState(
        c.claim === "approved" &&
          report.handoverClaim?.equals(c._id) &&
          c.scheduled &&
          c.scheduled.getTime() + 86400000 > now.getTime(),
        "Ask staff to check the collection schedule.",
      );
      if (action === "code" || action === "collect") {
        requireState(
          c.scheduled.getTime() <= now.getTime() + 15 * 60000,
          "Desk collection opens 15 minutes before your appointment.",
        );
        requireState(c.custody === "desk" && c.failures < 5, "Ask staff to reschedule collection.");
        if (action === "code") {
          requireState(owner);
          const pin = String(randomInt(100000, 1000000));
          c.codeDigest = digest(c, pin);
          c.codeUntil = new Date(now.getTime() + 600000);
          return { pin };
        }
        requireState(
          reviewer(c, a) && input.code && c.codeUntil && c.codeUntil > now && c.codeDigest,
          "Request a current pickup code.",
        );
        if (digest(c, input.code) !== c.codeDigest) {
          c.failures++;
          c.history.at(-1)!.invalidCode = true;
          return { invalid: true };
        }
        c.codeDigest = undefined;
        c.codeUntil = undefined;
        c.received = now;
        c.released = now;
      } else {
        requireState(c.custody === "held" && member);
        if (action === "handed") {
          requireState(finder && !c.released);
          c.released = now;
        } else {
          requireState(owner && !c.received);
          c.received = now;
        }
      }
      c.reminderAt = undefined;
      if (c.received && c.released) {
        c.outcome = "returned";
        c.completedAt = now;
        if (c.linked && !c.match) {
          const later = await Match.findOne({
            university: c.university,
            lostReport: c.linked,
            foundReport: c.report,
          })
            .select("_id")
            .session(session);
          if (later) c.match = later._id;
        }
        const done = await Report.updateMany(
          { _id: { $in: refs(c) }, university: c.university, handoverClaim: c._id },
          { $set: { status: "returned" } },
          { session: session ?? undefined },
        );
        requireState(done.matchedCount === refs(c).length);
        await Enquiry.updateMany(
          {
            _id: { $ne: c._id },
            university: c.university,
            outcome: "open",
            $or: [{ report: { $in: refs(c) } }, { linked: { $in: refs(c) } }],
          },
          { $set: { outcome: "closed" }, $inc: { __v: 1 } },
          { session: session ?? undefined },
        );
        both("Return confirmed", "View receipt", "handover");
      } else notice("One confirmation outstanding", "Confirm or report a problem", "handover");
      break;
    }
  }
  return {};
}

// Atlas commits linked report locks, evidence, event history and the durable
// notification work together. Disposable standalone fixtures use version checks.
export const mutate = asyncRoute(async (req, res) => {
  const a = req.auth!;
  const input = command.parse(req.body);
  const execute = async (session: mongoose.ClientSession | null) => {
    const creating = !!req.params.report;
    let c: Recovery | null;
    if (creating) {
      const report = await Report.findOne({
        _id: id.parse(req.params.report),
        university: a.universityId,
        ...live,
        handoverClaim: null,
      })
        .select("+privateDetails +pickupDesk +verificationHistory")
        .session(session);
      if (!report || report.reporter.equals(a.userId)) throw unavailable();
      requireState(input.action === "request" || (input.action === "claim" && report.type === "found"));
      const key = { report: report._id, respondent: a.userId, university: a.universityId };
      c = await Enquiry.findOne(key).session(session);
      if (!c) {
        if (
          staff(a) &&
          (await Enquiry.exists({
            university: a.universityId,
            reviewer: a.userId,
            $or: [{ report: report._id }, { linked: report._id }],
          }).session(session))
        )
          throw unavailable();
        const lost = report.type === "lost";
        c = new Enquiry({
          ...key,
          poster: report.reporter,
          title: report.title,
          type: report.type,
          claimant: lost ? report.reporter : a.userId,
          finder: lost ? a.userId : report.reporter,
          ...(report.pickupDesk && {
            desk: report.pickupDesk.location,
            custody: "desk",
            custodian: report.reporter,
          }),
        });
        for (const version of report.verificationHistory ?? []) {
          c.evidence.push({
            author: report.reporter,
            detail: version.detail,
            source: "previous report",
            at: version.savedAt ?? report.createdAt,
            publicFacts: version.facts,
            publicPhotos: version.photos,
            afterContact: false,
          });
        }
        if (report.privateDetails || report.happenedAt)
          c.evidence.push({
            author: report.reporter,
            detail: report.privateDetails,
            when: lost ? report.happenedAt : undefined,
            foundAt: lost ? undefined : report.happenedAt,
            source: "report",
            at: report.updatedAt,
            publicFacts: [report.title, report.publicDescription, report.location?.label].join(" "),
            publicPhotos: report.imageUrls,
            afterContact: false,
          });
      } else if (
        (input.action === "request" && c.contact !== "none") ||
        (input.action === "claim" && c.claim !== "none")
      )
        return { c };
    } else {
      c = await Enquiry.findOne({ _id: id.parse(req.params.id), university: a.universityId }).session(session);
      if (!c || !(await canAccess(c, a, session))) throw unavailable();
      const previous = c.history.find((h) => h.command === input.command && h.actor.equals(a.userId));
      if (previous) {
        requireState(previous.action === input.action);
        return { c, invalid: previous.invalidCode };
      }
      requireState(input.revision === c.__v, "This case changed. Refresh to see the latest update.");
    }
    const result = await apply(c, a, input, session);
    await c.save({ session: session ?? undefined });
    return { c, ...result };
  };
  const run = () => recoveryTransaction(execute);
  const result = await run().catch(async (error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === 11000 && req.params.report)
      return run();
    if (error instanceof mongoose.Error.VersionError)
      throw new AppError(409, "Refresh this case before trying again.", "CASE_CONFLICT");
    throw error;
  });
  const { c } = result;
  notifyChat(chatScope(c));
  await flushNotices({ _id: c._id }).catch(() => undefined);
  if ("invalid" in result && result.invalid)
    throw new AppError(422, "The collection code was not accepted.", "INVALID_CODE");
  res.json({ data: await present(c, a), ...("pin" in result && { pin: result.pin }) });
});

export const preferences = asyncRoute(async (req, res) => {
  const user = await User.findById(req.auth!.userId).select("allowRequests").orFail();
  if (req.method === "PATCH") {
    const input = z.object({ allowRequests: z.boolean() }).strict().parse(req.body);
    await User.updateOne({ _id: user._id, university: req.auth!.universityId }, { $set: input });
    user.allowRequests = input.allowRequests;
  }
  res.set("Cache-Control", "private, no-store").json({ data: { allowRequests: user.allowRequests !== false } });
});
