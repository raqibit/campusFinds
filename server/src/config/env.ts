import dotenv from "dotenv";
import { isAtlasDatabase, isSupabaseStorage } from "./service-locations.js";
import { z } from "zod";

if (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test") {
  dotenv.config({ path: [".env.development.local", ".env.local", ".env.development", ".env"], quiet: true });
}

const schema = z.object({
  CAMPUS_SHORT_NAME: z.string().trim().min(1).max(20).transform(s => s.toUpperCase()).default("UI"),
  CAMPUS_NAME: z.string().trim().min(1).default("University of Ibadan"),
  CAMPUS_EMAIL_DOMAIN: z.string().trim().toLowerCase().default("ui.edu.ng"),
  CAMPUS_STAFF_EMAILS: z.string().default(""),
  FEATURE_STAFF_ACCESS: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  FEATURE_STUDENT_REVIEW: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  STAFF_OWNER_ID: z.string().trim().toLowerCase().default(""),
  STAFF_MFA_KEY: z.string().trim().default(""),
  CAMPUS_REPORTING_STATIONS: z.string().max(1000).default(""),
  FEATURE_BELONGINGS: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  FEATURE_RECOVERY_TAGS: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  MATCH_SCORING_VERSION: z.enum(["baseline-v1", "available-evidence-v2", "context-v3"]).default("context-v3"),
  MATCH_CANDIDATE_THRESHOLD: z.coerce.number().int().min(0).max(100).default(60),
  MATCH_ALERT_THRESHOLD: z.coerce.number().int().min(0).max(100).default(75),
  CHAT_RETENTION_DAYS: z.preprocess(value => value === "" ? undefined : value, z.coerce.number().int().min(1).max(3650).optional()),
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  MONGODB_URI: z.string().trim(),
  JWT_SECRET: z.string().min(32),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173,http://localhost:3000,http://127.0.0.1:3000"),
  FEATURE_PRIVATE_CLUE_AI: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  LOCAL_AI_URL: z.string().url().optional().or(z.literal("")),
  LOCAL_AI_MODE: z.enum(["shadow", "live"]).default("shadow"),
  IMAGE_EMBEDDING_API_URL: z.string().url().optional().or(z.literal("")),
  IMAGE_EMBEDDING_API_KEY: z.string().optional(),
  IMAGE_EMBEDDING_MODEL: z.string().trim().min(1).default("external-image-embedding"),
  FEATURE_AI_DESCRIPTIONS: z.enum(["true", "false"]).default("false").transform(value => value === "true"),
  CLOUDFLARE_ACCOUNT_ID: z.string().trim().regex(/^[a-f0-9]{32}$/i).optional().or(z.literal("")),
  CLOUDFLARE_AI_TOKEN: z.string().trim().max(500).optional(),
  CLOUDFLARE_AI_MODEL: z.enum(["@cf/google/gemma-4-26b-a4b-it", "@cf/meta/llama-4-scout-17b-16e-instruct"]).default("@cf/meta/llama-4-scout-17b-16e-instruct"),
  AI_DESCRIPTION_DAILY_LIMIT: z.coerce.number().int().min(1).max(100).default(50),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_EMBEDDING_MODEL: z.string().default("text-embedding-3-small"),
  API_PUBLIC_URL: z.string().url().default("http://localhost:5000"),
  UPLOAD_STORAGE: z.literal("s3").default("s3"),
  S3_ENDPOINT: z.string().url().optional().or(z.literal("")),
  S3_PUBLIC_ENDPOINT: z.string().url().optional().or(z.literal("")),
  S3_REGION: z.string().default("us-east-1"),
  S3_BUCKET: z.string().default("campusfind"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  VAPID_PUBLIC_KEY: z.string().trim().regex(/^B[A-Za-z0-9_-]{86}$/).optional().or(z.literal("")),
  VAPID_PRIVATE_KEY: z.string().trim().regex(/^[A-Za-z0-9_-]{43}$/).optional().or(z.literal("")),
  VAPID_SUBJECT: z.string().trim().regex(/^(mailto:|https:\/\/)\S+$/).optional().or(z.literal("")),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASSWORD: z.string().optional(),
  EMAIL_FROM: z.preprocess(value => value === "" ? undefined : value, z.string().trim().email().optional()),
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  APPLE_PRIVATE_KEY: z.string().optional(),
  AUTH_CALLBACK_URL: z.string().url().optional(),
  AUTH_COOKIE_SAME_SITE: z.enum(["lax", "none", "strict"]).default("lax"),
});

export function parseEnv(source: NodeJS.ProcessEnv = process.env) {
  const result = schema.superRefine((config, context) => {
    if (config.FEATURE_STUDENT_REVIEW && !config.FEATURE_STAFF_ACCESS) {
      context.addIssue({ code: "custom", path: ["FEATURE_STUDENT_REVIEW"], message: "Requires the managed staff workspace." });
    }
    if (config.FEATURE_STAFF_ACCESS) {
      if (!/^[a-f\d]{24}$/.test(config.STAFF_OWNER_ID)) {
        context.addIssue({ code: "custom", path: ["STAFF_OWNER_ID"], message: "Choose one verified account by its MongoDB ID." });
      }
      const key = Buffer.from(config.STAFF_MFA_KEY, "base64url");
      if (key.length !== 32 || key.toString("base64url") !== config.STAFF_MFA_KEY || config.STAFF_MFA_KEY === config.JWT_SECRET) {
        context.addIssue({ code: "custom", path: ["STAFF_MFA_KEY"], message: "A separate random 32-byte base64url key is required." });
      }
    }
    if (config.CAMPUS_SHORT_NAME !== "UI" && (config.CAMPUS_EMAIL_DOMAIN === "ui.edu.ng" || config.CAMPUS_NAME === "University of Ibadan")) {
      context.addIssue({ code: "custom", message: "Set a distinct institution name and email domain for this campus." });
    }
    if (config.MATCH_ALERT_THRESHOLD < config.MATCH_CANDIDATE_THRESHOLD) {
      context.addIssue({ code: "custom", path: ["MATCH_ALERT_THRESHOLD"], message: "The alert threshold must be at least the candidate threshold." });
    }
    const origins = config.CLIENT_ORIGIN.split(",").map((origin) => origin.trim());
    if (!origins.length || origins.some((origin) => {
      try {
        const parsed = new URL(origin);
        return !["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin;
      } catch {
        return true;
      }
    })) {
      context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "CLIENT_ORIGIN must be a comma-separated list of exact HTTP origins." });
    }
    if (config.NODE_ENV === "test" && Boolean(config.S3_ACCESS_KEY_ID) !== Boolean(config.S3_SECRET_ACCESS_KEY)) {
      context.addIssue({ code: "custom", path: ["S3_ACCESS_KEY_ID"], message: "Set both S3 access credentials or use the host's default credential provider." });
    }
    const vapid = [config.VAPID_PUBLIC_KEY, config.VAPID_PRIVATE_KEY, config.VAPID_SUBJECT];
    if (vapid.some(Boolean) && !vapid.every(Boolean)) {
      context.addIssue({ code: "custom", path: ["VAPID_PUBLIC_KEY"], message: "Set the public key, private key and contact for Web Push together." });
    }
    if (Boolean(config.SMTP_USER) !== Boolean(config.SMTP_PASSWORD)) {
      context.addIssue({ code: "custom", path: ["SMTP_USER"], message: "Set both SMTP credentials or use an unauthenticated relay." });
    }
    const appleSettings = [config.APPLE_CLIENT_ID, config.APPLE_TEAM_ID, config.APPLE_KEY_ID, config.APPLE_PRIVATE_KEY];
    if (appleSettings.some(Boolean) && appleSettings.some((value) => !value)) {
      context.addIssue({ code: "custom", path: ["APPLE_CLIENT_ID"], message: "Apple sign-in needs client ID, team ID, key ID and private key." });
    }
    if (config.NODE_ENV !== "test") {
      if (!isAtlasDatabase(config.MONGODB_URI, config.NODE_ENV === "development")) {
        context.addIssue({ code: "custom", path: ["MONGODB_URI"], message: "Use the TLS connection string for MongoDB Atlas. Development requires a database ending in _dev, for example campusfind_dev." });
      }
      if (config.NODE_ENV === "development" && !/(?:^|[-_])dev(?:elopment)?$/i.test(config.S3_BUCKET)) {
        context.addIssue({ code: "custom", path: ["S3_BUCKET"], message: "Use a dedicated development bucket ending in -dev." });
      }
      if (!source.S3_BUCKET?.trim()) {
        context.addIssue({ code: "custom", path: ["S3_BUCKET"], message: "Choose the private Supabase bucket." });
      }
      for (const name of ["S3_ENDPOINT", "S3_PUBLIC_ENDPOINT"] as const) {
        const value = config[name];
        if (name === "S3_PUBLIC_ENDPOINT" && !value) continue;
        if (!value || !isSupabaseStorage(value)) {
          context.addIssue({ code: "custom", path: [name], message: "Use the HTTPS Supabase endpoint ending in /storage/v1/s3." });
        }
      }
      for (const key of ["S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
        if (!config[key]?.trim()) context.addIssue({ code: "custom", path: [key], message: "Required for private Supabase storage." });
      }
    }
    if (config.NODE_ENV === "production") {
      if (config.JWT_SECRET.length < 64) {
        context.addIssue({ code: "custom", path: ["JWT_SECRET"], message: "Production JWT_SECRET must contain at least 64 characters." });
      }
      if (origins.some((origin) => !origin.startsWith("https://"))) {
        context.addIssue({ code: "custom", path: ["CLIENT_ORIGIN"], message: "Production client origins must use HTTPS." });
      }
      if (!config.SMTP_HOST || !config.EMAIL_FROM) {
        context.addIssue({ code: "custom", path: ["SMTP_HOST"], message: "Production email verification requires SMTP_HOST and EMAIL_FROM." });
      }
      if (config.SMTP_HOST?.toLowerCase() === "smtp-relay.brevo.com" && (!config.SMTP_USER || !config.SMTP_PASSWORD)) {
        context.addIssue({ code: "custom", path: ["SMTP_USER"], message: "Brevo requires SMTP authentication credentials." });
      }
      if (config.SMTP_HOST?.toLowerCase() === "smtp-relay.brevo.com" && config.SMTP_SECURE !== (config.SMTP_PORT === 465)) {
        context.addIssue({ code: "custom", path: ["SMTP_SECURE"], message: "Brevo port 465 uses implicit TLS. Use false for STARTTLS on port 2525 or 587." });
      }
    }
    let validApi = false;
    try {
      const api = new URL(config.API_PUBLIC_URL);
      validApi = !api.username && !api.password && api.pathname === "/" && !api.search && !api.hash
        && (api.protocol === "https:" || (config.NODE_ENV !== "production" && api.protocol === "http:"));
    } catch { /* Validation reports the field without including its value. */ }
    if (!validApi) {
      context.addIssue({ code: "custom", path: ["API_PUBLIC_URL"], message: "Set a bare HTTP origin. Production requires HTTPS." });
    }
  }).safeParse({
    ...source,
    // Trust only the immediate ingress on Render. Direct deployments default to zero.
    TRUST_PROXY_HOPS: source.TRUST_PROXY_HOPS ??
      (source.NODE_ENV === "production" && source.RENDER === "true" ? 1 : 0),
    // Test fixtures own their connection. Empty strings also let Zod report missing services together.
    MONGODB_URI: source.NODE_ENV === "test" ? "" : source.MONGODB_URI ?? "",
    JWT_SECRET: source.JWT_SECRET ?? "",
    API_PUBLIC_URL: source.API_PUBLIC_URL?.trim() || source.RENDER_EXTERNAL_URL?.trim() || undefined,
  });
  if (!result.success) {
    const fields = result.error.issues.map(issue => {
      const key = issue.path.join(".") || "campus settings";
      return issue.code === "custom" ? `${key} (${issue.message})` : `${key} (missing or invalid)`;
    });
    throw new Error(`Invalid CampusFind API configuration. ${fields.join(" ")}`);
  }
  return result.data;
}

export const env = parseEnv();
