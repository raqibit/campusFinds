import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { campusRoomIds, campusRooms } from "../config/chat.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { ChatMember } from "../models/chat-member.js";
import { ForumFlag, forumFlagReasons } from "../models/forum-flag.js";
import { RoomMessage } from "../models/room-message.js";
import { chatHistoryFilter, chatHistorySchema, chatMessageSchema, chatMessagesForViewer, chatState, checkChatText, clearChatTyping, notifyChat, parseMessageId, roomMemberLabel, type ChatScope } from "../services/chat-state.js";
import { addChatControls } from "./chat-controls.js";

const router = Router();
router.use(requireAuth, (_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

const roomWrites = rateLimit({
  windowMs: 60_000, limit: 20, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Wait a moment before posting again." } },
});

function getRoom(request: Request) {
  const room = z.enum(campusRoomIds).parse(request.params.roomId);
  const scope: ChatScope = { university: request.auth!.universityId, kind: "room", conversation: room };
  return { room, scope, userId: request.auth!.userId, filter: { university: scope.university, room, hiddenAt: null } };
}

addChatControls(router, "/:roomId", async request => getRoom(request).scope,
  (scope, id) => RoomMessage.findOne({ university: scope.university, room: z.enum(campusRoomIds).parse(scope.conversation), hiddenAt: null, _id: id })
    .select("createdAt").lean().exec());

router.get("/", asyncRoute(async (request, response) => {
  const { universityId: university, userId } = request.auth!;
  const members = await ChatMember.find({ university, kind: "room", user: userId }).select("conversation muted readAt readMessage").lean();
  const data = await Promise.all(campusRooms.map(async room => {
    const member = members.find(item => item.conversation === room.id);
    const read = member?.readAt;
    const unread = await RoomMessage.countDocuments({
      university, room: room.id, hiddenAt: null, sender: { $ne: userId },
      ...(read && { $or: [{ createdAt: { $gt: read } }, { createdAt: read, _id: { $gt: member.readMessage } }] }),
    }).limit(100);
    return { ...room, unread, muted: member?.muted ?? false };
  }));
  response.json({ data });
}));

router.get("/:roomId/messages", asyncRoute(async (request, response) => {
  const { scope, userId, filter } = getRoom(request);
  const query = chatHistorySchema.parse(request.query);
  const direction = query.after ? 1 : -1;
  const [rows, state] = await Promise.all([
    RoomMessage.find({ ...filter, ...chatHistoryFilter(query) }).select("sender body createdAt")
      .sort({ createdAt: direction, _id: direction }).limit(query.limit + 1).lean(),
    chatState(scope, userId),
  ]);
  const page = rows.slice(0, query.limit);
  const data = await chatMessagesForViewer(scope, query.after ? page : page.reverse(), userId, sender => roomMemberLabel(scope, sender));
  response.json({ data, meta: { ...state, hasMore: rows.length > query.limit } });
}));

router.post("/:roomId/messages", roomWrites, asyncRoute(async (request, response) => {
  const { scope, room, userId } = getRoom(request);
  const input = chatMessageSchema.parse(request.body);
  await checkChatText(input.body, userId);
  const identity = { university: scope.university, room, sender: userId, clientMessageId: input.clientMessageId ?? randomUUID() };
  const message = await RoomMessage.findOneAndUpdate(identity, { $setOnInsert: { ...identity, body: input.body } },
    { upsert: true, returnDocument: "after" }).lean();
  if (message.hiddenAt) throw new AppError(409, "This message was removed by a moderator.", "CHAT_MESSAGE_REMOVED");
  await clearChatTyping(scope, userId);
  notifyChat(scope);
  const [data] = await chatMessagesForViewer(scope, [message], userId, sender => roomMemberLabel(scope, sender));
  response.status(201).json({ data });
}));

router.post("/:roomId/messages/:messageId/report", roomWrites, asyncRoute(async (request, response) => {
  const { scope, filter, userId } = getRoom(request);
  const id = parseMessageId(request.params.messageId);
  const { reason } = z.object({ reason: z.enum(forumFlagReasons) }).strict().parse(request.body);
  const message = await RoomMessage.findOne({ ...filter, _id: id, sender: { $ne: userId } }).select("_id").lean();
  if (!message) throw new AppError(404, "Message could not be found.", "CHAT_MESSAGE_NOT_FOUND");
  const flag = { university: scope.university, targetType: "room_message" as const, targetId: message._id, reporter: userId };
  await ForumFlag.updateOne(flag, { $setOnInsert: { ...flag, reason } }, { upsert: true });
  response.status(204).end();
}));

export default router;
