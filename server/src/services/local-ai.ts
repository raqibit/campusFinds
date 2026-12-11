import { z } from "zod";
import { env } from "../config/env.js";

export const localVersion = "clip-b32+minilm-l6:v1";
export type LocalFeatures = { version?: string | null; text?: number[]; photos?: number[][] };

async function embed(kind: "text" | "image", body: string | Uint8Array<ArrayBuffer>) {
  const response = await fetch(env.LOCAL_AI_URL!.replace(/\/$/, "") + "/" + kind, {
    method: "POST", headers: { "Content-Type": kind === "image" ? "image/jpeg" : "text/plain; charset=utf-8" },
    body, signal: AbortSignal.timeout(15000), redirect: "error",
  });
  if (!response.ok) throw new Error("Local inference unavailable: " + response.status);
  return z.object({ version: z.literal(localVersion), embedding: z.array(z.number().finite()).length(kind === "image" ? 512 : 384) }).parse(await response.json()).embedding;
}
export function embedText(text: string) { return embed("text", text); }
export function embedImage(bytes: Buffer) { return embed("image", new Uint8Array(bytes)); }
