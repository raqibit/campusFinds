import { Schema, Types, model, type HydratedDocument, type InferSchemaType } from "mongoose";

const user = { type: Types.ObjectId, ref: "User", required: true } as const;
const evidence = new Schema({
  author: user,
  detail: String,
  mark: String,
  place: String,
  when: Date,
  noticedAt: Date,
  foundAt: Date,
  proof: String,
  source: { type: String, required: true },
  publicFacts: String,
  publicPhotos: [String],
  afterContact: Boolean,
  shared: Boolean,
  at: { type: Date, required: true },
});
const message = new Schema({
  sender: user,
  body: { type: String, required: true },
  clientMessageId: String,
  createdAt: { type: Date, required: true },
  expiresAt: Date,
});
const event = new Schema({
  actor: user,
  action: { type: String, required: true },
  at: { type: Date, required: true },
  reason: String,
  command: String,
  invalidCode: Boolean,
  version: Number,
});
const notice = new Schema({
  user,
  kind: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  dedupeKey: { type: String, required: true },
});

// Case state and pending notices share a single optimistic write. The public
// report and any genuine match keep their original identities.
const enquiry = new Schema(
  {
    university: { type: Types.ObjectId, ref: "University", required: true },
    report: { type: Types.ObjectId, ref: "Report", required: true },
    linked: { type: Types.ObjectId, ref: "Report" },
    match: { type: Types.ObjectId, ref: "Match" },
    poster: user,
    respondent: user,
    claimant: Types.ObjectId,
    finder: Types.ObjectId,
    witness: Types.ObjectId,
    reviewer: Types.ObjectId,
    custodian: Types.ObjectId,
    blockedBy: Types.ObjectId,
    title: { type: String, required: true },
    type: { type: String, required: true },
    custody: { type: String, enum: ["unknown", "held", "reported", "desk"], default: "unknown" },
    desk: String,
    contact: { type: String, enum: ["none", "pending", "accepted", "declined", "blocked"], default: "none" },
    claim: {
      type: String,
      enum: ["none", "pending", "more", "rejected", "disputed", "approved"],
      default: "none",
    },
    outcome: { type: String, enum: ["open", "withdrawn", "wrong", "closed", "returned"], default: "open" },
    point: String,
    scheduled: Date,
    reminderAt: Date,
    reviewSince: Date,
    released: Date,
    received: Date,
    completedAt: Date,
    codeDigest: String,
    codeUntil: Date,
    failures: { type: Number, default: 0 },
    history: [event],
    evidence: [evidence],
    messages: [message],
    lastSender: Types.ObjectId,
    lastMessageAt: Date,
    outbox: [notice],
  },
  { timestamps: true, optimisticConcurrency: true },
);

enquiry.index({ report: 1, respondent: 1 }, { unique: true });
enquiry.index({ university: 1, poster: 1, updatedAt: -1 });
enquiry.index({ university: 1, respondent: 1, updatedAt: -1 });
enquiry.index({ university: 1, claim: 1, outcome: 1, updatedAt: 1 });
enquiry.index({ linked: 1, outcome: 1 });
enquiry.index({ "evidence.proof": 1 }, { sparse: true });
enquiry.index({ "outbox.user": 1 }, { sparse: true });
enquiry.index({ reminderAt: 1 }, { sparse: true });
export type Recovery = HydratedDocument<InferSchemaType<typeof enquiry>>;
export const Enquiry = model("Enquiry", enquiry);

const block = new Schema(
  { university: { type: Types.ObjectId, required: true }, actor: user, target: user },
  { timestamps: true },
);
block.index({ university: 1, actor: 1, target: 1 }, { unique: true });
export const ContactBlock = model("ContactBlock", block);
export function blocked(university: string, actor: string, target: string) {
  return ContactBlock.exists({
    university,
    $or: [
      { actor, target },
      { actor: target, target: actor },
    ],
  });
}

export async function blockedMembers(university: string, viewer: string) {
  const rows = await ContactBlock.find({ university, $or: [{ actor: viewer }, { target: viewer }] })
    .select("actor target")
    .lean();
  return rows.map((row) => (row.actor.equals(viewer) ? row.target : row.actor));
}
