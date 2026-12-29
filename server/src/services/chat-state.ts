import { createHmac } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Response } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { defaultChatPreferences, type ChatPreferences } from "../config/chat.js";
import { env } from "../config/env.js";
import { AppError } from "../lib/errors.js";
import { ChatMember, ChatTyping } from "../models/chat-member.js";
import { sharedCampusProfiles, User } from "../models/user.js";

export interface ChatScope {
  university: string;
  kind: "case" | "room";
  conversation: string;
}

interface MessagePosition { _id: Types.ObjectId; createdAt: Date }
interface Message extends MessagePosition { sender: Types.ObjectId; body: string }
const updates = new EventEmitter().setMaxListeners(0);
const streamCounts = new Map<string, number>();
const typingDuration = 7000;

const positionId = z.string().regex(/^[a-f\d]{24}$/i);
export const chatHistorySchema = z.object({
  afterId: positionId.optional(),
  after: z.string().datetime().optional(),
  beforeId: positionId.optional(),
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).refine(query => !(query.before && query.after) && (!query.beforeId || query.before) && (!query.afterId || query.after));

export const chatMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  clientMessageId: z.string().trim().min(8).max(64).optional(),
});

export async function checkChatText(body: string, userId: string) {
  if (/(?:\+?\d[\d\s().-]{7,}\d)/.test(body) || /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(body)) {
    throw new AppError(422, "Keep phone numbers and email addresses out of chat.", "CONTACT_DETAILS_BLOCKED");
  }
  const account = await User.findById(userId).select("matricNumber").lean();
  const matric = account?.matricNumber;
  if (matric) {
    const escaped = matric.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const matricPattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "iu");
    if (matricPattern.test(body)) throw new AppError(422, "Keep your matric number on your Campus Card.", "CONTACT_DETAILS_BLOCKED");
  }
}

export function parseMessageId(input: unknown) {
  return positionId.parse(input);
}

export const chatPreferencesSchema = z.object({
  typing: z.boolean(),
  readReceipts: z.boolean(),
  shareProfile: z.boolean(),
  muted: z.boolean(),
}).partial().strict();

export function chatHistoryFilter(query: z.infer<typeof chatHistorySchema>) {
  const limit = query.after ?? query.before;
  const id = query.afterId ?? query.beforeId;
  const direction = query.after ? "$gt" : "$lt";
  if (!limit) return {};
  const time = new Date(limit);
  if (!id) return { createdAt: { [direction]: time } };
  return { $or: [{ createdAt: { [direction]: time } }, { createdAt: time, _id: { [direction]: new Types.ObjectId(id) } }] };
}

function updateKey(scope: ChatScope) {
  return `${scope.university}:${scope.kind}:${scope.conversation}`;
}

export function notifyChat(scope: ChatScope) {
  updates.emit(updateKey(scope));
}

export function openChatStream(scope: ChatScope, userId: string, response: Response) {
  // A tab can leave while the room or case permissions are still resolving.
  // Its close event may already have fired, so do not reserve a stream or timer.
  if (response.destroyed || response.closed || response.writableEnded) return;
  const current = streamCounts.get(userId) ?? 0;
  if (current >= 8) throw new AppError(429, "Close a chat tab to reconnect live updates.", "CHAT_STREAM_LIMIT");
  streamCounts.set(userId, current + 1);
  response.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" });
  response.flushHeaders();
  const key = updateKey(scope);
  // Refresh signals carry no message or participant data. Each read checks access.
  const wake = () => response.write("data: refresh\n\n");
  wake();
  updates.on(key, wake);
  // SSE comments keep proxies alive without triggering database reads on idle clients.
  const heartbeat = setInterval(() => response.write(": keepalive\n\n"), 15_000);
  const expiry = setTimeout(() => response.end(), 60000);
  response.once("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    updates.off(key, wake);
    const remaining = (streamCounts.get(userId) ?? 1) - 1;
    if (remaining) streamCounts.set(userId, remaining);
    else streamCounts.delete(userId);
  });
}

function preferencesOf(member?: Partial<ChatPreferences> | null): ChatPreferences {
  return {
    typing: member?.typing ?? defaultChatPreferences.typing,
    readReceipts: member?.readReceipts ?? defaultChatPreferences.readReceipts,
    shareProfile: member?.shareProfile ?? defaultChatPreferences.shareProfile,
    muted: member?.muted ?? defaultChatPreferences.muted,
  };
}

