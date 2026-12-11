import { Schema, model, type InferSchemaType, Types } from "mongoose";

const handoverSchema = new Schema(
  {
    claim: { type: Types.ObjectId, ref: "Claim", required: true, unique: true },
    foundReport: { type: Types.ObjectId, ref: "Report", unique: true, sparse: true },
    handoverPoint: { type: String, required: true, trim: true },
    scheduledFor: { type: Date, required: true },
    finderConfirmedAt: { type: Date, default: null },
    ownerConfirmedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    auditCode: { type: String, required: true, unique: true },
    pickupHours: String,
    pickupReceivedAt: Date,
    pickupCodeHash: { type: String, select: false },
    pickupCodeExpiresAt: { type: Date, select: false },
    pickupAttempts: { type: Number, select: false },
    pickupCollectedBy: { type: Types.ObjectId, ref: "User", select: false },
    pickupFinalizationPending: { type: Boolean, select: false },
  },
  { timestamps: true },
);
handoverSchema.index({ pickupFinalizationPending: 1, _id: 1 }, { partialFilterExpression: { pickupFinalizationPending: true } });

export type HandoverDocument = InferSchemaType<typeof handoverSchema>;
export const Handover = model("Handover", handoverSchema);
