import type { mongo } from "mongoose";
import { env } from "../config/env.js";
import { pendingMigrations, runMigrations, verifyMigrations } from "../migrations/runner.js";
import { bindCampusDatabase, findActiveCampus, hasActiveWorkspace } from "./campus-workspace.js";
import { University } from "../models/university.js";

// All entry points share the same workspace and migration contract.
export async function initializeDatabase(db: mongo.Db) {
  await bindCampusDatabase();
  const applied = await runMigrations(db);
  if (!await hasActiveWorkspace(db, env.CAMPUS_SHORT_NAME)) throw new Error("CAMPUS_RECONCILIATION_REQUIRED");
  return applied;
}

export async function requireInitializedDatabase(db: mongo.Db) {
  const [active, pending] = await Promise.all([
    hasActiveWorkspace(db, env.CAMPUS_SHORT_NAME),
    pendingMigrations(db),
  ]);
  if (!active || pending.length) throw new Error("DATABASE_NOT_INITIALIZED");
}

// A maintenance job must not provision, rebind, or repair the database it inspects.
export async function maintenanceWorkspace(db: mongo.Db) {
  const state = await verifyMigrations(db, env.CAMPUS_SHORT_NAME);
  if (!state.campusBound || state.pending.length || state.missingIndexes.length ||
      await University.exists({ shortName: { $ne: env.CAMPUS_SHORT_NAME } })) {
    throw new Error("DATABASE_NOT_INITIALIZED");
  }
  return findActiveCampus().select("createdAt").lean().orFail();
}

// A connected MongoDB socket can outlive the database. Share one bounded,
// read-only check across requests, with no polling when there is no traffic.
export function databaseReadiness(db: mongo.Db, now = Date.now) {
  let nextCheck = 0;
  let ready = false;
  let inFlight: Promise<boolean> | undefined;
  return function check() {
    if (inFlight) return inFlight;
    if (now() < nextCheck) return Promise.resolve(ready);
    inFlight = requireInitializedDatabase(db)
      .then(() => true, () => false)
      .then(result => {
        ready = result;
        nextCheck = now() + (ready ? 30_000 : 2_000);
        inFlight = undefined;
        return ready;
      });
    return inFlight;
  };
}
