import nextEnv from "@next/env";
import { MongoClient } from "mongodb";
import { encryptTotpSecret, generateTotpSecret, totpEnrollmentUri } from "../lib/server/staff-totp.ts";
import { hashStaffPassword, isValidStaffPassword } from "../lib/server/password-hash.ts";

nextEnv.loadEnvConfig(process.cwd());
const [rawEmail, role] = process.argv.slice(2);
const email = rawEmail?.trim().toLowerCase();
const password = process.env.STAFF_PASSWORD;
const roles = new Set(["admin", "content_editor", "finance_manager"]);
const uri = process.env.MONGODB_URI;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role || !roles.has(role)) {
  throw new Error("Usage: npm run staff:provision -- <email> <admin|content_editor|finance_manager> (set STAFF_PASSWORD securely)");
}
if (!uri) throw new Error("Set MONGODB_URI before provisioning staff.");
if (!password || !isValidStaffPassword(password)) {
  throw new Error("Set STAFF_PASSWORD to a password between 12 and 128 characters; do not pass it on the command line.");
}
const mfaEncryptionKey = process.env.ADMIN_MFA_ENCRYPTION_KEY;
if (!mfaEncryptionKey || mfaEncryptionKey.length < 32) {
  throw new Error("Set ADMIN_MFA_ENCRYPTION_KEY to a secret of at least 32 characters.");
}

const passwordHash = await hashStaffPassword(password);
const totpSecret = generateTotpSecret();
const encryptedTotpSecret = await encryptTotpSecret(totpSecret, mfaEncryptionKey);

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
        password_hash: passwordHash,
        totp_secret_encrypted: encryptedTotpSecret,
        updated_at: new Date().toISOString()
      },
      $unset: { totp_last_counter: "" },
      $setOnInsert: { created_at: new Date().toISOString() }
    },
    { upsert: true }
  );
  console.log(`Provisioned ${email} as ${role}.`);
  console.log("Add this authenticator enrollment URI to your authenticator app. Treat it as a secret:");
  console.log(totpEnrollmentUri(email, totpSecret));
} finally {
  await client.close();
}
