import { type Request } from "express";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { asyncRoute, AppError } from "../lib/errors.js";
import { Claim } from "../models/claim.js";
import { ChatMember } from "../models/chat-member.js";
import { ChatMessage } from "../models/chat-message.js";
import { Handover } from "../models/handover.js";
import { Match } from "../models/match.js";
import { Notification } from "../models/notification.js";
import { Report } from "../models/report.js";
import { chatHistoryFilter, chatHistorySchema, chatMessageSchema, chatMessagesForViewer, chatState, checkChatText, clearChatTyping, notifyChat, type ChatScope } from "../services/chat-state.js";
import { makeChatControls } from "./chat-controls.js";

async function getCaseChat(request: Request) {
  const matchId = String(request.params.matchId);
  const { userId, universityId } = request.auth!;
  if (!Types.ObjectId.isValid(matchId)) throw new AppError(404, "Match not found.", "MATCH_NOT_FOUND");
  const match = await Match.findOne({ _id: matchId, university: universityId, $or: [
    { status: { $in: ["reviewing", "approved"] } },
    { status: "suggested", notifiedAt: { $type: "date" }, scoringVersion: { $nin: ["direct-claim", "member-selected"] } },
  ] }).select("lostReport foundReport status").lean();
  if (!match) throw new AppError(404, "Open a match alert or submit a claim to start a private chat.", "CHAT_NOT_AVAILABLE");
  const [lost, found] = await Promise.all([
    Report.findOne({ _id: match.lostReport, university: universityId, trashedAt: null }).select("status reporter").lean(),
    Report.findOne({ _id: match.foundReport, university: universityId, trashedAt: null }).select("status reporter title category type imageUrls").lean(),
  ]);
  if (!lost || !found) throw new AppError(404, "The reports for this case could not be found.", "REPORTS_NOT_FOUND");

  const ownerId = String(lost.reporter);
  const finderId = String(found.reporter);
  if (userId !== ownerId && userId !== finderId) throw new AppError(403, "Only the match participants can use this chat.", "FORBIDDEN");

  if ([lost.status, found.status].some(status => !["open", "matched", "claimed"].includes(status))) throw new AppError(409, "This chat is closed.", "CHAT_CLOSED");
  const claim = await Claim.findOne({ match: match._id, status: { $in: ["pending", "more_evidence", "approved"] } }).select("status").lean();
  if (!claim && match.status !== "suggested") throw new AppError(409, "This chat is closed.", "CHAT_CLOSED");
  const handover = claim?.status === "approved" ? await Handover.findOne({ claim: claim._id, completedAt: null }).select("pickupHours handoverPoint").lean() : null;
  if (claim?.status === "approved" && !handover) throw new AppError(409, "This chat is closed.", "CHAT_CLOSED");

  const scope: ChatScope = { university: universityId, kind: "case", conversation: String(match._id) };
  const peerId = userId === ownerId ? finderId : ownerId;
  const role = (sender: string) => sender === ownerId ? handover ? "Owner" : claim ? "Claimant" : "Lost item reporter" : "Finder";
  return {
    scope, peerId, role, handover, userId,
    subject: {
      id: found._id, title: found.title, category: found.category, type: found.type, images: found.imageUrls,
      point: handover?.handoverPoint ?? "Private ownership conversation", handoverId: handover?._id, deskPickup: Boolean(handover?.pickupHours), peerRole: role(peerId),
    },
  };
}

export const controls = makeChatControls(
  async request => (await getCaseChat(request)).scope,
  (scope, id) => ChatMessage.findOne({ match: scope.conversation, _id: id }).select("createdAt sender").lean().exec(),
);

export const listMessages = asyncRoute(async (request, response) => {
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
});

export const postMessage = asyncRoute(async (request, response) => {
  const chat = await getCaseChat(request);
  const input = chatMessageSchema.parse(request.body);
  await checkChatText(input.body, chat.userId);
  const filter = { match: chat.scope.conversation, sender: chat.userId, clientMessageId: input.clientMessageId ?? randomUUID() };
  const result = await ChatMessage.findOneAndUpdate(filter, { $setOnInsert: { ...filter, body: input.body } },
    { upsert: true, returnDocument: "after", includeResultMetadata: true });
  const message = result.value?.toObject();
  if (!message) throw new AppError(503, "Message could not be saved.", "CHAT_UNAVAILABLE");

  try {
    // A dismissal, closed claim or completed handover can race the write.
    await getCaseChat(request);
  } catch (issue) {
    if (!(issue instanceof AppError)) throw issue;
    // Never delete an older idempotently replayed message.
    if (result.lastErrorObject?.updatedExisting === false) await ChatMessage.deleteOne({ _id: message._id, sender: chat.userId });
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
});
