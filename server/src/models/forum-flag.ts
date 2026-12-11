import { Schema, model, type InferSchemaType, Types } from "mongoose";

export const forumFlagReasons = ["spam", "harassment", "personal_information", "unsafe", "other"] as const;

const forumFlagSchema = new Schema(
  {
    university: { type: Types.ObjectId, ref: "University", index: true },
    targetType: { type: String, enum: ["thread", "reply", "status", "room_message"], required: true },
    targetId: { type: Types.ObjectId, required: true, index: true },
    reporter: { type: Types.ObjectId, ref: "User", required: true, index: true },
    reason: { type: String, enum: forumFlagReasons, required: true },
    details: { type: String, trim: true, maxlength: 500, select: false },
    status: { type: String, enum: ["open", "resolved", "dismissed"], default: "open", index: true },
    reviewer: { type: Types.ObjectId, ref: "User", default: null },
    reviewNote: { type: String, trim: true, maxlength: 500, select: false },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

forumFlagSchema.index({ reporter: 1, targetType: 1, targetId: 1 }, { unique: true });
forumFlagSchema.index({ status: 1, createdAt: 1 });

export type ForumFlagDocument = InferSchemaType<typeof forumFlagSchema>;
export const ForumFlag = model("ForumFlag", forumFlagSchema);
