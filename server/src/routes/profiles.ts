import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import { z } from "zod";
import {
  avatarStyles, campusMemberScopes, profileAccents, profileBannerSize, profileImageMaxBytes, profileThemes, profileVisibilities, resolveProfileTheme,
  type ProfileDetails,
} from "../config/profile-options.js";
import { asyncRoute, AppError } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";
import { CampusFollow } from "../models/campus-follow.js";
import { sharedCampusProfiles, User, type UserDocument } from "../models/user.js";

const router = Router();
const memberId = z.string().regex(/^[a-f\d]{24}$/i).transform(id => id.toLowerCase());
const followLimiter = rateLimit({
  windowMs: 60_000,
  limit: 45,
  keyGenerator: request => request.auth!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "FOLLOW_RATE_LIMITED", message: "Wait a moment before updating more follows." } },
});
const editor = z.object({
  fullName: z.string().trim().min(3).max(80).optional(),
  status: z.string().trim().max(60).optional(),
  bio: z.string().trim().max(320).optional(),
  course: z.string().trim().max(100).optional(),
  career: z.string().trim().max(160).optional(),
  avatar: z.enum(avatarStyles).optional(),
  visibility: z.enum(profileVisibilities).optional(),
  accent: z.enum(profileAccents).optional(),
  theme: z.enum([...profileThemes, "warm", "bright"]).transform(resolveProfileTheme).optional(),
  photoAction: z.enum(["keep", "remove"]).optional(),
  bannerAction: z.enum(["keep", "remove"]).optional(),
}).strict();

function sharedProfile(id: string | string[] | undefined, university: string) {
  return { _id: memberId.parse(id), ...sharedCampusProfiles(university) };
}

function profileUnavailable() {
  return new AppError(404, "This member has not shared a campus profile.", "PROFILE_NOT_FOUND");
}

async function normalizeImage(file: Express.Multer.File, kind: "photo" | "banner") {
  try {
    const image = sharp(file.buffer, { limitInputPixels: 25_000_000 });
    const { format } = await image.metadata();
    if (!format || !["jpeg", "png", "webp"].includes(format)) throw new Error("Unsupported image format");
    image.rotate();
    if (kind === "banner") return await image.resize({ ...profileBannerSize, fit: "cover" }).flatten({ background: "#e3ebe5" }).webp({ quality: 80 }).toBuffer();
    return await image.resize(256, 256, { fit: "cover" }).flatten({ background: "#f5eee4" }).jpeg({ quality: 78 }).toBuffer();
  } catch {
    throw new AppError(415, `Choose a JPG, PNG, or WebP ${kind} up to 4 MB.`, kind === "photo" ? "INVALID_PROFILE_PHOTO" : "INVALID_PROFILE_BANNER");
  }
}

function profileData(user: Pick<UserDocument, "fullName" | "profile">): ProfileDetails {
  return {
    fullName: user.fullName,
    status: user.profile?.status ?? "",
    bio: user.profile?.bio ?? "",
    course: user.profile?.course ?? "",
    career: user.profile?.career ?? "",
    avatar: user.profile?.avatar ?? "initials",
    visibility: user.profile?.visibility ?? "private",
    accent: user.profile?.accent ?? "blue",
    theme: resolveProfileTheme(user.profile?.theme),
    ...(user.profile?.photo ? { photo: user.profile.photo } : {}),
    ...(user.profile?.bannerVersion ? { bannerVersion: user.profile.bannerVersion } : {}),
  };
}

router.use(requireAuth);
router.use((_request, response, next) => {
  response.set("Cache-Control", "private, no-store");
  next();
});

