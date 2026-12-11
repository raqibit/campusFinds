import { Schema, model, type InferSchemaType, Types } from "mongoose";

const forumThreadSchema = new Schema(
  {
    university: { type: Types.ObjectId, ref: "University", index: true },
    topic: { type: Types.ObjectId, ref: "ForumTopic", required: true, index: true },
    author: { type: Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true, minlength: 5, maxlength: 120 },
    body: { type: String, required: true, trim: true, minlength: 10, maxlength: 3000 },
    status: { type: String, enum: ["open", "locked", "hidden"], default: "open", index: true },
    replyCount: { type: Number, min: 0, default: 0 },
    lastActivityAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true },
);

forumThreadSchema.index({ topic: 1, status: 1, lastActivityAt: -1 });

export type ForumThreadDocument = InferSchemaType<typeof forumThreadSchema>;
export const ForumThread = model("ForumThread", forumThreadSchema);
