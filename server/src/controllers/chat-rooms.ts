import { blockedMembers } from "../models/enquiry.js";
import { randomUUID } from "node:crypto";
import { type Request } from "express";
import { z } from "zod";
import { campusRoomIds, campusRooms } from "../config/chat.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { ChatMember } from "../models/chat-member.js";
import { ForumFlag, forumFlagReasons } from "../models/forum-flag.js";
import { RoomMessage } from "../models/room-message.js";
import {
  chatHistoryFilter,
  chatHistorySchema,
  chatMessageSchema,
  chatMessagesForViewer,
  chatState,
  checkChatText,
  clearChatTyping,
  notifyChat,
  parseMessageId,
  roomMemberLabel,
  type ChatScope,
} from "../services/chat-state.js";
import { makeChatControls } from "./chat-controls.js";

function getRoom(request: Request) {
  const room = z.enum(campusRoomIds).parse(request.params.roomId);
  const scope: ChatScope = { university: request.auth!.universityId, kind: "room", conversation: room };
  return {
    room,
    scope,
    userId: request.auth!.userId,
    filter: { university: scope.university, room, hiddenAt: null },
  };
}

export const controls = makeChatControls(
  async (request) => getRoom(request).scope,
  async (scope, id, userId) => {
    const { visible } = await visibility(scope, userId);
    return RoomMessage.findOne({
      university: scope.university,
      room: z.enum(campusRoomIds).parse(scope.conversation),
      hiddenAt: null,
      ...visible,
      $and: [{ _id: id }],
    })
      .select("createdAt")
      .lean()
      .exec();
  },
);

async function visibility(scope: ChatScope, user: string) {
  const [member, excluded] = await Promise.all([
    ChatMember.findOne({ ...scope, user })
      .select("hiddenMessages savedMessages")
      .lean(),
    blockedMembers(scope.university, user),
  ]);
  return {
    saved: member?.savedMessages ?? [],
    visible: { sender: { $nin: excluded }, _id: { $nin: member?.hiddenMessages ?? [] } },
  };
}

export const listRooms = asyncRoute(async (request, response) => {
  const { universityId: university, userId } = request.auth!;
  const members = await ChatMember.find({ university, kind: "room", user: userId })
    .select("conversation muted readAt readMessage hiddenMessages")
    .lean();
  const excluded = await blockedMembers(university, userId);
  const data = await Promise.all(
    campusRooms.map(async (room) => {
      const member = members.find((item) => item.conversation === room.id);
      const read = member?.readAt;
      const visible = { university, room: room.id, hiddenAt: null, _id: { $nin: member?.hiddenMessages ?? [] } };
      const last = await RoomMessage.findOne({ ...visible, sender: { $nin: excluded } })
        .sort({ createdAt: -1, _id: -1 })
        .select("body createdAt")
        .lean();
      const unread = await RoomMessage.countDocuments({
        ...visible,
        sender: { $ne: userId, $nin: excluded },
        ...(read && {
          $or: [{ createdAt: { $gt: read } }, { createdAt: read, _id: { $gt: member.readMessage } }],
        }),
      }).limit(100);
      return {
        ...room,
        unread,
        last: last?.body.slice(0, 100),
        time: last?.createdAt,
        muted: member?.muted ?? false,
      };
    }),
  );
  response.json({ data });
});

export const listMessages = asyncRoute(async (request, response) => {
  const { scope, userId, filter } = getRoom(request);
  const query = chatHistorySchema.parse(request.query);
  const { visible, saved } = await visibility(scope, userId);
  const direction = query.after ? 1 : -1;
  const [rows, state] = await Promise.all([
    RoomMessage.find({ ...filter, ...visible, ...chatHistoryFilter(query) })
      .select("sender body createdAt replyTo editedAt pinned reactions")
      .sort({ createdAt: direction, _id: direction })
      .limit(query.limit + 1)
      .lean(),
    chatState(scope, userId, undefined, visible.sender.$nin.map(String)),
  ]);
  const page = rows.slice(0, query.limit);
  const data = await chatMessagesForViewer(scope, query.after ? page : page.reverse(), userId, (sender) =>
    roomMemberLabel(scope, sender),
  );
  const rendered = data.map((msg, i) => ({
    ...msg,
    editedAt: page[i]!.editedAt,
    pinned: page[i]!.pinned,
    replyTo: page[i]!.replyTo,
    saved: saved.some((id) => String(id) === String(msg._id)),
    reactions: page[i]!.reactions?.length ?? 0,
    reacted: page[i]!.reactions?.some((id) => String(id) === userId),
  }));
  response.json({ data: rendered, meta: { ...state, hasMore: rows.length > query.limit } });
});

