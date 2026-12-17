// ============================================================================
// User directory + roles (RFD §2.2)
// ============================================================================

import { sha256Hex } from "./utils/crypto";
export type Role = "doctor" | "nurse" | "reception" | "admin" | "lab";

export interface WWWUser {
  id: string;
  name: string;
  /** Legacy/primary role column. Prefer `roles` for access decisions. */
  role: Role;
  /** Every active role assigned to this user. A user may hold several. */
  roles: Role[];
  initials: string;
}

// ponytail: hardcoded directory until backend identity exists; passwords not
// checked (demo). Server auth replaces this wholesale.
export const USERS: WWWUser[] = [
  { id: "PHY-0142", name: "Dr. Sarah Chen", role: "doctor", roles: ["doctor"], initials: "SC" },
  { id: "NUR-0307", name: "Nurse Patel", role: "nurse", roles: ["nurse"], initials: "NP" },
  { id: "RCP-0101", name: "Ana Reyes", role: "reception", roles: ["reception"], initials: "AR" },
  { id: "ADM-0001", name: "Facility Admin", role: "admin", roles: ["admin"], initials: "FA" },
  { id: "LAB-0022", name: "Lab Tech Osei", role: "lab", roles: ["lab"], initials: "LO" },
];

/** Which nav destinations each role may see (RFD §2.2 access levels) */
export const ROLE_ROUTES: Record<Role, string[]> = {
  doctor: ["/", "/clients", "/history", "/messages", "/settings"],
  nurse: ["/", "/clients", "/history", "/messages", "/settings"],
  reception: ["/", "/clients", "/messages", "/settings"],
  admin: ["/", "/clients", "/messages", "/settings"],
  lab: ["/", "/clients", "/messages", "/settings"],
};

export function canAccess(role: Role, pathname: string): boolean {
  return canAccessRoles([role], pathname);
}

/**
 * A user may hold several roles; access is the union of what each role allows,
 * mirroring the server, where `role_allows` checks every active role key.
 */
export function canAccessRoles(roles: readonly Role[], pathname: string): boolean {
  if (pathname === "/") return true;
  return roles.some((role) =>
    (ROLE_ROUTES[role] ?? []).some((r) => r !== "/" && pathname.startsWith(r))
  );
}

/** The roles for a user, tolerating older records that only carry `role`. */
export function userRoles(user: { role: string; roles?: readonly string[] } | null | undefined): Role[] {
  if (!user) return [];
  if (user.roles?.length) return user.roles as Role[];
  return [user.role as Role];
}

// ============================================================================
// Multi-account signup (demo, client-only).
// ponytail: no backend/DB in this repo. Accounts live in localStorage with a
// SHA-256 password hash (reuses sha256Hex from utils/crypto — mirrors the
// server shape so the swap is storage-only). Existing hardcoded USERS remain
// as the role directory for the demo login picker. Production model (org/
// members/roles) is documented in Documentation.md §Backend migration.
// ============================================================================

const ACCOUNTS_KEY = "www-accounts";

export interface Account {
  id: string;
  name: string;
  email: string;
  role: Role;
  pwHash: string;
  verified: boolean;
  createdAt: string;
}

function loadAccounts(): Account[] {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "[]") as Account[];
  } catch {
    return [];
  }
}

function saveAccounts(list: Account[]): void {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

export function findAccountByEmail(email: string): Account | undefined {
  const norm = email.trim().toLowerCase();
  return loadAccounts().find((a) => a.email.toLowerCase() === norm);
}

export interface SignupResult {
  ok: boolean;
  error?: string;
  account?: Account;
}

// RFC-5322-lite: non-empty local@domain.tld
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The client-side policy shared by signup and password change. Deliberately
 * minimal: GoTrue owns the real rules, and a second opinion in the UI must never
 * be looser than the server.
 */
export function passwordProblem(password: string): string {
  if (password.length < 10) return "Password must be at least 10 characters.";
  // ponytail: basic weakness gate (no dependency). Server adds breached-password
  // check + Argon2id + full policy.
  const weak = /^(?:password|1234567890|qwerty|abcdefghij)$/i.test(password);
  return weak ? "Choose a less common password." : "";
}

export async function changeAccountPassword(
  accountId: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ error: string }> {
  const account = loadAccounts().find((a) => a.id === accountId);
  if (!account) {
    return { error: "Demo staff accounts have no password to change. Use Create account to try the flow." };
  }
  if ((await sha256Hex(currentPassword)) !== account.pwHash) {
    return { error: "Current password is incorrect." };
  }
  const problem = passwordProblem(newPassword);
  if (problem) return { error: problem };
  if (newPassword === currentPassword) {
    return { error: "Choose a password you have not used here before." };
  }

  const pwHash = await sha256Hex(newPassword);
  saveAccounts(loadAccounts().map((a) => (a.id === accountId ? { ...a, pwHash } : a)));
  return { error: "" };
}

export async function signupAccount(input: {
  name: string;
  email: string;
  role: Role;
  password: string;
}): Promise<SignupResult> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const { role, password } = input;

  if (name.length < 2) return { ok: false, error: "Name is too short." };
  if (!EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
  const weakPassword = passwordProblem(password);
  if (weakPassword) return { ok: false, error: weakPassword };
  if (findAccountByEmail(email)) {
    return { ok: false, error: "An account with this email already exists." };
  }

  const account: Account = {
    id: `ACC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    name,
    email,
    role,
    pwHash: await sha256Hex(password),
    verified: false,
    createdAt: new Date().toISOString(),
  };
  const list = loadAccounts();
  list.push(account);
  saveAccounts(list);
  return { ok: true, account };
}

export async function verifyCredentials(email: string, password: string): Promise<Account | null> {
  const acc = findAccountByEmail(email);
  if (!acc) return null;
  const hash = await sha256Hex(password);
  return hash === acc.pwHash ? acc : null;
}

/**
 * Demo-only: a locally created account is auto-approved on first successful
 * sign-in.
 */
export function markAccountVerified(accountId: string): void {
  const list = loadAccounts().map((a) => (a.id === accountId ? { ...a, verified: true } : a));
  saveAccounts(list);
}

// Build a WWWUser from a signed-up account for the session layer.
export function accountToUser(acc: Account): WWWUser {
  return {
    id: acc.id,
    name: acc.name,
    role: acc.role,
    roles: [acc.role],
    initials: acc.name
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || acc.email.slice(0, 2).toUpperCase(),
  };
}
