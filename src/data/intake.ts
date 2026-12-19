// ============================================================================
// Unified intake adapter. One wizard, two backing stores:
//   - Supabase: `search_intake_beneficiaries`, `create_intake_beneficiary`,
//     `save_beneficiary_demographics`, and the atomic `commit_intake` RPC.
//   - Demo: browser-local stores only when DEMO_DATA_ALLOWED. A production
//     build with no backend throws; it never falls back to fixtures here.
// ============================================================================

import { DEMO_DATA_ALLOWED } from "../env";
import { isSupabaseConfigured, requireBackend, requireSupabase } from "../lib/supabase";
import type {
  ClinicalVisitVitals,
  Demographics,
  IntakeClient,
  IntakeClientResult,
  IntakeCommitInput,
  IntakeCommitResult,
  MedicalReviewEntry,
  WwwAgeBand,
} from "../types";
import { WWW_AGE_BANDS } from "../types";
import {
  EMPTY_DEMOGRAPHICS,
  findDemographics,
  loadDemographics,
  normaliseDemographics,
  saveDemographics,
} from "../utils/demographics";
import { isConsentComplete } from "../utils/consent";
import { addMedicalReview } from "../utils/medicalReviews";
import { loadEntries, registerReviewAsVisit } from "../utils/wwwRecords";
import { patients as mockPatients } from "./mockData";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await requireSupabase().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

function normName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normRegistration(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed.toLowerCase() : null;
}

function firstNameOf(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

function lastNameOf(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : "";
}

// ---------------------------------------------------------------------------
// Supabase path
// ---------------------------------------------------------------------------

interface IntakeRow {
  id: string;
  full_name: string;
  registration_number: string | null;
  demographics?: unknown;
  version?: number | null;
  created?: boolean;
}

function mapRow(row: IntakeRow): IntakeClient {
  const demographics = normaliseDemographics(row.demographics);
  if (!demographics.firstName) demographics.firstName = firstNameOf(row.full_name);
  if (!demographics.lastName) demographics.lastName = lastNameOf(row.full_name);
  return {
    id: row.id,
    fullName: row.full_name,
    registrationNumber: row.registration_number,
    demographics,
    version: row.version ?? 1,
  };
}

async function searchServer(query: string): Promise<IntakeClient[]> {
  const rows = await rpc<IntakeRow[]>("search_intake_beneficiaries", { p_query: query });
  return (rows ?? []).map(mapRow);
}

async function createServer(fullName: string, registrationNumber: string | null): Promise<IntakeClientResult> {
  const row = await rpc<IntakeRow>("create_intake_beneficiary", {
    p_full_name: fullName,
    p_registration_number: registrationNumber,
  });
  return { client: mapRow(row), created: Boolean(row.created) };
}

async function saveServer(clientId: string, demographics: Demographics, version: number): Promise<number> {
  const row = await rpc<{ ok: boolean; version: number }>("save_beneficiary_demographics", {
    p_beneficiary_id: clientId,
    p_demographics: demographics,
    p_version: version,
  });
  return row.version;
}

async function commitServer(input: IntakeCommitInput): Promise<IntakeCommitResult> {
  const row = await rpc<{ ok: boolean; id: string; beneficiary_id: string; inserted: boolean }>("commit_intake", {
    p_beneficiary_id: input.clientId,
    p_visit_at: input.visitAt,
    p_facility: input.facility,
    p_status: input.status,
    p_age_band: input.ageBand,
    p_complaints: input.complaints,
    p_allergies: input.allergies,
    p_diagnosis: input.diagnosis,
    p_vitals: input.vitals,
    p_demographics: input.demographics,
    p_beneficiary_version: input.beneficiaryVersion,
    p_consent: input.consent,
    p_idempotency_key: input.idempotencyKey,
    p_folder_id: input.folderId ?? null,
  });
  return { id: row.id, beneficiaryId: row.beneficiary_id, inserted: row.inserted };
}

// ---------------------------------------------------------------------------
// Demo path (browser-local; never used in a production build)
// ---------------------------------------------------------------------------

const DEMO_CLIENTS_KEY = "www-intake-clients";
const DEMO_COMMITS_KEY = "www-intake-commits";

interface DemoStoredClient {
  id: string;
  fullName: string;
  registrationNumber: string | null;
  demographics: Demographics;
  version: number;
}

function demoIntakeAllowed(context: string): boolean {
  if (isSupabaseConfigured) return false;
  if (DEMO_DATA_ALLOWED) return true;
  requireBackend(context);
  return false;
}

function loadDemoStored(): DemoStoredClient[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_CLIENTS_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((row): DemoStoredClient[] => {
      if (!row || typeof row !== "object") return [];
      const r = row as Record<string, unknown>;
      if (typeof r.id !== "string" || typeof r.fullName !== "string") return [];
      return [{
        id: r.id,
        fullName: r.fullName,
        registrationNumber: typeof r.registrationNumber === "string" ? r.registrationNumber : null,
        demographics: normaliseDemographics(r.demographics),
        version: typeof r.version === "number" ? r.version : 1,
      }];
    });
  } catch {
    return [];
  }
}

