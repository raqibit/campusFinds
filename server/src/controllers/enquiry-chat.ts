import type { Request } from "express";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { env } from "../config/env.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Enquiry, type Recovery } from "../models/enquiry.js";
import { ChatMember } from "../models/chat-member.js";
import { chatScope, contactAllowed, peer, readCase } from "./enquiries.js";
import {
  chatHistorySchema,
  chatMessageSchema,
  chatMessagesForViewer,
  chatState,
  checkChatText,
  notifyChat,
} from "../services/chat-state.js";
import { flushNotices, queueNotice } from "../services/enquiry-notices.js";
import { makeChatControls } from "./chat-controls.js";

async function resolve(req: Request) {
  const c = await readCase(req);
  const user = req.auth!.userId;
  if (
    (!c.poster.equals(user) && !c.respondent.equals(user)) ||
    c.contact !== "accepted" ||
    !(await contactAllowed(c))
  ) {
    throw new AppError(403, "This private conversation is unavailable.", "CONTACT_REQUIRED");
  }
  return { c, user, scope: chatScope(c), other: peer(c, user) };
}
export const controls = makeChatControls(
  async (req) => (await resolve(req)).scope,
  async (scope, id) => {
    const row = await Enquiry.findOne({ _id: scope.conversation.slice(7), university: scope.university })
      .select("messages")
      .lean();
    return row?.messages.find((m) => String(m._id) === id) ?? null;
  },
);
const label = (c: Recovery) => (sender: string) =>
  c.finder?.equals(sender) ? "Finder" : c.witness?.equals(sender) ? "Witness" : "Owner";
export const history = asyncRoute(async (req, res) => {
  const { c, scope, user, other } = await resolve(req);
  const q = chatHistorySchema.parse(req.query);
  const rows = c.messages.filter(
    (m) =>
      (!m.expiresAt || m.expiresAt > new Date()) &&
      (!q.before ||
        m.createdAt.toISOString() < q.before ||
        (m.createdAt.toISOString() === q.before && String(m._id) < (q.beforeId ?? ""))),
  );
  const data = await chatMessagesForViewer(scope, rows.slice(-q.limit), user, label(c));
  res.json({ data, meta: { ...(await chatState(scope, user, other)), hasMore: rows.length > q.limit } });
});
export const send = asyncRoute(async (req, res) => {
  const { c, user, scope, other } = await resolve(req);
  const input = chatMessageSchema.parse(req.body);
  const key = input.clientMessageId ?? randomUUID();
  let row = c.messages.find((m) => m.sender.equals(user) && m.clientMessageId === key);
  if (!row) {
    await checkChatText(input.body, user);
    if (c.messages.length >= 400) throw new AppError(409, "Contact staff for further help.", "CHAT_LIMIT");
    const now = new Date();
    c.lastSender = new Types.ObjectId(user);
    c.lastMessageAt = now;
    c.messages.push({
      body: input.body,
      clientMessageId: key,
      createdAt: now,
      sender: new Types.ObjectId(user),
      expiresAt: new Date(Date.now() + (env.CHAT_RETENTION_DAYS ?? 90) * 86400000),
    });
    row = c.messages.at(-1)!;
    c.history.push({ actor: row.sender, action: "message", at: now });
    const pref = await ChatMember.findOne({ ...scope, user: other }).lean();
    const previous = c.messages.at(-2);
    const sameBurst =
      previous?.sender.equals(user) &&
      now.getTime() - previous.createdAt.getTime() < 60000 &&
      (!pref?.readAt || pref.readAt < previous.createdAt);
    if (!sameBurst && !pref?.muted && (!pref?.readAt || now.getTime() - pref.readAt.getTime() > 10000)) {
      queueNotice(c, other, "Private case message", "Open chat", "chat");
    }
    await c.save();
    await flushNotices({ _id: c._id }).catch(() => undefined);
    notifyChat(scope);
  }
  const [data] = await chatMessagesForViewer(scope, [row], user, label(c));
  res.status(201).json({ data });
});
