import { reportPageTotal } from "../services/report-search.js";
import { Types } from "mongoose";
import { interactiveQueryMs } from "../config/database-policy.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { asyncRoute, AppError } from "../lib/errors.js";
import { defaultPushPreferences, isSupportedPushEndpoint, pushKinds } from "../config/push-preferences.js";
import { Notification } from "../models/notification.js";
import { PushDevice } from "../models/push-device.js";
import { User } from "../models/user.js";
import { pushPublicKey } from "../services/push-delivery.js";

export const getPreferences = asyncRoute(async (request, response) => {
  const { userId, sessionId } = request.auth!;
  const [user, device] = await Promise.all([
    User.findById(userId).select("_id +pushPreferences").lean(),
    PushDevice.exists({ user: userId, session: sessionId }),
  ]);
  response.set("Cache-Control", "private, no-store");
  response.json({ data: {
    preferences: { ...defaultPushPreferences, ...user?.pushPreferences },
    pushPublicKey,
    deviceEnabled: Boolean(device),
  } });
});

export const updatePreferences = asyncRoute(async (request, response) => {
  const input = z.partialRecord(z.enum(pushKinds), z.boolean()).parse(request.body);
  const changes = Object.fromEntries(Object.entries(input).map(([kind, enabled]) => ["pushPreferences." + kind, enabled]));
  const user = await User.findByIdAndUpdate(request.auth!.userId, { $set: changes }, { returnDocument: "after" })
    .select("_id +pushPreferences").lean();
  response.json({ data: { ...defaultPushPreferences, ...user?.pushPreferences } });
});

export const subscribe = asyncRoute(async (request, response) => {
  if (!pushPublicKey) throw new AppError(503, "Device alerts aren’t configured.", "PUSH_UNAVAILABLE");
  const input = z.object({
    endpoint: z.string().max(2000).refine(isSupportedPushEndpoint, "This push service is not supported."),
    keys: z.object({
      auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    }),
  }).parse(request.body);
  const { userId, sessionId } = request.auth!;
  const authHash = createHash("sha256").update(input.keys.auth).digest("hex");
  await PushDevice.updateOne({ endpoint: input.endpoint, authHash }, {
    $set: { user: userId, session: sessionId, enabledAt: new Date() },
  }, { upsert: true });
  response.status(204).end();
});

export const unsubscribe = asyncRoute(async (request, response) => {
  const { userId, sessionId } = request.auth!;
  await PushDevice.deleteMany({ user: userId, session: sessionId });
  response.status(204).end();
});

// An idle page needs only a count and two cursors. Do not fetch message bodies.
async function unreadSummary(user: string) {
  type Cursor = { at: Date; id: Types.ObjectId };
  const [summary] = await Notification.aggregate<{ unread: number; personal?: Cursor; reports?: Cursor }>([
    { $match: { user: new Types.ObjectId(user), readAt: null } },
    { $group: {
      _id: null, unread: { $sum: 1 },
      personal: { $max: { $cond: [{ $in: ["$kind", ["match", "claim", "handover"]] }, { at: "$createdAt", id: "$_id" }, null] } },
      reports: { $max: { $cond: [{ $in: ["$kind", ["lost", "found"]] }, { at: "$createdAt", id: "$_id" }, null] } },
    } },
  ]).option({ maxTimeMS: interactiveQueryMs });
  const cursor = (item?: Cursor) => item?.at ? item.at.toISOString() + "/" + item.id : "";
  return { unread: summary?.unread ?? 0, chime: { personal: cursor(summary?.personal), reports: cursor(summary?.reports) } };
}

export const getNotificationSummary = asyncRoute(async (request, response) => {
  response.json({ data: await unreadSummary(request.auth!.userId) });
});

export const listNotifications = asyncRoute(async (request, response) => {
  const query = z.object({
    page: z.coerce.number().int().positive().max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(25),
    kind: z.enum(["all", "watched", "lost", "found", "match", "handover", "system", "claim", "chat", "forum"]).default("all"),
    unreadOnly: z.enum(["true", "false"]).default("false"),
  }).parse(request.query);
  const user = request.auth!.userId;
  const filter = { user, ...(query.kind === "watched" ? { watched: true } : query.kind !== "all" ? { kind: query.kind } : {}),
    ...(query.unreadOnly === "true" ? { readAt: null } : {}) };
  const [notifications, summary] = await Promise.all([
    Notification.find(filter).select("kind title message actionPath watched readAt createdAt updatedAt")
      .sort({ ...(query.kind === "all" && { watchPriority: -1 }), createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit).limit(query.limit).maxTimeMS(interactiveQueryMs).lean(),
    unreadSummary(user),
  ]);
  const total = query.kind === "all" && query.unreadOnly === "true" ? summary.unread :
    await reportPageTotal(query.page, query.limit, notifications.length,
      () => Notification.countDocuments(filter).maxTimeMS(interactiveQueryMs).exec());
  response.json({ data: notifications, meta: { page: query.page, limit: query.limit, total, ...summary } });
});

export const markAllRead = asyncRoute(async (request, response) => {
  await Notification.updateMany({ user: request.auth!.userId, readAt: null }, { $set: { readAt: new Date() }, $unset: { watchPriority: 1 } });
  response.status(204).end();
});

export const markRead = asyncRoute(async (request, response) => {
  await Notification.updateOne(
    { _id: request.params.notificationId, user: request.auth!.userId, readAt: null },
    { $set: { readAt: new Date() }, $unset: { watchPriority: 1 } },
  );
  response.status(204).end();
});
