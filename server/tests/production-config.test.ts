import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { assertTestDatabase } from "./support/test-database.js";

const previousNodeEnv = process.env.NODE_ENV;
const previousJwtSecret = process.env.JWT_SECRET;
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-only-secret-for-config-test-1234567890";
const { parseEnv } = await import("../src/config/env.js");
if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
else process.env.NODE_ENV = previousNodeEnv;
if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
else process.env.JWT_SECRET = previousJwtSecret;

const productionConfig: NodeJS.ProcessEnv = {
  NODE_ENV: "production",
  JWT_SECRET: `production-signing-key-${"x".repeat(64)}`,
  MONGODB_URI: "mongodb+srv://campusfind:example-password@campusfind.example.mongodb.net/campusfind?retryWrites=true&w=majority",
  CLIENT_ORIGIN: "https://campusfind.example.edu.ng",
  API_PUBLIC_URL: "https://api.campusfind.example.edu.ng",
  S3_BUCKET: "campusfind-private-prod",
  S3_ENDPOINT: "https://fixture.storage.supabase.co/storage/v1/s3",
  S3_ACCESS_KEY_ID: "fixture-access", S3_SECRET_ACCESS_KEY: "fixture-secret",
  SMTP_HOST: "smtp.example.edu.ng",
  EMAIL_FROM: "no-reply@campusfind.example.edu.ng",
};

test("accepts explicit production database, storage and mail settings", () => {
  assert.equal(parseEnv(productionConfig).NODE_ENV, "production");
  assert.equal(parseEnv(productionConfig).UPLOAD_STORAGE, "s3");
  assert.throws(() => parseEnv({ ...productionConfig, UPLOAD_STORAGE: "unsupported" }));
});

test("production rejects loopback and non-TLS MongoDB URIs", () => {
  assert.throws(() => parseEnv({
    ...productionConfig,
    MONGODB_URI: "mongodb://127.0.0.1:27017/campusfind?tls=true",
  }));
  assert.throws(() => parseEnv({
    ...productionConfig,
    MONGODB_URI: "mongodb://mongo.example.edu.ng:27017/campusfind",
  }));
});

const developmentConfig = {
  ...productionConfig, NODE_ENV: "development",
  MONGODB_URI: "mongodb+srv://fixture.mongodb.net/campusfind_dev", S3_BUCKET: "campusfind-media-dev",
};

test("development refuses the production database or bucket independently", () => {
  assert.throws(() => parseEnv({ ...developmentConfig, MONGODB_URI: productionConfig.MONGODB_URI }), /MONGODB_URI/);
  assert.throws(() => parseEnv({ ...developmentConfig, S3_BUCKET: productionConfig.S3_BUCKET }), /S3_BUCKET/);
});

test("only Render defaults to one trusted ingress and respects explicit configuration", () => {
  assert.equal(parseEnv(productionConfig).TRUST_PROXY_HOPS, 0);
  assert.equal(parseEnv({ ...productionConfig, RENDER: "true" }).TRUST_PROXY_HOPS, 1);
  assert.equal(parseEnv({ ...productionConfig, RENDER: "true", TRUST_PROXY_HOPS: "0" }).TRUST_PROXY_HOPS, 0);
});

test("production rejects incomplete mail credentials and cleartext custom object-storage endpoints", () => {
  assert.equal(parseEnv({ ...developmentConfig, SMTP_HOST: "", EMAIL_FROM: "" }).EMAIL_FROM, undefined);
  assert.throws(() => parseEnv({ ...productionConfig, EMAIL_FROM: "" }), /EMAIL_FROM/);
  assert.throws(() => parseEnv({ ...productionConfig, SMTP_USER: "mailer" }));
  assert.throws(() => parseEnv({ ...productionConfig, S3_ENDPOINT: "http://storage.example.edu.ng" }));
});

test("production requires explicit infrastructure and sufficiently long JWT signing keys", () => {
  assert.throws(() => parseEnv({ ...productionConfig, MONGODB_URI: undefined }));
  assert.throws(() => parseEnv({ ...productionConfig, S3_BUCKET: undefined }));
  assert.throws(() => parseEnv({ ...productionConfig, JWT_SECRET: "short-production-secret" }));
});

test("Render accepts private Supabase S3 and Brevo STARTTLS and rejects mismatched endpoints", () => {
  const input = {
    ...productionConfig,
    S3_ENDPOINT: "https://fixture.storage.supabase.co/storage/v1/s3",
    S3_REGION: "us-west-2", S3_ACCESS_KEY_ID: "fixture-access-key", S3_SECRET_ACCESS_KEY: "fixture-secret-key",
    SMTP_HOST: "smtp-relay.brevo.com", SMTP_PORT: "2525", SMTP_SECURE: "false",
    SMTP_USER: "fixture", SMTP_PASSWORD: "fixture-password",
  };
  assert.equal(parseEnv(input).SMTP_SECURE, false);
  assert.throws(() => parseEnv({ ...input, SMTP_SECURE: "true" }), /SMTP_SECURE/);
  assert.throws(() => parseEnv({ ...input, S3_ENDPOINT: "https://fixture.supabase.co" }), /S3_ENDPOINT/);
  assert.throws(() => parseEnv({ ...input, S3_PUBLIC_ENDPOINT: "https://fixture.invalid/?token=placeholder" }), /S3_PUBLIC_ENDPOINT/);
});

