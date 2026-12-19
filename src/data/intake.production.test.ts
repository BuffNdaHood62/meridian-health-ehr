import { describe, expect, it, vi } from "vitest";
import type { Demographics, IntakeCommitInput } from "../types";
import { emptyConsent, sealConsent } from "../utils/consent";

const mocks = vi.hoisted(() => ({
  requireBackend: vi.fn((context: string): never => {
    throw new Error(`[${context}] No backend configured.`);
  }),
}));

vi.mock("../env", () => ({ DEMO_DATA_ALLOWED: false }));
vi.mock("../lib/supabase", () => ({
  isSupabaseConfigured: false,
  requireSupabase: () => { throw new Error("requireSupabase should not be reached"); },
  requireBackend: mocks.requireBackend,
}));

import {
  commitIntake,
  createIntakeClient,
  saveIntakeDemographics,
  searchIntakeClients,
} from "./intake";

const demographics: Demographics = {
  firstName: "", lastName: "", dob: "", gender: "Male", phone: "", address: "",
  nextOfKin: "", nextOfKinPhone: "", motherName: "", motherPhone: "",
  fatherName: "", fatherPhone: "", notApplicable: [],
};

const input: IntakeCommitInput = {
  clientId: "b-1",
  clientName: "No Backend",
  visitAt: "2026-12-19T09:30:00.000Z",
  facility: null,
  status: "Admitted",
  ageBand: null,
  complaints: "Fever",
  allergies: null,
  diagnosis: null,
  vitals: { tempC: null, spo2Pct: null, bpSys: null, bpDia: null, pulseBpm: null, respRate: null, heightCm: null, weightKg: null },
  demographics,
  beneficiaryVersion: 1,
  consent: sealConsent({
    ...emptyConsent(),
    caregiverName: "Caregiver",
    relationship: "Self",
    clinicalCare: true,
    dataUse: true,
    electronicRecords: true,
    childAssent: true,
    method: "verbal_witnessed",
    takenBy: "Nurse",
  }),
  idempotencyKey: "idem-1",
};

describe("unified intake production guard", () => {
  it("refuses every intake route when production has no backend", async () => {
    await expect(searchIntakeClients("ada")).rejects.toThrow("intake search");
    await expect(createIntakeClient("Ada Lovelace", null)).rejects.toThrow("intake create");
    await expect(saveIntakeDemographics({ clientId: "b-1", demographics, version: 1 }))
      .rejects.toThrow("intake demographics");
    await expect(commitIntake(input)).rejects.toThrow("intake commit");
    expect(mocks.requireBackend).toHaveBeenCalledTimes(4);
  });
});
