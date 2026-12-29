import assert from "node:assert/strict";
import test from "node:test";
import type { ApiReport, RecoveryCase } from "../../lib/api";
import { newReportDraft } from "../../lib/report-draft";
import { analysePreview, detailsFromName, draftDescription, photoFields } from "../../lib/found-photo";
import { nearbyLandmarks } from "../../lib/nearby-landmarks";
import { photoLeads } from "../../lib/photo-leads";
import { recoveryTimeline } from "../../lib/recovery-timeline";
import { campusLandmarks } from "../src/config/campus-landmarks";

function preview(width: number, height: number, rgb: number[], background = 222) {
  const pixels = new Uint8ClampedArray(96 * 96 * 4);
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
    const inItem = Math.abs(x - 48) < width / 2 && Math.abs(y - 48) < height / 2;
    const light = background + ((x + 3 * y) % 12);
    pixels.set([...(inItem ? rgb : [light, light, light]), 255], (y * 96 + x) * 4);
  }
  return analysePreview(pixels, 96, 96);
}

test("photo suggestions use foreground colour, handle rotation and abstain on weak scenes", () => {
  const hint = preview(60, 42, [24, 22, 23]);
  assert.equal(hint?.title, "Black wallet");
  assert.match(hint!.description!, /black wallet/);
  assert.equal(preview(42, 60, [108, 63, 32])?.category, "Wallet");
  assert.equal(preview(28, 60, [20, 20, 20])?.category, "Electronics");
  assert.equal(preview(44, 58, [12, 45, 220])?.title, "Blue book");
  assert.equal(preview(64, 40, [242, 245, 243], 30)?.category, "Identity card");
  assert.deepEqual(preview(40, 40, [60, 155, 45]), { colour: "Green" });
  assert.equal(preview(60, 42, [225, 225, 225]), null);
  assert.equal(preview(4, 4, [8, 5, 20]), null);
  assert.equal(preview(100, 100, [0, 0, 0]), null);
});

test("nearby suggestions respect the directory, proximity and unreliable fixes", () => {
  const position = { latitude: 7.44635, longitude: 3.89664, accuracy: 30 };
  const places = nearbyLandmarks(campusLandmarks, position);
  assert.equal(places[0].place.id, "kdl");
  assert.ok(places.length <= 3 && places[0].metres < 15);
  assert.ok(places[1].metres > places[0].metres);
  assert.equal(nearbyLandmarks(campusLandmarks.filter(p => p.id !== "kdl"), position)[0].place.id, "arts");
  assert.deepEqual(nearbyLandmarks(campusLandmarks, { ...position, accuracy: 1250 }), []);
  assert.deepEqual(nearbyLandmarks(campusLandmarks, { ...position, longitude: 4 }), []);
});

test("photo leads exclude inconsistent, closed and sample records and rank corroborating clues", () => {
  const wallet: ApiReport = { _id: "1", title: "Black wallet", category: "Wallet", type: "lost",
    status: "open", publicDescription: "A wallet", location: { label: "KDL" }, happenedAt: "2026-05-21" };
  const leads = photoLeads([
    { ...wallet, _id: "2", happenedAt: null }, { ...wallet, status: "returned" },
    { ...wallet, isSample: true }, { ...wallet, category: "Keys" }, { ...wallet, type: "found" },
    { ...wallet, attributes: { colour: "White" } }, { ...wallet, happenedAt: "2026-05-24" },
    { ...wallet, title: "Leather wallet", happenedAt: null }, wallet,
  ], { colour: "Black", category: "Wallet" }, "2026-05-22");
  assert.deepEqual(leads.map(row => row.report._id), ["1", "2"]);
  assert.equal(leads[0].recent, true);
  assert.deepEqual(photoLeads([wallet], { colour: "Black" }, "2026-05-22"), []);
});

test("timeline separates pickup plans, decline, confirmation and completed collection", () => {
  const example: RecoveryCase = { id: "test", title: "Bag", role: "finder", score: 82, matchStatus: "approved",
    foundReportedAt: "2026-05-01", matchedAt: "2026-05-02", stage: "handover", action: "handover", needsAttention: true,
    claim: { submittedAt: "2026-05-03", reviewedAt: "2026-05-04", status: "approved" },
    handover: { id: "desk", point: "Desk", arrangedAt: "2026-05-04", receivedAt: "2026-05-05", scheduledFor: "2026-05-08" } };
  assert.deepEqual(recoveryTimeline(example).map(e => e.label), [
    "Found report posted", "Possible match identified", "Claim submitted", "Claim approved", "Collection arranged", "Item received at pickup desk",
  ]);
  example.handover!.confirmedAt = "2026-05-06";
  assert.equal(recoveryTimeline(example).at(-1)?.label, "You confirmed the handover");
  example.handover!.completedAt = "2026-05-07";
  assert.equal(recoveryTimeline(example).at(-1)?.label, "Collection confirmed");
  example.handover = undefined;
  example.claim!.status = "rejected";
  assert.equal(recoveryTimeline(example).at(-1)?.label, "Claim declined");
});

test("drafting from a photo preserves manual values and does not infer private evidence", () => {
  const draft = newReportDraft("found");
  const hint = preview(60, 42, [24, 22, 23])!;
  assert.deepEqual(photoFields(draft, {}, new Set(), hint), hint);
  assert.deepEqual(photoFields({ ...draft, category: "Bag" }, {}, new Set(), hint), {});
  assert.deepEqual(photoFields({ ...draft, colour: "Blue" }, {}, new Set(), hint), {});
  const saved = { ...draft, description: "A canvas wallet with a tab." };
  assert.equal(photoFields(saved, {}, new Set(), hint).description, undefined);
  assert.equal(photoFields(draft, {}, new Set(["description"]), hint).description, undefined);
  assert.equal(photoFields({ ...draft, detailsUnknown: true }, {}, new Set(), hint).description, undefined);
  const better = { ...hint, description: "Black wallet with rounded corners." };
  assert.equal(photoFields({ ...draft, ...hint }, hint, new Set(), better).description, better.description);
});

test("text drafting uses only known public attributes and respects uncertain details", () => {
  const draft = { ...newReportDraft("lost"), title: "Shoulder bag", colour: "Blue", privateDetails: "secret tag", location: "Library" };
  assert.equal(draftDescription(draft), "Shoulder bag was lost. The colour is blue.");
  assert.equal(draftDescription({ ...draft, detailsUnknown: true }), "");
  assert.equal(draftDescription({ ...draft, category: "Identity card" }), "");
  assert.equal(draftDescription({ ...draft, model: "serial 123456" }), "");
});

test("a typed name can supply public details when the cover is missing or unclear", () => {
  assert.deepEqual(detailsFromName("Blue laptop bag"), { colour: "Blue", category: "Bag" });
  assert.equal(detailsFromName("Black and white book").colour, undefined);
  assert.equal(detailsFromName("Phone case").category, undefined);
  assert.equal(detailsFromName("Red calculator").category, "Electronics");
});
