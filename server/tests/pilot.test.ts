import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { blankScorecard, summarizeScorecard } from "../../scripts/pilot-scorecard.mjs";
import { pilotWindow } from "../src/pilot-returns.js";

test("starting another round cannot overwrite recorded observations", async () => {
  const folder = await mkdtemp(join(tmpdir(), "campusfind-pilot-"));
  const path = join(folder, "round.csv");
  const command = fileURLToPath(new URL("../../scripts/pilot-scorecard.mjs", import.meta.url));
  try {
    execFileSync(process.execPath, [command, "--init", path]);
    const recorded = (await readFile(path, "utf8")).replace("P01,report,pending,,,", "P01,report,completed,no,52,");
    await writeFile(path, recorded);
    const retry = spawnSync(process.execPath, [command, "--init", path]);
    assert.equal(retry.status, 1);
    assert.equal(await readFile(path, "utf8"), recorded);
    const summary = JSON.parse(execFileSync(process.execPath, [command, path], { encoding: "utf8" }));
    assert.equal(summary.participantsObserved, 1);
    assert.equal(summary.tasks[0].medianCompletionSeconds, 52);
  } finally {
    await unlink(path).catch(() => {});
    await rmdir(folder);
  }
});

test("the blank pilot has five planned participants and zero observations", () => {
  const summary = summarizeScorecard("\ufeff" + blankScorecard().replaceAll("\n", "\r\n"));
  assert.equal(summary.participants, 5);
  assert.equal(summary.participantsObserved, 0);
  for (const task of summary.tasks) {
    assert.equal(task.pending, 5);
    assert.equal(task.target, "pending");
    assert.equal(task.medianCompletionSeconds, null);
  }
});

test("pilot results retain stopped attempts and count help once per person", () => {
  const trial = blankScorecard().replaceAll("pending,,,", "completed,no,20,")
    .replace("P01,find,completed,no,20,", "P01,find,stopped,yes,180,filter")
    .replace("P01,report,completed,no,20,", "P01,report,completed,yes,40,")
    .replace("P02,report,completed,no,20,", "P02,report,stopped,no,30,publish");
  const scores = summarizeScorecard(trial);
  assert.equal(scores.participantsReceivingHelp, 1);
  const find = scores.tasks.find(row => row.task === "find");
  assert.equal(find.unaided, 4);
  assert.equal(find.target, "met");
  assert.equal(find.stoppedAt.filter, 1);
  const report = scores.tasks.find(row => row.task === "report");
  assert.equal(report.unaided, 3);
  assert.equal(report.completed, 4);
  assert.equal(report.target, "missed");
  assert.equal(report.medianCompletionSeconds, 20);
  assert.ok(!JSON.stringify(scores).includes("P01"));
  assert.equal(summarizeScorecard(trial.replace("P01,find,stopped,yes,180,filter", "P01,find,pending,,,")).tasks.find(row => row.task === "find").target, "pending");
});

test("observation input rejects missing tasks, duplicates and unstructured notes", () => {
  const sheet = blankScorecard();
  assert.throws(() => summarizeScorecard(sheet.replace("P01,find,pending,,,\n", "")), /four task rows/);
  assert.throws(() => summarizeScorecard(sheet + "P01,find,pending,,,\n"), /already/);
  assert.throws(() => summarizeScorecard(sheet.replace("P01,find,pending,,,", "P01,find,stopped,yes,90,private notes")), /stopping step/);
  assert.throws(() => summarizeScorecard(sheet.replace("P01,find,pending,,,", "P01,find,completed,no,,")), /whole seconds/);
});

test("return windows reject invalid dates and include the entire final UTC day", () => {
  assert.throws(() => pilotWindow("2026-02-29", "2026-03-01"));
  assert.throws(() => pilotWindow("2026-12-02", "2026-12-01"));
  assert.equal(pilotWindow("2026-12-01", "2026-12-01").end.toISOString(), "2026-12-02T00:00:00.000Z");
});
