import { Schema, model, type InferSchemaType, Types } from "mongoose";

const evidenceVersionSchema = new Schema(
  {
    privateDetail: { type: String, required: true, trim: true },
    proofUrls: [{ type: String, trim: true }],
    proofKeys: [{ type: String, trim: true }],
    previousAssessment: { type: Schema.Types.Mixed },
    submittedAt: { type: Date, required: true },
  },
  { _id: false },
);

const claimSchema = new Schema(
  {
    match: { type: Types.ObjectId, ref: "Match", required: true, index: true },
    claimant: { type: Types.ObjectId, ref: "User", required: true, index: true },
    privateDetail: { type: String, required: true, trim: true, select: false },
    proofUrls: [{ type: String, trim: true, select: false }],
    proofKeys: [{ type: String, trim: true, select: false }],
    assessment: {
      type: new Schema({
        version: String, clueAgreement: String, detailAgrees: Boolean, markAgrees: Boolean,
        categoryAgreement: Boolean, hasAttachment: Boolean, privateMark: String,
      }, { _id: false }),
      select: false,
    },
    evidenceHistory: { type: [evidenceVersionSchema], default: [], select: false },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "more_evidence"],
      default: "pending",
      index: true,
    },
    reviewer: { type: Types.ObjectId, ref: "User", default: null },
    reviewNote: { type: String, trim: true, select: false },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

claimSchema.index({ match: 1, claimant: 1 }, { unique: true });
claimSchema.index({ match: 1, status: 1, createdAt: 1 });
claimSchema.index({ claimant: 1, createdAt: -1 });

export type ClaimDocument = InferSchemaType<typeof claimSchema>;
export const Claim = model("Claim", claimSchema);