function saveDemoStored(rows: DemoStoredClient[]): void {
  try {
    localStorage.setItem(DEMO_CLIENTS_KEY, JSON.stringify(rows));
  } catch {
    /* storage unavailable */
  }
}

function demoClientRows(): IntakeClient[] {
  const rows: IntakeClient[] = [];
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const push = (client: IntakeClient) => {
    const key = normName(client.fullName);
    if (!key || seenNames.has(key) || seenIds.has(client.id)) return;
    seenNames.add(key);
    seenIds.add(client.id);
    rows.push(client);
  };

  for (const stored of loadDemoStored()) {
    push({
      id: stored.id,
      fullName: stored.fullName,
      registrationNumber: stored.registrationNumber,
      demographics: stored.demographics,
      version: stored.version,
    });
  }
  for (const patient of mockPatients) {
    const fullName = `${patient.firstName} ${patient.lastName}`.trim();
    push({
      id: `mock:${patient.id}`,
      fullName,
      registrationNumber: patient.mrn,
      demographics: findDemographics(fullName) ?? {
        ...EMPTY_DEMOGRAPHICS,
        firstName: patient.firstName,
        lastName: patient.lastName,
      },
      version: 1,
    });
  }
  for (const entry of loadEntries()) {
    push({
      id: `entry:${entry.id}`,
      fullName: entry.clientName,
      registrationNumber: null,
      demographics: findDemographics(entry.clientName) ?? {
        ...EMPTY_DEMOGRAPHICS,
        firstName: firstNameOf(entry.clientName),
        lastName: lastNameOf(entry.clientName),
      },
      version: 1,
    });
  }
  for (const raw of Object.values(loadDemographics())) {
    const d = normaliseDemographics(raw);
    const fullName = `${d.firstName} ${d.lastName}`.trim();
    push({
      id: `legacy:${normName(fullName)}`,
      fullName,
      registrationNumber: null,
      demographics: d,
      version: 1,
    });
  }
  return rows;
}

function searchDemo(query: string): IntakeClient[] {
  const q = query.trim().toLowerCase();
  const rows = demoClientRows();
  const matched = q
    ? rows.filter((client) =>
        normName(client.fullName).includes(normName(q)) ||
        (normRegistration(client.registrationNumber) ?? "").includes(q)
      )
    : rows;
  return matched
    .sort((a, b) => a.fullName.localeCompare(b.fullName))
    .slice(0, 12);
}

function findDemoCandidate(fullName: string, registrationNumber: string | null): IntakeClient | null {
  const name = normName(fullName);
  const reg = normRegistration(registrationNumber);
  const rows = demoClientRows();
  if (reg) {
    const byNumber = rows.find((client) => normRegistration(client.registrationNumber) === reg);
    if (byNumber) return byNumber;
  }
  return rows.find((client) => normName(client.fullName) === name) ?? null;
}

function createDemo(fullName: string, registrationNumber: string | null): IntakeClientResult {
  const existing = findDemoCandidate(fullName, registrationNumber);
  if (existing) return { client: existing, created: false };
  const demo: DemoStoredClient = {
    id: `intake:${crypto.randomUUID()}`,
    fullName: fullName.trim(),
    registrationNumber: registrationNumber?.trim() || null,
    demographics: {
      ...EMPTY_DEMOGRAPHICS,
      firstName: firstNameOf(fullName),
      lastName: lastNameOf(fullName),
    },
    version: 1,
  };
  const stored = loadDemoStored();
  stored.push(demo);
  saveDemoStored(stored);
  return { client: { ...demo }, created: true };
}

function saveDemo(clientId: string, demographics: Demographics, version: number): number {
  const stored = loadDemoStored();
  let row = stored.find((client) => client.id === clientId);
  if (!row) {
    const known = demoClientRows().find((client) => client.id === clientId);
    if (!known) throw new Error("Client not found. Re-select the client and try again.");
    row = {
      id: known.id,
      fullName: known.fullName,
      registrationNumber: known.registrationNumber,
      demographics: known.demographics,
      version: known.version,
    };
    stored.push(row);
  }
  if (row.version !== version) {
    throw new Error("BENEFICIARY_VERSION_CONFLICT");
  }
  row.demographics = normaliseDemographics(demographics);
  row.version += 1;
  saveDemoStored(stored);
  saveDemographics(row.demographics);
  return row.version;
}

