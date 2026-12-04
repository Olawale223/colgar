import { createHmac } from "node:crypto";
import { SignJWT } from "jose";
import { NextResponse, type NextRequest } from "next/server";
import { consumeRequestLimit, isRecord, readJson, RequestInputError } from "@/lib/server/http";
import { getRuntimeEnv, mongoCommand } from "@/lib/server/mongo-store";
import { isValidStaffPassword, verifyStaffPassword } from "@/lib/server/password-hash";
import { decryptTotpSecret, verifyTotpCode } from "@/lib/server/staff-totp";
import { STAFF_SESSION_COOKIE } from "@/lib/server/staff-session";

type LoginEnv = {
  RATE_LIMIT_SECRET?: string;
  ADMIN_SESSION_SECRET?: string;
  ADMIN_MFA_ENCRYPTION_KEY?: string;
};

type StaffCredentialRecord = {
  email: string;
  role: string;
  enabled: boolean;
  password_hash?: string;
  totp_secret_encrypted?: string;
  totp_last_counter?: number;
};

const SESSION_ISSUER = "colgar-admin";
const SESSION_AUDIENCE = "colgar-admin";
const SESSION_SECONDS = 8 * 60 * 60;
const DUMMY_HASH = "pbkdf2-sha256$600000$" + "00".repeat(16) + "$" + "00".repeat(32);
const noStore = { "Cache-Control": "no-store" };

function response(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: noStore });
}

export async function POST(request: NextRequest) {
  try {
    if (!await consumeRequestLimit(request, "admin-login", 20, 900)) {
      return response("Too many sign-in attempts. Try again later.", 429);
    }

    const body = await readJson(request, 4_000);
    if (!isRecord(body)
      || typeof body.email !== "string"
      || typeof body.password !== "string"
      || typeof body.code !== "string") {
      return response("Enter your staff email, password, and 6-digit authenticator code.", 400);
    }
    const email = body.email.trim().toLowerCase();
    const password = body.password;
    const code = body.code.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length > 128 || !/^\d{6}$/.test(code)) {
      return response("Enter your staff email, password, and 6-digit authenticator code.", 400);
    }
    const env = await getRuntimeEnv() as LoginEnv;
    const rateLimitSecret = env.RATE_LIMIT_SECRET;
    if (!rateLimitSecret || rateLimitSecret.length < 32) {
      return response("Admin sign-in is not configured.", 503);
    }
    const accountKey = createHmac("sha256", rateLimitSecret).update(email).digest("hex");
    if (!await consumeRequestLimit(request, "admin-login:" + accountKey, 5, 900)) {
      return response("Too many sign-in attempts. Try again later.", 429);
    }

    const sessionSecret = env.ADMIN_SESSION_SECRET;
    const encryptionSecret = env.ADMIN_MFA_ENCRYPTION_KEY;
    if (!sessionSecret || sessionSecret.length < 32 || !encryptionSecret || encryptionSecret.length < 32) {
      console.error("Admin sign-in secrets are not configured.");
      return response("Admin sign-in is not configured.", 503);
    }

    const staff = await mongoCommand<StaffCredentialRecord | null>({
      action: "findOne",
      collection: "staff",
      filter: { email, enabled: true },
      projection: { email: 1, role: 1, enabled: 1, password_hash: 1, totp_secret_encrypted: 1, totp_last_counter: 1 }
    });
    if (!staff?.password_hash || !staff.totp_secret_encrypted) {
      await verifyStaffPassword(password, DUMMY_HASH);
      return response("Email, password, or authenticator code is incorrect.", 401);
    }
    if (!["admin", "content_editor", "finance_manager"].includes(staff.role)) {
      await verifyStaffPassword(password, DUMMY_HASH);
      return response("Email, password, or authenticator code is incorrect.", 401);
    }

    if (!await verifyStaffPassword(password, staff.password_hash) || !isValidStaffPassword(password)) {
      return response("Email, password, or authenticator code is incorrect.", 401);
    }

    const totpSecret = await decryptTotpSecret(staff.totp_secret_encrypted, encryptionSecret);
    const matchingCounter = await verifyTotpCode(totpSecret, code);
    if (matchingCounter === null) {
      return response("Email, password, or authenticator code is incorrect.", 401);
    }

    const counterUpdate = await mongoCommand<{ matchedCount?: number }>({
      action: "updateOne",
      collection: "staff",
      filter: {
        email,
        enabled: true,
        $or: [
          { totp_last_counter: { $exists: false } },
          { totp_last_counter: { $lt: matchingCounter } }
        ]
      },
      update: { $set: { totp_last_counter: matchingCounter } }
    });
    if (!counterUpdate.matchedCount) {
      return response("That authenticator code has already been used. Try the next code.", 401);
    }

    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(SESSION_ISSUER)
      .setAudience(SESSION_AUDIENCE)
      .setSubject(email)
      .setIssuedAt()
      .setExpirationTime(SESSION_SECONDS.toString() + "s")
      .sign(new TextEncoder().encode(sessionSecret));
    const result = NextResponse.json({ ok: true }, { headers: noStore });
    result.cookies.set(STAFF_SESSION_COOKIE, token, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "strict",
      path: "/",
      maxAge: SESSION_SECONDS
    });
    return result;
  } catch (error) {
    if (error instanceof RequestInputError) return response(error.message, error.status);
    console.error("Colgar staff sign-in could not be completed.", error);
    return response("Sign-in is temporarily unavailable. Please try again.", 503);
  }
}