export const postMessage = asyncRoute(async (request, response) => {
  const { scope, room, userId } = getRoom(request);
  if (room === "announcements" && request.auth!.role !== "admin")
    throw new AppError(403, "Only administrators can publish announcements.", "FORBIDDEN");
  const input = chatMessageSchema
    .extend({
      replyTo: z
        .string()
        .regex(/^[a-f0-9]{24}$/)
        .optional(),
    })
    .parse(request.body);
  if (input.replyTo) {
    const { visible } = await visibility(scope, userId);
    if (
      !(await RoomMessage.exists({
        university: scope.university,
        room,
        hiddenAt: null,
        ...visible,
        $and: [{ _id: input.replyTo }],
      }))
    ) {
      throw new AppError(404, "Original message unavailable.", "MESSAGE_REMOVED");
    }
  }
  await checkChatText(input.body, userId);
  const identity = {
    university: scope.university,
    room,
    sender: userId,
    clientMessageId: input.clientMessageId ?? randomUUID(),
  };
  const message = await RoomMessage.findOneAndUpdate(
    identity,
    { $setOnInsert: { ...identity, body: input.body, replyTo: input.replyTo } },
    { upsert: true, returnDocument: "after" },
  ).lean();
  if (message.hiddenAt)
    throw new AppError(409, "This message was removed by a moderator.", "CHAT_MESSAGE_REMOVED");
  await clearChatTyping(scope, userId);
  notifyChat(scope);
  const [data] = await chatMessagesForViewer(scope, [message], userId, (sender) => roomMemberLabel(scope, sender));
  response.status(201).json({ data });
});

export const reportMessage = asyncRoute(async (request, response) => {
  const { scope, filter, userId } = getRoom(request);
  const id = parseMessageId(request.params.messageId);
  const { reason } = z
    .object({ reason: z.enum(forumFlagReasons) })
    .strict()
    .parse(request.body);
  const { visible } = await visibility(scope, userId);
  const message = await RoomMessage.findOne({
    ...filter,
    ...visible,
    $and: [{ _id: id, sender: { $ne: userId } }],
  })
    .select("_id")
    .lean();
  if (!message) throw new AppError(404, "Message could not be found.", "CHAT_MESSAGE_NOT_FOUND");
  const flag = {
    university: scope.university,
    targetType: "room_message" as const,
    targetId: message._id,
    reporter: userId,
  };
  await ForumFlag.updateOne(flag, { $setOnInsert: { ...flag, reason } }, { upsert: true });
  response.status(204).end();
});

export const manageMessage = asyncRoute(async (request, response) => {
  const { scope, filter, userId } = getRoom(request);
  const id = parseMessageId(request.params.messageId);
  const { visible } = await visibility(scope, userId);
  const target = { ...filter, ...visible, $and: [{ _id: id }] };
  const message = await RoomMessage.findOne(target).select("sender").lean();
  if (!message) throw new AppError(404, "Message unavailable.", "MESSAGE_REMOVED");
  const input = z
    .discriminatedUnion("action", [
      z.object({ action: z.literal("edit"), body: z.string().trim().min(1).max(2000) }),
      z.object({ action: z.enum(["react", "save", "pin"]), value: z.boolean() }),
      z.object({ action: z.enum(["hide", "delete"]) }),
    ])
    .parse(request.body);
  const admin = request.auth!.role === "admin";
  if (input.action === "edit" || input.action === "delete") {
    if (!message.sender.equals(userId) || (filter.room === "announcements" && !admin))
      throw new AppError(403, "Only the author can change this message.", "FORBIDDEN");
    if (input.action === "edit") await checkChatText(input.body, userId);
    await RoomMessage.updateOne(target, {
      $set:
        input.action === "edit"
          ? { body: input.body, editedAt: new Date() }
          : { hiddenAt: new Date(), body: "Message removed", pinned: false, reactions: [] },
    });
  } else if (input.action === "pin") {
    if (!admin) throw new AppError(403, "Only administrators may pin a message.", "FORBIDDEN");
    await RoomMessage.updateOne(target, { $set: { pinned: input.value } });
  } else if (input.action === "react") {
    await RoomMessage.updateOne(
      target,
      input.value ? { $addToSet: { reactions: userId } } : { $pull: { reactions: userId } },
    );
  } else {
    const key = input.action === "hide" ? "hiddenMessages" : "savedMessages";
    const add = input.action === "hide" || ("value" in input && input.value);
    await ChatMember.updateOne(
      { ...scope, user: userId },
      add ? { $addToSet: { [key]: id } } : { $pull: { [key]: id } },
      { upsert: true },
    );
  }
  notifyChat(scope);
  response.status(204).end();
});
