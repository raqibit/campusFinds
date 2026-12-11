import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { Claim } from "../models/claim.js";
import { ChatMember } from "../models/chat-member.js";
import { ChatMessage } from "../models/chat-message.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";
import { chatHistoryFilter, chatHistorySchema, chatMessageSchema, chatMessagesForViewer, chatState, checkChatText, clearChatTyping, notifyChat, type ChatScope } from "../services/chat-state.js";
import { addChatControls } from "./chat-controls.js";

const router = Router();
router.use(requireAuth, (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

const messageLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Please wait before sending another message." } },
});

async function getCaseChat(request: Request) {
  const matchId = String(request.params.matchId);
  const { userId, universityId } = request.auth!;
  if (!Types.ObjectId.isValid(matchId)) throw new AppError(404, "Match not found.", "MATCH_NOT_FOUND");
  const match = await Match.findOne({ _id: matchId, university: universityId, status: "approved" }).select("lostReport foundReport").lean();
  if (!match) throw new AppError(404, "Private chat opens after claim approval.", "CHAT_NOT_AVAILABLE");
  const [lost, found] = await Promise.all([
    Report.findOne({ _id: match.lostReport, university: universityId }).select("reporter").lean(),
    Report.findOne({ _id: match.foundReport, university: universityId }).select("reporter title category type imageUrls").lean(),
  ]);
  if (!lost || !found) throw new AppError(404, "The reports for this case could not be found.", "REPORTS_NOT_FOUND");

  const ownerId = String(lost.reporter);
  const finderId = String(found.reporter);
  if (userId !== ownerId && userId !== finderId) throw new AppError(403, "Only the match participants can use this chat.", "FORBIDDEN");

  const claim = await Claim.exists({ match: match._id, status: "approved" });
  const handover = claim && await Handover.findOne({ claim: claim._id, completedAt: null }).select("pickupHours handoverPoint").lean();
  if (!handover) throw new AppError(409, "This chat is closed.", "CHAT_CLOSED");

  const scope: ChatScope = { university: universityId, kind: "case", conversation: String(match._id) };
  const peerId = userId === ownerId ? finderId : ownerId;
  const role = (sender: string) => sender === ownerId ? "Owner" : "Finder";
  return {
    scope, peerId, role, handover, userId,
    subject: {
      id: found._id, title: found.title, category: found.category, type: found.type, images: found.imageUrls,
      point: handover.handoverPoint, handoverId: handover._id, deskPickup: Boolean(handover.pickupHours), peerRole: role(peerId),
    },
  };
}

addChatControls(router, "/:matchId", async request => (await getCaseChat(request)).scope,
  (scope, id) => ChatMessage.findOne({ match: scope.conversation, _id: id }).select("createdAt").lean().exec());

router.get("/:matchId/messages", asyncRoute(async (request, response) => {
  const chat = await getCaseChat(request);
  const query = chatHistorySchema.parse(request.query);
  const direction = query.after ? 1 : -1;
  const [rows, state] = await Promise.all([
    ChatMessage.find({ match: chat.scope.conversation, ...chatHistoryFilter(query) })
      .select("sender body createdAt").sort({ createdAt: direction, _id: direction }).limit(query.limit + 1).lean(),
    chatState(chat.scope, chat.userId, chat.peerId),
  ]);
  const page = rows.slice(0, query.limit);
  const data = await chatMessagesForViewer(chat.scope, query.after ? page : page.reverse(), chat.userId, chat.role);
  response.json({ data, meta: { ...state, hasMore: rows.length > query.limit, subject: chat.subject } });
}));

router.post("/:matchId/messages", messageLimiter, asyncRoute(async (request, response) => {
  const chat = await getCaseChat(request);
  const input = chatMessageSchema.parse(request.body);
  await checkChatText(input.body, chat.userId);
  const filter = { match: chat.scope.conversation, sender: chat.userId, clientMessageId: input.clientMessageId ?? randomUUID() };
  const message = await ChatMessage.findOneAndUpdate(filter, { $setOnInsert: { ...filter, body: input.body } },
    { upsert: true, returnDocument: "after" }).lean();

  if (!await Handover.exists({ _id: chat.handover._id, completedAt: null })) {
    const closed = await Handover.findById(chat.handover._id).select("completedAt").lean();
    if (closed?.completedAt && message.createdAt >= closed.completedAt) await ChatMessage.deleteOne({ _id: message._id });
    throw new AppError(409, "This chat is closed.", "CHAT_CLOSED");
  }

  await clearChatTyping(chat.scope, chat.userId);
  notifyChat(chat.scope);
  if (chat.peerId !== chat.userId && !await ChatMember.exists({ ...chat.scope, user: chat.peerId, muted: true })) {
    const dedupeKey = `chat:${message._id}:${chat.peerId}`;
    await Notification.updateOne({ user: chat.peerId, dedupeKey }, { $setOnInsert: {
      user: chat.peerId, dedupeKey, kind: "chat",
      title: "New message about a matched item",
      message: "A case participant sent you a private CampusFind message.",
      actionPath: "/chats/" + chat.scope.conversation,
    } }, { upsert: true });
  }

  const [data] = await chatMessagesForViewer(chat.scope, [message], chat.userId, chat.role);
  response.status(201).json({ data });
}));

export default router;
