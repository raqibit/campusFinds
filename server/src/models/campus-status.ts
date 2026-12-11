import { model, Schema, Types } from "mongoose";
import { statusReactions, statusTextLimit, statusTones } from "../config/campus-status.js";

const statusSchema = new Schema({
  university: { type: Types.ObjectId, ref: "University", required: true },
  author: { type: Types.ObjectId, ref: "User", required: true },
  body: { type: String, trim: true, maxlength: statusTextLimit, default: "" },
  tone: { type: String, enum: statusTones, required: true },
  imageKey: { type: String, select: false },
  studyGroup: { type: Types.ObjectId, ref: "StudyGroup" },
  hiddenAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true });

statusSchema.index({ university: 1, hiddenAt: 1, createdAt: -1, _id: -1 });
statusSchema.index({ imageKey: 1 }, { sparse: true });

const reactionSchema = new Schema({
  status: { type: Types.ObjectId, ref: "CampusStatus", required: true },
  member: { type: Types.ObjectId, ref: "User", required: true },
  reaction: { type: String, enum: statusReactions, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { timestamps: true });

reactionSchema.index({ status: 1, member: 1 }, { unique: true });
reactionSchema.index({ status: 1, updatedAt: -1, _id: -1 });

export const CampusStatus = model("CampusStatus", statusSchema);
export const CampusStatusReaction = model("CampusStatusReaction", reactionSchema);
