import { env } from "../config/env.js";
import { quietTime } from "../config/push-preferences.js";
import { defaultPushPreferences, isSupportedPushEndpoint, pushKinds, type PushKind } from "../config/push-preferences.js";
import { Notification } from "../models/notification.js";
import { PushDevice } from "../models/push-device.js";
import { User } from "../models/user.js";
import { UserSession } from "../models/user-session.js";
import { makeVapidAuthorization } from "./vapid.js";

type DeliverPush = (subscription: { endpoint: string }, topic: string) => Promise<void>;

export const pushPublicKey = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT ? env.VAPID_PUBLIC_KEY : null;

const sendPush: DeliverPush = async (subscription, topic) => {
  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: makeVapidAuthorization(subscription.endpoint, {
        publicKey: env.VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY!, subject: env.VAPID_SUBJECT!,
      }),
      "Content-Length": "0",
      TTL: "300",
      Topic: topic,
    },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw Object.assign(new Error("Device alert could not be sent."), { statusCode: response.status });
};

export async function deliverNextPush(send: DeliverPush = sendPush) {
  const now = new Date();
  const notice = await Notification.findOneAndUpdate({
    pushAvailableAt: { $lte: now },
    pushAttempts: { $lt: 3 },
    createdAt: { $gte: new Date(now.getTime() - 24 * 60 * 60_000) },
    kind: { $in: pushKinds },
    readAt: null,
  }, {
    $set: { pushAvailableAt: new Date(now.getTime() + 90_000) },
    $inc: { pushAttempts: 1 },
  }, { sort: { pushAvailableAt: 1, _id: 1 }, returnDocument: "after" })
    .select("user kind createdAt +pushAttempts +pushDeliveredTo").lean();
  if (!notice) return false;

  const account = await User.findOne({ _id: notice.user, verified: true, suspendedAt: null }).select("+pushPreferences").lean();
  const preferences = { ...defaultPushPreferences, ...account?.pushPreferences };
  const delivered = new Set((notice.pushDeliveredTo || []).map((device) => device.toString()));
  let retry = false;
  let permanentFailure = false;
  // Quiet hours silence the device only. Keep the durable inbox entry and
  // avoid a burst of old alerts when quiet hours end.
  if (account && !(preferences.quietHours && quietTime(now)) && preferences[notice.kind as PushKind]) {
    const devices = await PushDevice.find({ user: notice.user, enabledAt: { $lte: notice.createdAt } }).lean();
    const sessionIds = await UserSession.find({
      _id: { $in: devices.map((device) => device.session) }, user: notice.user, revokedAt: null, expiresAt: { $gt: now },
    }).distinct("_id");
    const enabledSessions = new Set(sessionIds.map((id) => id.toString()));
    await Promise.all(devices.filter((device) => !delivered.has(device._id.toString())).map(async (device) => {
      if (!enabledSessions.has(device.session.toString()) || !isSupportedPushEndpoint(device.endpoint)) {
        await PushDevice.deleteOne({ _id: device._id, enabledAt: device.enabledAt });
        return;
      }
      try {
        await send({ endpoint: device.endpoint }, notice._id.toString());
        delivered.add(device._id.toString());
      } catch (issue) {
        const status = issue && typeof issue === "object" && "statusCode" in issue ? Number(issue.statusCode) : 0;
        if (status === 404 || status === 410) {
          await PushDevice.deleteOne({ _id: device._id, enabledAt: device.enabledAt });
        } else if (!status || status === 429 || status >= 500) {
          retry = true;
        } else { permanentFailure = true; }
      }
    }));
  }

  const lease = { _id: notice._id, pushAttempts: notice.pushAttempts };
  if (retry && notice.pushAttempts < 3) {
    await Notification.updateOne(lease, {
      $set: { pushDeliveredTo: [...delivered], pushAvailableAt: new Date(now.getTime() + notice.pushAttempts * 60_000) },
    });
  } else {
    const failed = retry || permanentFailure;
    await Notification.updateOne(lease, {
      ...(failed ? { $set: { pushFailedAt: now } } : {}),
      $unset: { pushAvailableAt: 1, pushDeliveredTo: 1, ...(failed ? {} : { pushAttempts: 1 }) },
    });
  }
  return true;
}

export function startPushDelivery() {
  if (!pushPublicKey) return async () => {};
  let work: Promise<void> | null = null;

  async function drain() {
    for (let i = 0; i < 10; i += 1) {
      if (!await deliverNextPush()) break;
    }
  }

  function tick() {
    if (!work) {
      work = drain().catch(() => console.error("CampusFind device notification delivery could not run.")).finally(() => { work = null; });
    }
  }

  tick();
  const timer = setInterval(tick, 5000);
  return async () => { clearInterval(timer); await work; };
}
