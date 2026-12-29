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

test("report labels separate when the item went missing from when it was posted", async () => {
  const { mapApiReport, displayReportLocation, noticedMissing } = await import("../../lib/report-mapping");
  const item = mapApiReport({
    _id: "unknown", type: "lost", category: "Keys", title: "Keys", status: "open", publicDescription: "",
    location: { label: "Location unknown", unknown: true, noticedAt: "In the lecture room" },
    happenedAt: null, createdAt: "2026-12-21T23:30:00Z",
  });
  assert.equal(displayReportLocation(item), "Noticed missing in the lecture room");
  assert.equal(noticedMissing("KDL"), "Noticed missing at KDL");
  assert.equal(item.date, "Posted 22 Dec");
  assert.equal(item.happenedAt, null);
});

test("only known landmark names receive fallback pins and explicit pins take precedence", async () => {
  const { reportPin } = await import("../../lib/nearby-landmarks");
  assert.equal(reportPin({ location: "Law Faculty" })?.landmark, true);
  assert.equal(reportPin({ location: "Faculty of Arts" })?.landmark, true);
  assert.equal(reportPin({ location: "KDL", locationUnknown: true }), null);
  assert.equal(reportPin({ location: "Near a lecture hall" }), null);
  assert.deepEqual(reportPin({ location: "KDL", latitude: 7.441, longitude: 3.899 }),
    { latitude: 7.441, longitude: 3.899, landmark: false });
});
