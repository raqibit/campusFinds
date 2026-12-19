import bcrypt from "bcryptjs";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { University } from "./models/university.js";
import { User } from "./models/user.js";
import { assertSeedAllowed } from "./services/seed-guard.js";

async function seed() {
  assertSeedAllowed(process.env.NODE_ENV, env.MONGODB_URI);
  const seedPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!seedPassword || seedPassword.length < 12) {
    throw new Error("Set SEED_ADMIN_PASSWORD to a private value of at least 12 characters before seeding.");
  }

  await connectDatabase();
  const university = await University.findOneAndUpdate(
    { shortName: "UI" },
    {
      $set: { emailDomain: "ui.edu.ng" },
      $setOnInsert: {
        name: "University of Ibadan",
        shortName: "UI",
        campuses: ["Main Campus"],
        active: true,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  const passwordHash = await bcrypt.hash(seedPassword, 12);
  const admin = await User.findOneAndUpdate(
    { email: "admin@campusfind.local" },
    {
      $setOnInsert: {
        fullName: "CampusFind Administrator",
        email: "admin@campusfind.local",
        matricNumber: "ADMIN-DEMO-001",
        university: university._id,
        role: "admin",
        verified: true,
      },
      $set: { passwordHash },
    },
    { upsert: true, returnDocument: "after" },
  );
  console.log(`Seeded ${university.name} and admin ${admin.email}.`);
  process.exit(0);
}

seed().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
