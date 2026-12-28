import type { Request } from "express";
import type { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { chatPreferencesSchema, markChatRead, openChatStream, parseMessageId, saveChatPreferences, setChatTyping, type ChatScope } from "../services/chat-state.js";

export function makeChatControls(
  resolve: (request: Request) => Promise<ChatScope>,
  findMessage: (scope: ChatScope, id: string, userId: string) => Promise<{ _id: Types.ObjectId; createdAt: Date } | null>) {
  const events = asyncRoute(async (request, response) => {
    openChatStream(await resolve(request), request.auth!.userId, response);
  });

  const preferences = asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const input = chatPreferencesSchema.parse(request.body);
    response.json({ data: await saveChatPreferences(scope, request.auth!.userId, input) });
  });

  const typing = asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const { active } = z.object({ active: z.boolean() }).strict().parse(request.body);
    if (active && scope.kind === "room" && scope.conversation === "announcements" && request.auth!.role !== "admin") {
      throw new AppError(403, "Only administrators can publish announcements.", "FORBIDDEN");
    }
    await setChatTyping(scope, request.auth!.userId, active);
    response.status(204).end();
  });

  const read = asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const id = parseMessageId(request.body?.messageId);
    const message = await findMessage(scope, id, request.auth!.userId);
    if (!message) throw new AppError(404, "Message could not be found.", "CHAT_MESSAGE_NOT_FOUND");
    await markChatRead(scope, request.auth!.userId, message);
    response.status(204).end();
  });
  return { events, preferences, typing, read };
}
