import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Demographics, IntakeCommitInput } from "../types";
import { emptyConsent, sealConsent } from "../utils/consent";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  requireBackend: vi.fn(),
}));

vi.mock("../env", () => ({ DEMO_DATA_ALLOWED: false }));
vi.mock("../lib/supabase", () => ({
  isSupabaseConfigured: true,
  requireSupabase: () => ({ rpc: mocks.rpc }),
  requireBackend: mocks.requireBackend,
}));

import {
  commitIntake,
  createIntakeClient,
  saveIntakeDemographics,
  searchIntakeClients,
} from "./intake";

const demographics: Demographics = {
  firstName: "Ada", lastName: "Lovelace", dob: "1990-01-01", gender: "Female",
  phone: "", address: "", nextOfKin: "", nextOfKinPhone: "",
  motherName: "", motherPhone: "", fatherName: "", fatherPhone: "",
  notApplicable: [],
};

const consent = sealConsent({
  ...emptyConsent(),
  caregiverName: "Ada Lovelace",
  relationship: "Self",
  clinicalCare: true,
  dataUse: true,
  electronicRecords: true,
  childAssent: true,
  method: "signed_paper",
  takenBy: "Nurse A",
}, new Date("2026-12-19T09:00:00.000Z"));

describe("unified intake Supabase adapter", () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.requireBackend.mockReset();
  });

  it("searches beneficiaries and derives names when demographics are empty", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        id: "b-1",
        full_name: "Ada Lovelace",
        registration_number: "REG-9",
        demographics: {},
        version: 4,
      }],
      error: null,
    });

    const rows = await searchIntakeClients("ada");
    expect(mocks.rpc).toHaveBeenCalledWith("search_intake_beneficiaries", { p_query: "ada" });
    expect(rows).toEqual([{
      id: "b-1",
      fullName: "Ada Lovelace",
      registrationNumber: "REG-9",
      demographics: { ...demographics, dob: "", gender: "Male", firstName: "Ada", lastName: "Lovelace", notApplicable: [] },
      version: 4,
    }]);
  });

  it("creates a beneficiary and trims identity fields", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        id: "b-2",
        full_name: "Grace Hopper",
        registration_number: "REG-10",
        demographics: null,
        version: null,
        created: true,
      },
      error: null,
    });

    const result = await createIntakeClient("  Grace Hopper ", " REG-10 ");
    expect(mocks.rpc).toHaveBeenCalledWith("create_intake_beneficiary", {
      p_full_name: "Grace Hopper",
      p_registration_number: "REG-10",
    });
    expect(result.created).toBe(true);
    expect(result.client.demographics.firstName).toBe("Grace");
    expect(result.client.demographics.lastName).toBe("Hopper");
    expect(result.client.version).toBe(1);
  });

  it("saves demographics with the expected version and returns the new version", async () => {
    mocks.rpc.mockResolvedValue({
      data: { ok: true, beneficiary_id: "b-1", version: 5 },
      error: null,
    });

    await expect(saveIntakeDemographics({
      clientId: "b-1",
      demographics,
      version: 4,
    })).resolves.toBe(5);
    expect(mocks.rpc).toHaveBeenCalledWith("save_beneficiary_demographics", {
      p_beneficiary_id: "b-1",
      p_demographics: demographics,
      p_version: 4,
    });
  });

  it("passes the full atomic commit payload and propagates RPC errors", async () => {
    mocks.rpc.mockResolvedValue({
      data: { ok: true, id: "visit-1", beneficiary_id: "b-1", inserted: true },
      error: null,
    });
    const input: IntakeCommitInput = {
      clientId: "b-1",
      clientName: "Ada Lovelace",
      visitAt: "2026-12-19T09:30:00.000Z",
      facility: "WWW Clinic Uyo",
      status: "Admitted",
      ageBand: "Above 20 years",
      complaints: "Fever",
      allergies: null,
      diagnosis: null,
      vitals: { tempC: 38, spo2Pct: 97, bpSys: 120, bpDia: 80, pulseBpm: 80, respRate: 16, heightCm: 165, weightKg: 60 },
      demographics,
      beneficiaryVersion: 5,
      consent,
      idempotencyKey: "idem-1",
      folderId: "folder-123",
    };

    await expect(commitIntake(input)).resolves.toEqual({
      id: "visit-1",
      beneficiaryId: "b-1",
      inserted: true,
    });
    expect(mocks.rpc).toHaveBeenCalledWith("commit_intake", {
      p_beneficiary_id: "b-1",
      p_visit_at: input.visitAt,
      p_facility: input.facility,
      p_status: input.status,
      p_age_band: input.ageBand,
      p_complaints: input.complaints,
      p_allergies: input.allergies,
      p_diagnosis: input.diagnosis,
      p_vitals: input.vitals,
      p_demographics: input.demographics,
      p_beneficiary_version: 5,
      p_consent: input.consent,
      p_idempotency_key: "idem-1",
      p_folder_id: "folder-123",
    });

    mocks.rpc.mockResolvedValue({ data: null, error: { message: "CONSENT_REQUIRED" } });
    await expect(commitIntake({ ...input, folderId: null })).rejects.toThrow("CONSENT_REQUIRED");
    expect(mocks.rpc).toHaveBeenLastCalledWith("commit_intake", expect.objectContaining({
      p_folder_id: null,
    }));
  });
});