router.get("/", asyncRoute(async (request, response) => {
  const { q, scope, page, limit } = z.object({
    q: z.string().trim().max(100).default(""),
    scope: z.enum(campusMemberScopes).default("campus"),
    page: z.coerce.number().int().min(1).max(500).default(1),
    limit: z.coerce.number().int().min(1).max(24).default(12),
  }).parse(request.query);
  const { universityId: university, userId: follower } = request.auth!;
  const following = scope === "following" ? await CampusFollow.distinct("member", { university, follower }) : undefined;
  const terms = q ? q.split(/\s+/u).map(term => {
    const literal = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    return { $or: [{ fullName: literal }, { "profile.course": literal }, { "profile.career": literal }] };
  }) : [];
  const filter = {
    ...sharedCampusProfiles(university),
    _id: { $ne: follower, ...(following && { $in: following }) },
    ...(terms.length && { $and: terms }),
  };
  const collation = { locale: "en", strength: 2 } as const;
  const [members, total] = await Promise.all([
    User.find(filter).select("fullName +profile").collation(collation).sort({ fullName: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter).collation(collation),
  ]);
  const followedIds = new Set((following ?? await CampusFollow.distinct("member", {
    university, follower, member: { $in: members.map(member => member._id) },
  })).map(String));
  const data = members.map(member => {
    const { fullName, avatar, photo, course, career } = profileData(member);
    return { id: member._id, fullName, avatar, photo, course, career, isFollowing: followedIds.has(String(member._id)) };
  });
  response.json({ data, meta: { page, limit, total } });
}));

router.get("/me", asyncRoute(async (request, response) => {
  const user = await User.findById(request.auth!.userId).select("fullName +profile").lean();
  if (!user) throw new AppError(404, "Profile not found.", "PROFILE_NOT_FOUND");
  response.json({ data: profileData(user) });
}));

router.patch("/me",
  rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: "draft-8", legacyHeaders: false }),
  multer({ storage: multer.memoryStorage(), limits: { fileSize: profileImageMaxBytes, files: 2, fields: 11, fieldSize: 16_384 } })
    .fields([{ name: "photo", maxCount: 1 }, { name: "banner", maxCount: 1 }]),
  asyncRoute(async (request, response) => {
    const { fullName, photoAction, bannerAction, ...profile } = editor.parse(request.body);
    const files = request.files as Record<string, Express.Multer.File[]> | undefined;
    const photo = files?.photo?.[0];
    const banner = files?.banner?.[0];
    const updates: Record<string, string | Buffer> = {};
    const removed: Record<string, 1> = {};
    if (fullName !== undefined) updates.fullName = fullName;
    for (const [key, value] of Object.entries(profile)) updates[`profile.${key}`] = value;
    if (photo) {
      const image = await normalizeImage(photo, "photo");
      updates["profile.photo"] = `data:image/jpeg;base64,${image.toString("base64")}`;
    } else if (photoAction === "remove") removed["profile.photo"] = 1;
    if (banner) {
      const image = await normalizeImage(banner, "banner");
      updates.profileBanner = image;
      updates["profile.bannerVersion"] = createHash("sha256").update(image).digest("hex").slice(0, 16);
    } else if (bannerAction === "remove") {
      removed.profileBanner = 1;
      removed["profile.bannerVersion"] = 1;
    }
    const user = await User.findOneAndUpdate({ _id: request.auth!.userId, suspendedAt: null }, { $set: updates, $unset: removed }, { returnDocument: "after", runValidators: true })
      .select("fullName +profile").lean();
    if (!user) throw new AppError(404, "Profile not found.", "PROFILE_NOT_FOUND");
    response.json({ data: profileData(user) });
  }),
);

router.get("/:id/banner", asyncRoute(async (request, response) => {
  const { id } = request.params;
  const filter = id === "me" ? { _id: request.auth!.userId, suspendedAt: null } : sharedProfile(id, request.auth!.universityId);
  const user = await User.findOne(filter).select("profileBanner");
  if (!user?.profileBanner) throw new AppError(404, "Profile banner not found.", "PROFILE_BANNER_NOT_FOUND");
  response.type("image/webp").send(user.profileBanner);
}));

router.put("/:id/follow", followLimiter, asyncRoute(async (request, response) => {
  const { universityId: university, userId: follower } = request.auth!;
  const target = sharedProfile(request.params.id, university);
  if (target._id === follower) throw new AppError(422, "Choose another campus member to follow.", "SELF_FOLLOW");
  if (!await User.exists(target)) throw profileUnavailable();
  const relationship = { university, follower, member: target._id };
  try {
    await CampusFollow.updateOne(relationship, { $setOnInsert: relationship }, { upsert: true });
  } catch (issue) {
    if (!issue || typeof issue !== "object" || !("code" in issue) || issue.code !== 11000) throw issue;
  }
  response.status(204).end();
}));

router.delete("/:id/follow", followLimiter, asyncRoute(async (request, response) => {
  const { universityId: university, userId: follower } = request.auth!;
  await CampusFollow.deleteOne({ university, follower, member: memberId.parse(request.params.id) });
  response.status(204).end();
}));

router.get("/:id", asyncRoute(async (request, response) => {
  const { universityId: university, userId: follower } = request.auth!;
  const user = await User.findOne(sharedProfile(request.params.id, university)).select("fullName +profile").lean();
  if (!user) throw profileUnavailable();
  const isFollowing = Boolean(await CampusFollow.exists({ university, follower, member: user._id }));
  const { fullName, status, bio, course, career, avatar, photo, bannerVersion } = profileData(user);
  response.json({ data: { fullName, status, bio, course, career, avatar, photo, bannerVersion, isFollowing } });
}));

export default router;