function position(member?: { readAt?: Date | null; readMessage?: Types.ObjectId | null } | null) {
  return member?.readAt && member.readMessage ? { createdAt: member.readAt, _id: member.readMessage } : null;
}

export async function chatState(scope: ChatScope, userId: string, peerId?: string) {
  const [members, typing] = await Promise.all([
    ChatMember.find({ ...scope, user: { $in: peerId ? [userId, peerId] : [userId] } }).lean(),
    ChatTyping.find({ ...scope, user: peerId || { $ne: userId }, expiresAt: { $gt: new Date() } }).select("_id").limit(99).lean(),
  ]);
  const own = members.find(member => String(member.user) === userId);
  const peer = peerId && members.find(member => String(member.user) === peerId);
  return {
    preferences: preferencesOf(own),
    typingCount: typing.length,
    readThrough: position(own),
    delivered: own?.readReceipts && peer && peer.readReceipts && peer.deliveredAt && peer.deliveredMessage
      ? { createdAt: peer.deliveredAt, _id: peer.deliveredMessage } : null,
    seen: own?.readReceipts && peer && peer.readReceipts ? position(peer) : null,
  };
}

export async function saveChatPreferences(scope: ChatScope, userId: string, changes: Partial<ChatPreferences>) {
  const member = await ChatMember.findOneAndUpdate({ ...scope, user: userId }, { $set: changes }, { upsert: true, returnDocument: "after" }).lean();
  if (!member.typing) await ChatTyping.deleteOne({ ...scope, user: userId });
  notifyChat(scope);
  return preferencesOf(member);
}

export async function clearChatTyping(scope: ChatScope, userId: string) {
  const removed = await ChatTyping.deleteOne({ ...scope, user: userId });
  if (removed.deletedCount) notifyChat(scope);
}

export async function setChatTyping(scope: ChatScope, userId: string, active: boolean) {
  if (!active) {
    await clearChatTyping(scope, userId);
    return;
  }
  const filter = { ...scope, user: userId };
  if (await ChatMember.exists({ ...filter, typing: false })) return;
  await ChatTyping.updateOne(filter, { $set: { expiresAt: new Date(Date.now() + typingDuration) } }, { upsert: true });
  // A settings change can race with a typing update from another browser tab.
  if (await ChatMember.exists({ ...filter, typing: false })) await clearChatTyping(scope, userId);
  notifyChat(scope);
}

export async function markChatRead(scope: ChatScope, userId: string, message: MessagePosition, deliveredOnly = false) {
  const at = deliveredOnly ? "deliveredAt" : "readAt";
  const id = deliveredOnly ? "deliveredMessage" : "readMessage";
  const cursor = { [at]: message.createdAt, [id]: message._id };
  const member = { ...scope, user: userId };
  const inserted = await ChatMember.updateOne(member, { $setOnInsert: cursor }, { upsert: true });
  if (inserted.upsertedCount) {
    notifyChat(scope);
    return;
  }
  const advanced = await ChatMember.updateOne({ ...member, $or: [
    { [at]: null },
    { [at]: { $lt: message.createdAt } },
    { [at]: message.createdAt, [id]: { $lt: message._id } },
  ] }, { $set: cursor });
  if (advanced.modifiedCount) notifyChat(scope);
}

export async function chatMessagesForViewer(scope: ChatScope, messages: Message[], viewer: string, role: (sender: string) => string) {
  const senders = [...new Set(messages.map(message => String(message.sender)))];
  const shared = senders.length ? await ChatMember.find({ ...scope, user: { $in: senders }, shareProfile: true }).distinct("user") : [];
  const profiles = shared.length ? await User.find({ ...sharedCampusProfiles(scope.university), _id: { $in: shared } }).select("fullName").lean() : [];
  const profileNames = new Map(profiles.map(profile => [String(profile._id), profile.fullName]));
  return messages.map(message => {
    const id = String(message.sender);
    const fullName = profileNames.get(id);
    return {
      _id: message._id, body: message.body, createdAt: message.createdAt, mine: id === viewer,
      sender: {
        label: fullName || role(id),
        ...(fullName && { profileId: id }),
      },
    };
  });
}

export function roomMemberLabel(scope: ChatScope, sender: string) {
  const suffix = createHmac("sha256", env.JWT_SECRET).update(`${updateKey(scope)}:${sender}`).digest("hex").slice(0, 5).toUpperCase();
  return "Member " + suffix;
}
