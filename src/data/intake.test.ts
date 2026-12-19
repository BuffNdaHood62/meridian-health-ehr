import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commitIntake,
  createIntakeClient,
  saveIntakeDemographics,
  searchIntakeClients,
} from "./intake";
import { loadEntries } from "../utils/wwwRecords";
import { loadMedicalReviews } from "../utils/medicalReviews";
import { emptyConsent, sealConsent } from "../utils/consent";
import type { Demographics, IntakeCommitInput } from "../types";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => { data.set(key, value); },
  };
}

const validConsent = sealConsent({
  ...emptyConsent(),
  caregiverName: "Test Caregiver",
  relationship: "Self",
  clinicalCare: true,
  dataUse: true,
  electronicRecords: true,
  childAssent: true,
  method: "verbal_witnessed",
  takenBy: "Test Nurse",
}, new Date("2026-12-19T09:00:00.000Z"));

const demographics: Demographics = {
  firstName: "Intake",
  lastName: "Client",
  dob: "1990-05-04",
  gender: "Female",
  phone: "08000000000",
  address: "12 Test Road",
  nextOfKin: "Test Next",
  nextOfKinPhone: "08000000001",
  motherName: "",
  motherPhone: "",
  fatherName: "",
  fatherPhone: "",
  notApplicable: ["motherName", "motherPhone", "fatherName", "fatherPhone"],
};

function commitInput(clientId: string, clientName: string): IntakeCommitInput {
  return {
    clientId,
    clientName,
    visitAt: "2026-12-19T09:30:00.000Z",
    facility: "WWW Clinic Uyo",
    status: "Admitted",
    ageBand: "Above 20 years",
    complaints: "Fever and headache",
    allergies: "None reported",
    diagnosis: "Malaria",
    vitals: { tempC: 38.2, spo2Pct: 97, bpSys: 118, bpDia: 76, pulseBpm: 88, respRate: 18, heightCm: 165, weightKg: 60 },
    demographics,
    beneficiaryVersion: 3,
    consent: validConsent,
    idempotencyKey: "commit-1",
  };
}

describe("unified intake demo adapter", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("searches and creates demo clients through saved demographics", async () => {
    await expect(searchIntakeClients("")).resolves.toBeInstanceOf(Array);

    const created = await createIntakeClient("Intake Demo Client", "REG-001");
    expect(created.created).toBe(true);
    expect(created.client.fullName).toBe("Intake Demo Client");
    expect(created.client.demographics.firstName).toBe("Intake");
    expect(created.client.demographics.lastName).toBe("Demo Client");

    const found = await searchIntakeClients("REG-001");
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(created.client.id);

    const again = await createIntakeClient("intake demo client", "reg-001");
    expect(again.created).toBe(false);
    expect(again.client.id).toBe(created.client.id);
  });

  it("autosaves demographics with optimistic version checks", async () => {
    const created = await createIntakeClient("Autosave Client", "REG-002");
    const saved = { ...demographics, firstName: "Autosave", lastName: "Client" };
    const version = await saveIntakeDemographics({
      clientId: created.client.id,
      demographics: saved,
      version: 1,
    });
    expect(version).toBe(2);

    const found = await searchIntakeClients("REG-002");
    expect(found[0].version).toBe(2);
    expect(found[0].demographics.dob).toBe("1990-05-04");
    expect(found[0].demographics.notApplicable).toEqual(demographics.notApplicable);

    await expect(saveIntakeDemographics({
      clientId: created.client.id,
      demographics: saved,
      version: 1,
    })).rejects.toThrow("BENEFICIARY_VERSION_CONFLICT");
  });

  it("commits an encounter and consent once, then returns the same result for retries", async () => {
    const created = await createIntakeClient("Atomic Client", "REG-003");
    const input = commitInput(created.client.id, created.client.fullName);

    const result = await commitIntake(input);
    expect(result.inserted).toBe(true);
    expect(result.beneficiaryId).toBe(created.client.id);

    const entries = loadEntries();
    const visit = entries.find((entry) => entry.id === result.id);
    expect(visit).toBeDefined();
    expect(visit?.visitAt).toBe(input.visitAt);
    expect(visit?.facility).toBe("WWW Clinic Uyo");
    expect(visit?.status).toBe("Admitted");
    expect(visit?.ageBand).toBe("Above 20 years");
    expect(visit?.diagnosis).toBe("Malaria");
    expect(visit?.consent?.recordedAt).toBe(validConsent.recordedAt);

    const reviews = loadMedicalReviews();
    expect(reviews).toHaveLength(1);
    expect(reviews[0].diagnosis).toBe("Malaria");

    const retried = await commitIntake(input);
    expect(retried).toEqual({ id: result.id, beneficiaryId: result.beneficiaryId, inserted: false });
    expect(loadEntries()).toHaveLength(entries.length);
    expect(loadMedicalReviews()).toHaveLength(1);
  });

  it("rejects demo commits without findings or complete consent", async () => {
    const created = await createIntakeClient("Gate Client", "REG-004");
    const base = commitInput(created.client.id, created.client.fullName);

    await expect(commitIntake({ ...base, complaints: null, diagnosis: null }))
      .rejects.toThrow("VISIT_FINDINGS_REQUIRED");
    await expect(commitIntake({ ...base, consent: emptyConsent() }))
      .rejects.toThrow("CONSENT_REQUIRED");
    await expect(commitIntake({ ...base, consent: { ...validConsent, recordedAt: "" } }))
      .rejects.toThrow("CONSENT_REQUIRED");
    expect(loadEntries()).toHaveLength(0);
    expect(loadMedicalReviews()).toHaveLength(0);

    await expect(commitIntake({ ...base, idempotencyKey: "commit-2" })).resolves.toMatchObject({ inserted: true });
    await expect(commitIntake({ ...base, clientId: "another-client", idempotencyKey: "commit-2" }))
      .rejects.toThrow("IDEMPOTENCY_KEY_REUSED");
  });
});
