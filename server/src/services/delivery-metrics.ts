import mongoose from "mongoose";
import { env } from "../config/env.js";

type Outcome = "uploadSucceeded" | "uploadFailed" | "mailAccepted" | "mailFailed";
type Counters = Record<Outcome, number>;
type Daily = Partial<Counters> & { _id: string; firstAt: Date };

const dayKey = (date: Date) => env.CAMPUS_SHORT_NAME + ":" + date.toISOString().slice(0, 10);

// One deployment is bound to one campus. Atomic daily increments work across
// Render restarts and overlapping processes without persisting request data.
export async function recordDelivery(outcome: Outcome) {
  const { db, readyState } = mongoose.connection;
  if (!db || readyState !== 1) return;
  try {
    const now = new Date();
    await db.collection<Daily>("deliverymetrics").updateOne({ _id: dayKey(now) },
      { $inc: { [outcome]: 1 }, $min: { firstAt: now } }, { upsert: true, maxTimeMS: 1500 });
  } catch {
    // Telemetry must never turn an accepted email or successful upload into a retry.
    console.warn(JSON.stringify({ event: "delivery_metric_unavailable" }));
  }
}

export async function readDelivery(days: number) {
  const db = mongoose.connection.db;
  if (!db) return null;
  const now = new Date();
  const from = new Date(now);
  from.setUTCHours(0, 0, 0, 0);
  from.setUTCDate(from.getUTCDate() - days + 1);
  const rows = await db.collection<Daily>("deliverymetrics").find({
    _id: { $gte: dayKey(from), $lte: dayKey(now) },
  }).sort({ _id: 1 }).limit(days).toArray();
  if (!rows[0]) return null;
  const totals: Counters = { uploadSucceeded: 0, uploadFailed: 0, mailAccepted: 0, mailFailed: 0 };
  for (const row of rows) {
    for (const key of Object.keys(totals) as Outcome[]) totals[key] += row[key] ?? 0;
  }
  return { ...totals, from, firstAt: rows[0].firstAt, until: now };
}
