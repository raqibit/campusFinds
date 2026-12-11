import { Schema, model, type InferSchemaType, Types } from "mongoose";

const forumReplySchema = new Schema(
  {
    thread: { type: Types.ObjectId, ref: "ForumThread", required: true, index: true },
    author: { type: Types.ObjectId, ref: "User", required: true, index: true },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 },
    status: { type: String, enum: ["visible", "hidden"], default: "visible", index: true },
  },
  { timestamps: true },
);

forumReplySchema.index({ thread: 1, status: 1, createdAt: 1 });

export type ForumReplyDocument = InferSchemaType<typeof forumReplySchema>;
export const ForumReply = model("ForumReply", forumReplySchema);
