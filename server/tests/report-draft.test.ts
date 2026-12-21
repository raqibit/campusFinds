import assert from "node:assert/strict";
import test from "node:test";
import { clearReportDraft, draftStorageKey, newReportDraft, restoreReportDraft, saveReportDraft } from "../../lib/report-draft";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => { values.delete(key); },
  };
}

test("restores legacy drafts across tabs without copying private fields", () => {
  const local = storage();
  const tab = storage();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: tab });
  const key = draftStorageKey("fixture-account");
  const original = { ...newReportDraft("lost"), title: "Blue bag", privateDetails: "Private clue", latitude: 1, longitude: 2 };
  tab.setItem(key, JSON.stringify(original));
  const { draft, restored } = restoreReportDraft("fixture-account", "lost");
  assert.equal(restored, true);
  assert.equal(draft.title, "Blue bag");
  assert.equal(draft.privateDetails, "");
  assert.equal(draft.latitude, undefined);
  saveReportDraft("fixture-account", { ...draft, privateDetails: "Sensitive ownership evidence" });
  assert.equal(tab.getItem(key), null);
  assert.doesNotMatch(local.getItem(key + ".lost") ?? "", /Private clue|Sensitive ownership evidence|latitude|longitude/);
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage() });
  assert.equal(restoreReportDraft("fixture-account", "lost").draft.submissionId, original.submissionId);
  assert.equal(restoreReportDraft("other-account", "lost").restored, false);
  clearReportDraft("fixture-account");
  assert.equal(restoreReportDraft("fixture-account", "lost").restored, false);
});

test("starting a new found report keeps the station and leaves unrelated drafts alone", () => {
  const local = storage();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: storage() });
  const station = { type: "found" as const, stationId: "library", location: "Kenneth Dike Library" };
  const old = { ...newReportDraft("found"), title: "Bag", privateDetails: "Private test clue" };
  saveReportDraft("guest", old);
  const { restored, draft } = restoreReportDraft("guest", "found", station);
  assert.equal(restored, false);
  assert.equal(draft.location, station.location);
  saveReportDraft("guest", { ...draft, title: "Keys", photoChoice: "photos" });
  const current = restoreReportDraft("guest", "found", station).draft;
  assert.equal(current.submissionId, draft.submissionId);
  assert.equal(current.photoChoice, "photos");
  assert.equal(current.step, 1);
  clearReportDraft("guest", "found", current.submissionId);
  const fresh = newReportDraft("found", station);
  assert.notEqual(fresh.submissionId, current.submissionId);
  assert.equal(fresh.stationId, station.stationId);
  assert.equal(fresh.location, station.location);
  assert.equal(fresh.title, "");
  assert.equal(restoreReportDraft("guest", "found").draft.submissionId, old.submissionId);
  assert.doesNotMatch(local.getItem(draftStorageKey("guest") + ".found") ?? "", /Private test clue/);
  assert.equal(newReportDraft("lost", station).location, "");
});
