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
