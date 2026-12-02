import { cookies } from "next/headers";

export type StaffRole =
  | "CLINICAL_TRIAGE_LEAD"
  | "TRIAGE_NURSE"
  | "CARE_COORDINATOR"
  | "CLINIC_ADMIN"
  | "READ_ONLY_REVIEWER";

export interface UserSession {
  username: string;
  name: string;
  role: StaffRole;
  hospital: string;
  isLoggedIn: boolean;
  loginTime: string;
}

const AUTH_COOKIE_NAME = "medisense_session";

interface StaffAccountConfig {
  username: string;
  password: string;
  name: string;
  role: StaffRole;
}

function getConfiguredAccounts(): StaffAccountConfig[] {
  return [
    {
      username: process.env.MEDISENSE_ADMIN_USER || "trashika",
      password: process.env.MEDISENSE_ADMIN_PASSWORD || "trash#123",
      name: "Dr. Trashika (Clinical Lead)",
      role: "CLINICAL_TRIAGE_LEAD",
    },
    {
      username: "coordinator",
      password: process.env.MEDISENSE_COORD_PASSWORD || "coord#123",
      name: "Priya Nair (Care Coordinator)",
      role: "CARE_COORDINATOR",
    },
    {
      username: "nurse",
      password: process.env.MEDISENSE_NURSE_PASSWORD || "nurse#123",
      name: "Elena Vance (Triage Nurse)",
      role: "TRIAGE_NURSE",
    },
    {
      username: "auditor",
      password: process.env.MEDISENSE_AUDITOR_PASSWORD || "audit#123",
      name: "Quality Reviewer (Read-Only)",
      role: "READ_ONLY_REVIEWER",
    },
  ];
}

export function getExpectedCredentials() {
  const admin = getConfiguredAccounts()[0];
  return {
    username: admin.username,
    password: admin.password,
  };
}

export function verifyCredentials(u: string, p: string): boolean {
  const accounts = getConfiguredAccounts();
  return accounts.some(
    (acc) => acc.username === u.trim() && acc.password === p.trim()
  );
}

export function canCoordinateCare(role: StaffRole): boolean {
  return role !== "READ_ONLY_REVIEWER";
}

export function canConfigureThresholds(role: StaffRole): boolean {
  return role === "CLINICAL_TRIAGE_LEAD" || role === "CLINIC_ADMIN";
}

export function canViewUnmaskedPhi(role: StaffRole): boolean {
  return (
    role === "CLINICAL_TRIAGE_LEAD" ||
    role === "CLINIC_ADMIN" ||
    role === "TRIAGE_NURSE" ||
    role === "CARE_COORDINATOR"
  );
}

export async function getCurrentUser(): Promise<UserSession | null> {
  const cookieStore = cookies();
  const sessionCookie = cookieStore.get(AUTH_COOKIE_NAME);

  if (!sessionCookie || !sessionCookie.value) {
    return null;
  }

  try {
    const raw = Buffer.from(sessionCookie.value, "base64").toString("utf-8");
    const parsed = JSON.parse(raw);
    const validUsernames = getConfiguredAccounts().map((a) => a.username);
    if (parsed.isLoggedIn && validUsernames.includes(parsed.username)) {
      return parsed;
    }
  } catch (e) {
    return null;
  }

  return null;
}

export async function createSession(username: string): Promise<UserSession> {
  const cookieStore = cookies();
  const account =
    getConfiguredAccounts().find((a) => a.username === username.trim()) ||
    getConfiguredAccounts()[0];

  const session: UserSession = {
    username: account.username,
    name: account.name,
    role: account.role,
    hospital: "HexaClinic",
    isLoggedIn: true,
    loginTime: new Date().toISOString(),
  };

  const encoded = Buffer.from(JSON.stringify(session)).toString("base64");

  cookieStore.set(AUTH_COOKIE_NAME, encoded, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12, // 12 hours
  });

  return session;
}

export async function clearSession(): Promise<void> {
  const cookieStore = cookies();
  cookieStore.delete(AUTH_COOKIE_NAME);
}
