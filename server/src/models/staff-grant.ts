import { Schema, model, Types } from "mongoose";

const schema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  email: { type: String, lowercase: true, trim: true, required: true },
  issuer: { type: Types.ObjectId, ref: "User", required: true },
  account: { type: Types.ObjectId, ref: "User" },
  role: { type: String, enum: ["owner", "admin", "security"], required: true },
  state: { type: String, enum: ["sending", "pending", "active", "failed", "revoked"], required: true },
  version: { type: Number, required: true },
  sentAt: { type: Date, required: true },
  inviteExpiresAt: Date,
  accessUntil: Date,
  inviteHash: { type: String, select: false },
  factor: { type: String, select: false },
  lastStep: { type: Number, select: false },
  recoveryHashes: { type: [String], select: false, default: undefined },
}, { timestamps: true });

schema.index({ university: 1, email: 1 }, { unique: true });
schema.index({ university: 1, issuer: 1, updatedAt: -1, _id: -1 });
export const StaffGrant = model("StaffGrant", schema);
export type Grant = InstanceType<typeof StaffGrant>;
