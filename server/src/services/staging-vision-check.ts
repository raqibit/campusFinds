// Staging-only check. One attempt across restarts, charged against the normal daily budget.
import mongoose from "mongoose";
import sharp from "sharp";
import { AiUsage } from "../models/ai-usage.js";
import { env } from "../config/env.js";
import { reserveDescriptionRequest, suggestFromPhoto } from "./report-assistance.js";

export async function checkStagingVision() {
  if (mongoose.connection.name !== "campusFinds_staging") return;
  if (!env.FEATURE_AI_DESCRIPTIONS || !env.CLOUDFLARE_AI_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
    console.warn(JSON.stringify({ event: "staging_vision_check", configured: false, enabled: env.FEATURE_AI_DESCRIPTIONS,
      hasAccount: Boolean(env.CLOUDFLARE_ACCOUNT_ID), hasToken: Boolean(env.CLOUDFLARE_AI_TOKEN) }));
    return;
  }
  const once = await AiUsage.updateOne({ _id: "staging-vision:wallet-02" },
    { $setOnInsert: { requests: 1 } }, { upsert: true });
  if (!once.upsertedCount) return;
  let status = 0;
  let providerCode: number | undefined;
  let reserved = false;
  let responseShape = "none";
  const image = await sharp("public/report-categories/wallet.webp").jpeg({ quality: 72 }).toBuffer();
  const hint = await suggestFromPhoto({ type: "found", consent: true, image: "data:image/jpeg;base64," + image.toString("base64") }, {
    reserve: async () => (reserved = await reserveDescriptionRequest()),
    fetch: async (url, options) => {
      const result = await fetch(url, options);
      status = result.status;
      const json = await result.clone().json().catch(() => null);
      if (typeof json?.errors?.[0]?.code === "number") providerCode = json.errors[0].code;
      responseShape = json?.choices?.[0]?.message?.content ? "chat" : json?.result?.response ? "response" : "other";
      return result;
    },
  });
  console.info(JSON.stringify({ event: "staging_vision_check", enabled: env.FEATURE_AI_DESCRIPTIONS,
    reserved, status, providerCode, responseShape, hasSuggestion: Boolean(hint), category: hint?.category,
    wallet: hint?.category === "Wallet" && /wallet/i.test(hint.title),
    colourMatch: Boolean(hint && /brown|tan|orange|cognac|caramel/i.test(hint.colour)), description: Boolean(hint?.description) }));
}
