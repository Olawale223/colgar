import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { consumeRequestLimit, isRecord, readJson, RequestInputError } from "@/lib/server/http";
import { getRuntimeEnv, mongoCommand } from "@/lib/server/mongo-store";
import { hashStaffPassword, isValidStaffPassword } from "@/lib/server/password-hash";
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  totpEnrollmentUri,
  verifyTotpCode
} from "@/lib/server/staff-totp";

type RegistrationEnv = {
  ADMIN_MFA_ENCRYPTION_KEY?: string;
};

type PendingStaffRecord = {
  email: string;
  pending_totp_secret_encrypted?: string;
};

const noStore = { "Cache-Control": "no-store" };

function response(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: noStore });
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function findInvite(token: string) {
  return mongoCommand<PendingStaffRecord | null>({
    action: "findOne",
    collection: "staff",
    filter: {
      signup_token_hash: tokenHash(token),
      signup_expires_at: { $gt: new Date().toISOString() },
      enabled: true
    },
    projection: { email: 1, pending_totp_secret_encrypted: 1 }
  });
}

export async function POST(request: NextRequest) {
  try {
    if (!await consumeRequestLimit(request, "staff-register", 10, 900)) {
      return response("Too many account setup attempts. Try again later.", 429);
    }

    const body = await readJson(request, 4_000);
    if (!isRecord(body) || typeof body.action !== "string" || typeof body.token !== "string") {
      throw new RequestInputError("This account setup link is not valid.");
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(body.token)) {
      return response("This account setup link is invalid or has expired.", 410);
    }

    const env = await getRuntimeEnv() as RegistrationEnv;
    const encryptionKey = env.ADMIN_MFA_ENCRYPTION_KEY;
    if (!encryptionKey || encryptionKey.length < 32) {
      console.error("Staff account setup is not configured.");
      return response("Account setup is not configured.", 503);
    }

    const staff = await findInvite(body.token);
    if (!staff) return response("This account setup link is invalid or has expired.", 410);

    if (body.action === "start") {
      let pendingSecret = staff.pending_totp_secret_encrypted;
      if (!pendingSecret) {
        const generatedSecret = generateTotpSecret();
        const encryptedSecret = await encryptTotpSecret(generatedSecret, encryptionKey);
        const updated = await mongoCommand<{ matchedCount?: number }>({
          action: "updateOne",
          collection: "staff",
          filter: {
            signup_token_hash: tokenHash(body.token),
            signup_expires_at: { $gt: new Date().toISOString() },
            pending_totp_secret_encrypted: { $exists: false },
            enabled: true
          },
          update: {
            $set: {
              pending_totp_secret_encrypted: encryptedSecret,
              updated_at: new Date().toISOString()
            }
          }
        });
        if (updated.matchedCount) {
          pendingSecret = encryptedSecret;
        } else {
          pendingSecret = (await findInvite(body.token))?.pending_totp_secret_encrypted;
        }
      }
      if (!pendingSecret) return response("This account setup link is invalid or has expired.", 410);
      const secret = await decryptTotpSecret(pendingSecret, encryptionKey);
      return NextResponse.json({
        email: staff.email,
        secret,
        enrollmentUri: totpEnrollmentUri(staff.email, secret)
      }, { headers: noStore });
    }

    if (body.action !== "complete"
      || typeof body.password !== "string"
      || typeof body.confirmPassword !== "string"
      || typeof body.code !== "string") {
      throw new RequestInputError("Enter your password, confirm it, and enter your authenticator code.");
    }
    if (!isValidStaffPassword(body.password)) {
      throw new RequestInputError("Your password must be between 12 and 128 characters.");
    }
    if (body.password !== body.confirmPassword) {
      throw new RequestInputError("The passwords do not match.");
    }
    const code = body.code.trim();
    if (!/^\d{6}$/.test(code)) {
      throw new RequestInputError("Enter the current 6-digit authenticator code.");
    }
    if (!staff.pending_totp_secret_encrypted) {
      throw new RequestInputError("Start authenticator setup again before completing registration.");
    }

    const secret = await decryptTotpSecret(staff.pending_totp_secret_encrypted, encryptionKey);
    const matchingCounter = await verifyTotpCode(secret, code);
    if (matchingCounter === null) {
      return response("That authenticator code is incorrect. Check your app and try again.", 400);
    }
    const passwordHash = await hashStaffPassword(body.password);
    const now = new Date().toISOString();
    const result = await mongoCommand<{ matchedCount?: number }>({
      action: "updateOne",
      collection: "staff",
      filter: {
        signup_token_hash: tokenHash(body.token),
        signup_expires_at: { $gt: now },
        pending_totp_secret_encrypted: staff.pending_totp_secret_encrypted,
        enabled: true
      },
      update: {
        $set: {
          password_hash: passwordHash,
          totp_secret_encrypted: staff.pending_totp_secret_encrypted,
          totp_last_counter: matchingCounter,
          updated_at: now
        },
        $unset: {
          signup_token_hash: "",
          signup_expires_at: "",
          pending_totp_secret_encrypted: ""
        }
      }
    });
    if (!result.matchedCount) return response("This account setup link has already been used or has expired.", 410);

    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    if (error instanceof RequestInputError) return response(error.message, error.status);
    console.error("Colgar staff account setup could not be completed.", error);
    return response("Account setup is temporarily unavailable. Please try again.", 503);
  }
}
