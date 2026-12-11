import type { Request, Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { Types } from "mongoose";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { chatPreferencesSchema, markChatRead, openChatStream, parseMessageId, saveChatPreferences, setChatTyping, type ChatScope } from "../services/chat-state.js";

const controlsLimiter = rateLimit({
  windowMs: 60_000, limit: 120, keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8", legacyHeaders: false,
  message: { error: { code: "CHAT_RATE_LIMITED", message: "Wait a moment before updating chat again." } },
});

export function addChatControls(router: Router, path: string,
  resolve: (request: Request) => Promise<ChatScope>,
  findMessage: (scope: ChatScope, id: string) => Promise<{ _id: Types.ObjectId; createdAt: Date } | null>) {
  router.get(path + "/events", asyncRoute(async (request, response) => {
    openChatStream(await resolve(request), request.auth!.userId, response);
  }));

  router.patch(path + "/preferences", controlsLimiter, asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const input = chatPreferencesSchema.parse(request.body);
    response.json({ data: await saveChatPreferences(scope, request.auth!.userId, input) });
  }));

  router.put(path + "/typing", controlsLimiter, asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const { active } = z.object({ active: z.boolean() }).strict().parse(request.body);
    await setChatTyping(scope, request.auth!.userId, active);
    response.status(204).end();
  }));

  router.put(path + "/read", controlsLimiter, asyncRoute(async (request, response) => {
    const scope = await resolve(request);
    const id = parseMessageId(request.body?.messageId);
    const message = await findMessage(scope, id);
    if (!message) throw new AppError(404, "Message could not be found.", "CHAT_MESSAGE_NOT_FOUND");
    await markChatRead(scope, request.auth!.userId, message);
    response.status(204).end();
  }));
}
