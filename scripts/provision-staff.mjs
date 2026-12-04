import { createHash, randomBytes } from "node:crypto";
import nextEnv from "@next/env";
import { MongoClient } from "mongodb";

nextEnv.loadEnvConfig(process.cwd());
const [rawEmail, role] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const roles = new Set(["admin", "content_editor", "finance_manager"]);
const uri = process.env.MONGODB_URI;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role || !roles.has(role)) {
  throw new Error("Usage: npm run staff:provision -- <email> <admin|content_editor|finance_manager>");
}
if (!uri) throw new Error("Set MONGODB_URI before provisioning staff.");
const setupBaseUrl = process.env.ADMIN_SETUP_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL;
if (!setupBaseUrl) throw new Error("Set ADMIN_SETUP_BASE_URL to the Admin Studio origin.");
const setupUrl = new URL(setupBaseUrl);
if (!["http:", "https:"].includes(setupUrl.protocol)) {
  throw new Error("ADMIN_SETUP_BASE_URL must use HTTP or HTTPS.");
}
const setupToken = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(setupToken).digest("hex");
const now = new Date();
const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

const client = new MongoClient(uri);
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "colgar");
  await db.collection("staff").updateOne(
    { email },
    {
      $set: {
        email,
        role,
        enabled: true,
        signup_token_hash: tokenHash,
        signup_expires_at: expiresAt,
        updated_at: now.toISOString()
      },
      $unset: {
        password_hash: "",
        totp_secret_encrypted: "",
        totp_last_counter: "",
        pending_totp_secret_encrypted: ""
      },
      $setOnInsert: { created_at: now.toISOString() }
    },
    { upsert: true }
  );
  setupUrl.pathname = "/admin/register";
  setupUrl.search = new URLSearchParams({ token: setupToken }).toString();
  setupUrl.hash = "";
  console.log(`Created a 7-day account setup invitation for ${email} as ${role}.`);
  console.log("Share this one-time link privately:");
  console.log(setupUrl.toString());
} finally {
  await client.close();
}
