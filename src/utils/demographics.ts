// ============================================================================
// Demographics store. The unified intake wizard autosaves these fields to the
// beneficiary; this module keeps the browser-local demo store in sync and
// normalises the JSON shape the server returns.
// ponytail: localStorage-backed demo store; swap to a demographics table + RLS
// in supabase/migrations keeping this API shape.
// ============================================================================

import type { Demographics } from "../types";

export type { Demographics };

export const EMPTY_DEMOGRAPHICS: Demographics = {
  firstName: "", lastName: "", dob: "", gender: "Male", phone: "",
  address: "", nextOfKin: "", nextOfKinPhone: "",
  motherName: "", motherPhone: "", fatherName: "", fatherPhone: "",
  notApplicable: [],
};

const KEY = "www-demographics"; // record of "<firstName> <lastName>" -> Demographics

type Store = Record<string, Demographics>;

function clientKey(d: Pick<Demographics, "firstName" | "lastName">): string {
  return `${d.firstName} ${d.lastName}`.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Coerce server JSON / older stored rows into the current field shape. */
export function normaliseDemographics(raw: unknown): Demographics {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = (key: keyof Demographics): string =>
    typeof row[key] === "string" ? (row[key] as string) : "";
  const na = Array.isArray(row.notApplicable)
    ? row.notApplicable.filter((value): value is string => typeof value === "string")
    : [];
  return {
    firstName: text("firstName"),
    lastName: text("lastName"),
    dob: text("dob"),
    gender: text("gender") || "Male",
    phone: text("phone"),
    address: text("address"),
    nextOfKin: text("nextOfKin"),
    nextOfKinPhone: text("nextOfKinPhone"),
    motherName: text("motherName"),
    motherPhone: text("motherPhone"),
    fatherName: text("fatherName"),
    fatherPhone: text("fatherPhone"),
    notApplicable: na,
  };
}

export function loadDemographics(): Store {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(raw).map(([key, value]) => [key, normaliseDemographics(value)])
    );
  } catch {
    return {};
  }
}

/** Upsert by client name; returns the stored record for later lookup. */
export function saveDemographics(d: Demographics): void {
  if (!d.firstName.trim() || !d.lastName.trim()) return;
  const store = loadDemographics();
  store[clientKey(d)] = d;
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* storage unavailable */
  }
}

/** Biography for a full client name (case/space-insensitive); null when none saved. */
export function findDemographics(fullName: string): Demographics | null {
  const norm = fullName.trim().toLowerCase().replace(/\s+/g, " ");
  if (!norm) return null;
  return loadDemographics()[norm] ?? null;
}

/** Age band derived from date of birth, using the registry's WWW_AGE_BANDS. */
export function ageBandFromDob(dob: string): string {
  if (!dob) return "";
  const birth = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00`) : new Date(dob);
  if (isNaN(birth.getTime()) || birth.getTime() > Date.now()) return "";
  const years = (Date.now() - birth.getTime()) / (365.25 * 24 * 3600 * 1000);
  if (years < 1) return "Below 1 year";
  if (years < 5) return "1-4 years";
  if (years < 10) return "5-9 years";
  if (years < 13) return "10-12 years";
  if (years < 20) return "13-19 years";
  return "Above 20 years";
}
