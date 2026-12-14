import assert from "node:assert/strict";
import test from "node:test";
import type { ApiReport } from "../../lib/api";

test("older reports remain readable and managed images follow the active proxy", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "/api";
  process.env.NEXT_PUBLIC_SAME_ORIGIN_API = "true";
  const { mapApiReport } = await import("../../lib/report-mapping");
  const older = {
    _id: "older", type: "lost", category: "Wallet", title: 99, location: null, happenedAt: "unknown",
    imageUrls: [null, "https://old.example.org/api/uploads/public?key=report-media%2Fphoto.webp", "https://images.example.org/second.jpg"],
  } as unknown as ApiReport;
  const item = mapApiReport(older);
  assert.equal(item.date, "Date unknown");
  assert.equal(item.happenedAt, null);
  assert.equal(item.locationUnknown, true);
  assert.equal(item.title, "Wallet");
  assert.equal(item.description, "");
  assert.deepEqual(item.images, ["/api/uploads/public?key=report-media%2Fphoto.webp", "https://images.example.org/second.jpg"]);
  const unknown = mapApiReport({ ...older, category: "Legacy" as ApiReport["category"] });
  assert.equal(unknown.category, "Other");
  assert.equal(unknown.title, "Campus item");
});
