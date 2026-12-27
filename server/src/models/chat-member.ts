import { Schema, model, Types } from "mongoose";
import { defaultChatPreferences } from "../config/chat.js";

const scopeFields = {
  university: { type: Types.ObjectId, ref: "University", required: true },
  kind: { type: String, enum: ["case", "room"], required: true },
  conversation: { type: String, required: true },
  user: { type: Types.ObjectId, ref: "User", required: true },
};

const memberIndex = { university: 1, kind: 1, conversation: 1, user: 1 } as const;
const chatMemberSchema = new Schema({
  ...scopeFields,
  hiddenMessages: [Schema.Types.ObjectId], savedMessages: [Schema.Types.ObjectId],
  typing: { type: Boolean, default: defaultChatPreferences.typing },
  readReceipts: { type: Boolean, default: defaultChatPreferences.readReceipts },
  shareProfile: { type: Boolean, default: defaultChatPreferences.shareProfile },
  muted: { type: Boolean, default: defaultChatPreferences.muted },
  readAt: Date,
  readMessage: Types.ObjectId,
}, { timestamps: true });
chatMemberSchema.index(memberIndex, { unique: true });
chatMemberSchema.index({ university: 1, user: 1 });

const chatTypingSchema = new Schema({
  ...scopeFields,
  expiresAt: { type: Date, required: true, expires: 0 },
});
chatTypingSchema.index(memberIndex, { unique: true });
chatTypingSchema.index({ university: 1, user: 1 });

export const ChatMember = model("ChatMember", chatMemberSchema);
export const ChatTyping = model("ChatTyping", chatTypingSchema);
