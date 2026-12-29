import type { Request } from "express";
import type { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { chatPreferencesSchema, markChatRead, openChatStream, parseMessageId, saveChatPreferences, setChatTyping, type ChatScope } from "../services/chat-state.js";

export function makeChatControls(
  resolve: (request: Request) => Promise<ChatScope>,
  findMessage: (scope: ChatScope, id: string) => Promise<{ _id: Types.ObjectId; createdAt: Date; sender?: Types.ObjectId } | null>) {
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
    await setChatTyping(scope, request.auth!.userId, active);
    response.status(204).end();
  });

  const read = asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const id = parseMessageId(request.body?.messageId);
    const message = await findMessage(scope, id);
    if (!message) throw new AppError(404, "Message could not be found.", "CHAT_MESSAGE_NOT_FOUND");
    const delivery = request.body?.deliveredOnly === true;
    if (delivery && (scope.kind !== "case" || !message.sender || String(message.sender) === request.auth!.userId)) {
      throw new AppError(400, "Only incoming case messages can be acknowledged.", "INVALID_DELIVERY");
    }
    await markChatRead(scope, request.auth!.userId, message, delivery);
    response.status(204).end();
  });
  return { events, preferences, typing, read };
}