interface DemoCommitRecord {
  id: string;
  beneficiaryId: string;
}

function loadCommits(): Record<string, DemoCommitRecord> {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_COMMITS_KEY) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object") return {};
    const rows: Record<string, DemoCommitRecord> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (value && typeof value === "object") {
        const row = value as Record<string, unknown>;
        if (typeof row.id === "string" && typeof row.beneficiaryId === "string") {
          rows[key] = { id: row.id, beneficiaryId: row.beneficiaryId };
        }
      }
    }
    return rows;
  } catch {
    return {};
  }
}

function ageBandOrEmpty(value: string | null): WwwAgeBand | "" {
  return value && (WWW_AGE_BANDS as readonly string[]).includes(value) ? (value as WwwAgeBand) : "";
}

function commitDemo(input: IntakeCommitInput): IntakeCommitResult {
  // Mirror the server gate before touching any demo store.
  if (!hasClinicalFinding(input.complaints ?? "", input.diagnosis ?? "")) {
    throw new Error("VISIT_FINDINGS_REQUIRED");
  }
  if (!isConsentComplete(input.consent) || !input.consent.recordedAt) {
    throw new Error("CONSENT_REQUIRED");
  }
  const commits = loadCommits();
  const existing = commits[input.idempotencyKey];
  if (existing) {
    if (existing.beneficiaryId !== input.clientId) {
      throw new Error("IDEMPOTENCY_KEY_REUSED");
    }
    return { id: existing.id, beneficiaryId: input.clientId, inserted: false };
  }
  saveDemographics(normaliseDemographics(input.demographics));
  const v = input.vitals;
  const vitalRecord: MedicalReviewEntry["vitals"] = {
    temperatureC: v.tempC,
    spo2Pct: v.spo2Pct,
    bpSystolic: v.bpSys,
    bpDiastolic: v.bpDia,
    pulseBpm: v.pulseBpm,
    respirationRate: v.respRate,
    heightCm: v.heightCm,
    weightKg: v.weightKg,
  };
  const review: MedicalReviewEntry = {
    id: `mr-${crypto.randomUUID()}`,
    clientName: input.clientName,
    diagnosis: input.diagnosis ?? "",
    historyOfEvents: input.complaints ?? "",
    vitals: vitalRecord,
    consent: input.consent,
    savedAt: new Date().toISOString(),
    visitAt: input.visitAt,
    facility: input.facility ?? "",
    status: input.status === "Admitted" || input.status === "Not admitted" ? input.status : "",
    ageBand: ageBandOrEmpty(input.ageBand),
  };
  addMedicalReview(review);
  const visit = registerReviewAsVisit(review);
  commits[input.idempotencyKey] = { id: visit.id, beneficiaryId: input.clientId };
  try {
    localStorage.setItem(DEMO_COMMITS_KEY, JSON.stringify(commits));
  } catch {
    /* storage unavailable */
  }
  return { id: visit.id, beneficiaryId: input.clientId, inserted: true };
}

// ---------------------------------------------------------------------------
// Public adapter surface
// ---------------------------------------------------------------------------

export async function searchIntakeClients(query: string): Promise<IntakeClient[]> {
  if (isSupabaseConfigured) return searchServer(query);
  if (!demoIntakeAllowed("intake search")) return [];
  return searchDemo(query);
}

export async function createIntakeClient(
  fullName: string,
  registrationNumber: string | null
): Promise<IntakeClientResult> {
  if (isSupabaseConfigured) return createServer(fullName.trim(), registrationNumber?.trim() || null);
  if (!demoIntakeAllowed("intake create")) throw new Error("Intake is unavailable.");
  return createDemo(fullName, registrationNumber);
}

export async function saveIntakeDemographics(input: {
  clientId: string;
  demographics: Demographics;
  version: number;
}): Promise<number> {
  if (isSupabaseConfigured) {
    return saveServer(input.clientId, input.demographics, input.version);
  }
  if (!demoIntakeAllowed("intake demographics")) throw new Error("Intake is unavailable.");
  return saveDemo(input.clientId, input.demographics, input.version);
}

export async function commitIntake(input: IntakeCommitInput): Promise<IntakeCommitResult> {
  if (isSupabaseConfigured) return commitServer(input);
  if (!demoIntakeAllowed("intake commit")) throw new Error("Intake is unavailable.");
  return commitDemo(input);
}

/** Shared completeness rule for the wizard review step (kept pure/testable). */
export function hasClinicalFinding(complaints: string, diagnosis: string): boolean {
  return complaints.trim() !== "" || diagnosis.trim() !== "";
}

export function validateVitalPair(vitals: Pick<ClinicalVisitVitals, "bpSys" | "bpDia">): boolean {
  return (vitals.bpSys === null) === (vitals.bpDia === null);
}
