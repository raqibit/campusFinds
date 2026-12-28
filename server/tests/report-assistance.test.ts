import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "report-assistant-fixture-only-1234567890123456";
const { env } = await import("../src/config/env.js");
const { suggestDescription, publicDescriptionInput, validDescription, templateDescription } = await import("../src/services/report-assistance.js");

const facts = publicDescriptionInput.parse({ type: "found", category: "Wallet", title: "Black folding wallet",
  details: "Black folding wallet with a plain cover", colour: "black", brand: "", model: "" });

test("report assistance exposes only public fields, checks model output and falls back safely", async t => {
  const previous = { FEATURE_AI_DESCRIPTIONS: env.FEATURE_AI_DESCRIPTIONS, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_AI_TOKEN: env.CLOUDFLARE_AI_TOKEN, CLOUDFLARE_AI_MODEL: env.CLOUDFLARE_AI_MODEL };
  t.after(() => Object.assign(env, previous));
  Object.assign(env, { FEATURE_AI_DESCRIPTIONS: true, CLOUDFLARE_ACCOUNT_ID: "f".repeat(32), CLOUDFLARE_AI_TOKEN: "fixture",
    CLOUDFLARE_AI_MODEL: "@cf/google/gemma-4-26b-a4b-it" });
  const candidate = "A black folding wallet was found with a plain cover.";
  let calls = 0;
  let reserved = 0;
  const deps = {
    reserve: async () => { reserved++; return true; },
    fetch: (async (url, options) => {
      calls++;
      assert.equal(String(url), "https://api.cloudflare.com/client/v4/accounts/" + "f".repeat(32) + "/ai/run/@cf/google/gemma-4-26b-a4b-it");
      const body = JSON.parse(String(options?.body));
      assert.deepEqual(JSON.parse(body.messages[1].content), facts);
      assert.equal(body.max_tokens, 256);
      return Response.json({ success: true, result: { choices: [{ message: { content: candidate } }] } });
    }) as typeof fetch,
  };
  assert.equal(publicDescriptionInput.safeParse({ ...facts, privateDetails: "hidden clue" }).success, false);
  assert.equal(validDescription("A black leather wallet was found.", facts), false);
  assert.equal(validDescription("A black folding wallet was lost.", facts), false);
  assert.equal(validDescription(candidate, facts), true);
  assert.deepEqual(await suggestDescription(facts, deps), { source: "ai", description: candidate });
  assert.equal(calls, 1);
  assert.equal(reserved, 1);
  const fallback = { source: "template", description: templateDescription(facts) };
  assert.deepEqual(await suggestDescription(facts, { ...deps, reserve: async () => false }), fallback);
  assert.equal(calls, 1);
  assert.equal((await suggestDescription({ ...facts, category: "Identity card" }, deps)).source, "template");
  assert.equal((await suggestDescription({ ...facts, details: "person@example.test" }, deps)).source, "template");
  assert.equal(reserved, 1);
  for (const response of [new Response(null, { status: 429 }), Response.json({ success: false }), Response.json({ success: true, result: { response: "invented brand and location" } })]) {
    assert.deepEqual(await suggestDescription(facts, { reserve: async () => true, fetch: async () => response }), fallback);
  }
  assert.deepEqual(await suggestDescription(facts, { reserve: async () => true, fetch: async () => { throw new Error("timeout"); } }), fallback);
  assert.deepEqual(await suggestDescription(facts, { reserve: async () => true, fetch: async () => Response.json({ success: true, result: { response: candidate } }) }), { source: "ai", description: candidate });
  env.FEATURE_AI_DESCRIPTIONS = false;
  assert.deepEqual(await suggestDescription(facts, deps), fallback);
  assert.equal(calls, 1);
});

test("photo suggestions enforce consent and bounded, private output; quota fallback avoids provider calls", async t => {
  const { photoDescriptionInput, suggestFromPhoto, parsePhotoSuggestion } = await import("../src/services/report-assistance.js");
  const { default: sharp } = await import("sharp");
  const previous = { FEATURE_AI_DESCRIPTIONS: env.FEATURE_AI_DESCRIPTIONS, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_AI_TOKEN: env.CLOUDFLARE_AI_TOKEN, CLOUDFLARE_AI_MODEL: env.CLOUDFLARE_AI_MODEL };
  t.after(() => Object.assign(env, previous));
  Object.assign(env, { FEATURE_AI_DESCRIPTIONS: true, CLOUDFLARE_ACCOUNT_ID: "fixture", CLOUDFLARE_AI_TOKEN: "fixture", CLOUDFLARE_AI_MODEL: "@cf/meta/llama-4-scout-17b-16e-instruct" });
  const image = "data:image/jpeg;base64," + (await sharp({ create: { width: 64, height: 64, channels: 3, background: "#273733" } }).jpeg().toBuffer()).toString("base64");
  assert.equal(photoDescriptionInput.safeParse({ type: "found", image, consent: false }).success, false);
  const input = photoDescriptionInput.parse({ type: "found", image, consent: true });
  const suggestion = { category: "Wallet", title: "Black wallet", description: "A plain folding wallet.", colour: "Black", personalTextVisible: false };
  assert.equal(parsePhotoSuggestion(JSON.stringify({ ...suggestion, personalTextVisible: true })), null);
  assert.equal(parsePhotoSuggestion(JSON.stringify({ ...suggestion, description: "Email me at a@b.com." })), null);
  assert.equal(parsePhotoSuggestion(JSON.stringify({ ...suggestion, category: "Identity card" })), null);
  let calls = 0;
  const fetcher: typeof fetch = async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, env.CLOUDFLARE_AI_MODEL);
    assert.ok(body.messages[1].content[1].image_url.url.startsWith("data:image/jpeg;base64,"));
    assert.equal(body.messages[1].content.length, 2);
    return Response.json({ choices: [{ message: { content: JSON.stringify(suggestion) } }] });
  };
  assert.equal(await suggestFromPhoto(input, { reserve: async () => false, fetch: fetcher }), null);
  assert.equal(calls, 0);
  assert.deepEqual(await suggestFromPhoto(input, { reserve: async () => true, fetch: fetcher }), {
    category: suggestion.category, title: suggestion.title, description: suggestion.description, colour: suggestion.colour,
  });
  assert.equal(calls, 1);
});