test("Render supplies the public origin when the explicit setting is absent", () => {
  const render = { ...productionConfig, RENDER_EXTERNAL_URL: "https://example.onrender.com" };
  assert.equal(parseEnv({ ...render, API_PUBLIC_URL: undefined }).API_PUBLIC_URL, render.RENDER_EXTERNAL_URL);
  assert.equal(parseEnv(render).API_PUBLIC_URL, productionConfig.API_PUBLIC_URL);
  assert.throws(() => parseEnv({ ...render, API_PUBLIC_URL: "https://example.onrender.com/api" }), /API_PUBLIC_URL/);
  assert.throws(() => parseEnv({ ...render, API_PUBLIC_URL: "bad-secret" }), issue => {
    return issue instanceof Error && issue.message.includes("API_PUBLIC_URL") && !issue.message.includes("bad-secret");
  });
});

test("development and production require Atlas and private Supabase, without implicit local services", () => {
  for (const NODE_ENV of ["development", "production"]) {
    const configured = NODE_ENV === "development" ? developmentConfig : productionConfig;
    assert.equal(parseEnv(configured).MONGODB_URI, configured.MONGODB_URI);
    for (const MONGODB_URI of [undefined, "mongodb://localhost:27017/demo", "mongodb+srv://example.mongodb.net/dev?tls=false", "mongodb+srv://example.invalid/dev"]) {
      assert.throws(() => parseEnv({ ...configured, MONGODB_URI }), /MONGODB_URI/);
    }
    for (const S3_ENDPOINT of [undefined, "http://localhost:9000", "https://example.invalid/storage/v1/s3"]) {
      assert.throws(() => parseEnv({ ...configured, S3_ENDPOINT }), /S3_ENDPOINT/);
    }
    assert.throws(() => parseEnv({ ...configured, UPLOAD_STORAGE: "unsupported" }), /UPLOAD_STORAGE/);
    assert.throws(() => parseEnv({ ...configured, S3_ACCESS_KEY_ID: undefined }), /S3_ACCESS_KEY_ID/);
    assert.throws(() => parseEnv({ ...configured, S3_SECRET_ACCESS_KEY: undefined }), /S3_SECRET_ACCESS_KEY/);
  }
});

test("test processes cannot inherit an application database or load fixtures into it", () => {
  assert.equal(parseEnv({ ...productionConfig, NODE_ENV: "test" }).MONGODB_URI, "");
  const name = "campusfind_test_" + "e".repeat(32);
  assert.doesNotThrow(() => assertTestDatabase("test", name));
  for (const mode of ["development", "production", undefined]) assert.throws(() => assertTestDatabase(mode, name));
  assert.throws(() => assertTestDatabase("test", "campusfind"));
  assert.throws(() => assertTestDatabase("test", "campusfind_test_demo"));
});

test("a fresh development checkout reports all missing API settings in one pass", () => {
  assert.throws(() => parseEnv({ NODE_ENV: "development" }), error => {
    assert.ok(error instanceof Error);
    for (const key of ["MONGODB_URI", "JWT_SECRET", "S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) {
      assert.equal(error.message.split(key + " (").length, 2, key);
    }
    return true;
  });
});

test("the development launcher checks configuration without starting services or logging credentials", () => {
  const check = (overrides: NodeJS.ProcessEnv) =>
    spawnSync(process.execPath, ["scripts/dev.mjs", "--check"], {
      env: { ...process.env, ...developmentConfig, ...overrides, CI: "true" },
      encoding: "utf8",
      timeout: 60_000,
    });
  const invalid = check({ MONGODB_URI: productionConfig.MONGODB_URI, S3_BUCKET: "" });
  assert.equal(invalid.status, 78);
  assert.match(invalid.stderr, /\.env\.local/);
  assert.match(invalid.stderr, /MONGODB_URI/);
  assert.match(invalid.stderr, /S3_BUCKET/);
  assert.doesNotMatch(invalid.stderr, /example-password|production-signing-key|server[\\/]src[\\/]config/);
  assert.doesNotMatch(invalid.stdout, /sample preview|Starting the CampusFind API/i);
  const valid = check({});
  assert.equal(valid.status, 0);
  assert.match(valid.stdout, /No provider connections were made/);
  assert.doesNotMatch(valid.stdout, /fixture.mongodb.net|fixture-secret|production-signing-key/);
});
