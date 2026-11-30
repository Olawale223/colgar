import { jwtVerify } from "jose";
import { cookies } from "next/headers";
import { getRuntimeEnv, mongoCommand } from "@/lib/server/mongo-store";

export type StaffRole = "admin" | "content_editor" | "finance_manager";
export type StaffUser = { id: string; email: string; role: StaffRole };
type StaffRecord = { email: string; role: StaffRole; enabled: boolean };
type AdminAuthEnv = {
  ADMIN_SESSION_SECRET?: string;
};

export const STAFF_SESSION_COOKIE = "colgar_admin_session";
const SESSION_ISSUER = "colgar-admin";
const SESSION_AUDIENCE = "colgar-admin";

export async function getStaffSession(allowedRoles: StaffRole[] = ["admin", "content_editor", "finance_manager"]) {
  const token = (await cookies()).get(STAFF_SESSION_COOKIE)?.value;
  if (!token) return { user: null, error: "Sign in with your staff email and password.", status: 401 };

  let email: string;
  try {
    const env = await getRuntimeEnv() as AdminAuthEnv;
    const secret = env.ADMIN_SESSION_SECRET;
    if (!secret || secret.length < 32) {
      return { user: null, error: "Admin sign-in is not configured.", status: 503 };
    }
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ["HS256"],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE
    });
    if (typeof payload.sub !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.sub)) {
      return { user: null, error: "Your staff session is invalid. Sign in again.", status: 401 };
    }
    email = payload.sub.toLowerCase();
  } catch (error) {
    console.error("Could not verify the Colgar staff session.", error);
    return { user: null, error: "Your staff session could not be verified. Sign in again.", status: 401 };
  }

  let staff: StaffRecord | null;
  try {
    staff = await mongoCommand<StaffRecord | null>({
      action: "findOne",
      collection: "staff",
      filter: { email, enabled: true },
      projection: { email: 1, role: 1, enabled: 1 }
    });
  } catch (error) {
    console.error("Could not load the Colgar staff access record.", error);
    return { user: null, error: "Staff access could not be verified right now.", status: 503 };
  }
  if (!staff || !["admin", "content_editor", "finance_manager"].includes(staff.role)) {
    return { user: null, error: "This account is not authorized for the Admin Studio.", status: 403 };
  }
  if (!allowedRoles.includes(staff.role)) {
    return { user: null, error: "This account is not authorized for this operation.", status: 403 };
  }
  return { user: { id: email, email, role: staff.role }, error: "", status: 200 };
}
