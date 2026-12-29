import assert from "node:assert/strict";
import test from "node:test";
import { ambiguousLeaders, cosineSimilarity, scoreReports, tokenSimilarity, type MatchableReport } from "../src/services/matching.js";
import { actualPhotoForMatching } from "../src/services/matching-queue.js";

const lost: MatchableReport = {
  type: "lost",
  title: "Black leather wallet",
  category: "Wallet",
  publicDescription: "Slim black wallet with a silver mark",
  attributes: { colour: "black", brand: "generic" },
  location: { label: "Kenneth Dike Library" },
  happenedAt: "2026-08-24T09:00:00.000Z",
  imageEmbedding: [0.7, 0.2, 0.1],
  imageEmbeddingModel: "external-image-embedding",
};

const found: MatchableReport = {
  type: "found",
  title: "Black wallet near library",
  category: "Wallet",
  publicDescription: "Black leather bi-fold wallet with small silver mark",
  attributes: { colour: "black", brand: "generic" },
  location: { label: "Kenneth Dike Library entrance" },
  happenedAt: "2026-08-24T11:00:00.000Z",
  imageEmbedding: [0.69, 0.21, 0.1],
  imageEmbeddingModel: "external-image-embedding",
};

test("token similarity rewards shared descriptive terms", () => {
  assert.ok(tokenSimilarity(lost.title, found.title) >= 50);
});

test("cosine similarity is neutral without embeddings", () => {
  assert.equal(cosineSimilarity(undefined, undefined), 50);
});

test("only actual photos are eligible for visual matching, including legacy uploads", () => {
  assert.equal(actualPhotoForMatching(["shop", "my-camera"], ["reference", "actual"]), "my-camera");
  assert.equal(actualPhotoForMatching(["shop"], ["reference"]), undefined);
  assert.equal(actualPhotoForMatching(["legacy"]), "legacy");
});

test("matching recognises either endpoint and treats unknown event details as missing evidence", () => {
  const route = { ...lost, location: { label: "Main Gate", noticedAt: found.location.label }, happenedAt: null };
  const factors = scoreReports(route, found).factors;
  assert.equal(factors.location, 100);
  assert.equal(factors.date, 50);
  assert.equal(scoreReports({ ...route, location: { label: "Location unknown", unknown: true } }, found).factors.location, 50);
});

test("the documented weighted model ranks a strong match highly", () => {
  const result = scoreReports(lost, found);
  assert.ok(result.score >= 75);
  assert.equal(result.factors.attributes, 100);
  assert.ok(result.factors.date >= 90);
});

test("semantic text vectors compare descriptions even when wording differs", () => {
  const left = { ...lost, title: "Book bag", publicDescription: "dark school backpack", textEmbedding: [1, 0, 0], textEmbeddingModel: "text-embedding-3-small" };
  const right = { ...found, title: "Rucksack", publicDescription: "navy bag", textEmbedding: [1, 0, 0], textEmbeddingModel: "text-embedding-3-small" };
  assert.equal(scoreReports(left, right).factors.text, 100);
});

test("text vectors from different models fall back to token comparison", () => {
  const left = { ...lost, textEmbedding: [1, 0, 0], textEmbeddingModel: "model-a" };
  const right = { ...found, textEmbedding: [1, 0, 0], textEmbeddingModel: "model-b" };
  assert.equal(scoreReports(left, right).factors.text, tokenSimilarity(`${lost.title} ${lost.publicDescription}`, `${found.title} ${found.publicDescription}`));
});

test("image vectors from different providers use the neutral image score", () => {
  const result = scoreReports(lost, { ...found, imageEmbeddingModel: "different-provider" });
  assert.equal(result.factors.image, 50);
});

test("a dissimilar category receives a weaker score", () => {
  const unrelated: MatchableReport = {
    ...found,
    title: "Blue mathematics textbook",
    category: "Books",
    publicDescription: "Large blue calculus textbook",
    attributes: { colour: "blue" },
    location: { label: "Faculty of Technology" },
    happenedAt: "2026-08-10T11:00:00.000Z",
    imageEmbedding: [-0.2, 0.8, 0.1],
  };
  assert.ok(scoreReports(lost, unrelated).score < scoreReports(lost, found).score);
});

test("tied leaders are ambiguous while one result or a clear leader is not", () => {
  assert.equal(ambiguousLeaders(83, 83), true);
  assert.equal(ambiguousLeaders(83, 66), false);
  assert.equal(ambiguousLeaders(83), false);
  assert.equal(ambiguousLeaders(), false);
});

test("context scoring needs evidence beyond a common item, place and date", () => {
  const key = { ...lost, category: "Keys", title: "Keys", publicDescription: "My keys", attributes: {},
    imageEmbedding: undefined, location: { label: "KDL" } };
  const other = { ...key, type: "found" as const, location: { label: "Kenneth Dike Library" } };
  const generic = scoreReports(key, other, "context-v3");
  assert.equal(generic.factors.location, 100);
  assert.ok(generic.score < 60);
  assert.equal(generic.corroborated, false);
  const specific = scoreReports({ ...key, publicDescription: "Brass keys with a striped cord" },
    { ...other, publicDescription: "Striped cord with brass keys" }, "context-v3");
  assert.ok(specific.score >= 75 && specific.corroborated);
});

test("strong visual similarity cannot override conflicting model or category evidence", () => {
  const a = { ...lost, attributes: { model: "Mini", colour: "grey" } };
  const b = { ...found, attributes: { model: "Max", colour: "gray" } };
  for (const conflict of [b, { ...found, category: "Books" }]) {
    const result = scoreReports(a, conflict, "context-v3");
    assert.ok(result.score < 60);
    assert.equal(result.corroborated, false);
  }
  const compatible = scoreReports(a, { ...b, attributes: { colour: "gray", model: " MINI " } }, "context-v3");
  assert.ok(compatible.score >= 75 && compatible.corroborated);
});
