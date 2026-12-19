import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyConsent } from "../utils/consent";
import {
  addRecordBeneficiary,
  addRecordVisit,
  createRecordFolder,
  getRecordSecuritySettings,
  listIntakeFolders,
  listRecordBeneficiaries,
  listRecordFolders,
  listRecordMonths,
  listRecordVisits,
  setRecordSecuritySettings,
  unlockRecordFolder,
} from "./beneficiaryRecords";

const mocks = vi.hoisted(() => ({
  requireSupabase: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  requireSupabase: mocks.requireSupabase,
}));

describe("beneficiary records data client", () => {
  beforeEach(() => {
    mocks.requireSupabase.mockReset();
    mocks.rpc.mockReset();
    mocks.requireSupabase.mockReturnValue({ rpc: mocks.rpc });
  });

  it("maps monthly RPC rows into domain types", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{ id: "month-1", year: 2026, month: 1, folder_count: 2 }],
      error: null,
    });

    await expect(listRecordMonths()).resolves.toEqual([
      { id: "month-1", year: 2026, month: 1, folderCount: 2 },
    ]);
    expect(mocks.rpc).toHaveBeenCalledWith("list_record_months", {});
  });

  it("maps folder security metadata without exposing password hashes", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        id: "folder-1",
        month_id: "month-1",
        name: "Community Care",
        beneficiary_count: 4,
        password_protected: true,
        unlocked: false,
        session_timeout_minutes: 15,
        can_manage: true,
        can_manage_password: false,
      }],
      error: null,
    });

    const rows = await listRecordFolders("month-1");
    expect(rows[0]).toMatchObject({
      id: "folder-1",
      name: "Community Care",
      beneficiaryCount: 4,
      passwordProtected: true,
      unlocked: false,
      canManagePassword: false,
    });
    expect(rows[0]).not.toHaveProperty("password_hash");
  });

  it("maps shared beneficiaries and their folder memberships", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        membership_id: "membership-1",
        beneficiary_id: "beneficiary-1",
        full_name: "Community Care Probe",
        registration_number: "CARE-001",
        folder_name: "Family Support",
        measurement_count: 2,
        last_measurement_at: "2026-01-11T09:00:00Z",
      }],
      error: null,
    });

    await expect(listRecordBeneficiaries("folder-1")).resolves.toEqual([{
      membershipId: "membership-1",
      beneficiaryId: "beneficiary-1",
      fullName: "Community Care Probe",
      registrationNumber: "CARE-001",
      folderName: "Family Support",
      measurementCount: 2,
      lastMeasurementAt: "2026-01-11T09:00:00Z",
    }]);
    expect(mocks.rpc).toHaveBeenCalledWith("list_record_beneficiaries", { p_folder_id: "folder-1" });
  });

  it("sends beneficiary registration numbers to the renamed RPC", async () => {
    mocks.rpc.mockResolvedValue({
      data: { membership_id: "membership-1", beneficiary_id: "beneficiary-1" },
      error: null,
    });

    await expect(addRecordBeneficiary({
      folderId: "folder-1",
      fullName: "Community Care Probe",
      registrationNumber: "CARE-001",
    })).resolves.toEqual({ membershipId: "membership-1", beneficiaryId: "beneficiary-1" });
    expect(mocks.rpc).toHaveBeenCalledWith("add_record_beneficiary", {
      p_folder_id: "folder-1",
      p_full_name: "Community Care Probe",
      p_registration_number: "CARE-001",
    });
  });

  it("maps clinical visit rows nested under a beneficiary membership", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        id: "visit-1",
        membership_id: "membership-1",
        beneficiary_id: "beneficiary-1",
        source: "www_registry",
        source_id: "w-001-12",
        visit_at: "2026-09-12T09:00:00Z",
        facility: "WWW Clinic Uyo",
        age_band: "Above 20 years",
        status: "Admitted",
        complaints: "Recurring headaches",
        allergies: "Mild reaction to NSAIDs",
        diagnosis: "Migraine",
        vitals: { tempC: 37.1, spo2Pct: 97, bpSys: 148, bpDia: 92, pulseBpm: 88, respRate: 18, weightKg: 78.4, heightCm: 175 },
        demographics: { address: "1 Clinic Road" },
        consent: null,
        payload: { wwwNumber: "001" },
        recorded_by: "user-1",
        recorded_by_name: "Nurse Patel",
        created_at: "2026-09-12T09:05:00Z",
      }],
      error: null,
    });

    const rows = await listRecordVisits("folder-1", "membership-1");
    expect(rows[0]).toMatchObject({
      id: "visit-1",
      membershipId: "membership-1",
      beneficiaryId: "beneficiary-1",
      source: "www_registry",
      sourceId: "w-001-12",
      facility: "WWW Clinic Uyo",
      vitals: { bpSys: 148, pulseBpm: 88 },
      recordedByName: "Nurse Patel",
    });
    expect(mocks.rpc).toHaveBeenCalledWith("list_record_visits", {
      p_folder_id: "folder-1",
      p_membership_id: "membership-1",
    });
  });

  it("sends visit payloads to the clinical visits RPC", async () => {
    mocks.rpc.mockResolvedValue({
      data: { ok: true, id: "visit-2", inserted: true },
      error: null,
    });

    await expect(addRecordVisit({
      folderId: "folder-1",
      visit: {
        membershipId: "membership-1",
        visitAt: "2026-11-30T09:00:00Z",
        facility: "WWW Clinic Uyo",
        ageBand: null,
        status: null,
        complaints: "Headache",
        allergies: null,
        diagnosis: null,
        vitals: { tempC: 36.8, spo2Pct: 98, bpSys: 110, bpDia: 70, pulseBpm: 72, respRate: 16, weightKg: 70, heightCm: 170 },
        demographics: {},
        consent: {
          ...emptyConsent(),
          caregiverName: "Test Caregiver",
          relationship: "Self",
          clinicalCare: true,
          dataUse: true,
          electronicRecords: true,
          childAssent: true,
          method: "verbal_witnessed",
          takenBy: "Test Nurse",
          recordedAt: "2026-11-30T09:00:00Z",
        },
        source: "manual",
        sourceId: null,
        payload: {},
      },
    })).resolves.toEqual({ id: "visit-2", inserted: true });
    expect(mocks.rpc).toHaveBeenCalledWith("add_record_visit", expect.objectContaining({
      p_folder_id: "folder-1",
      p_membership_id: "membership-1",
      p_source: "manual",
      p_source_id: null,
    }));
  });

  it("returns structured unlock failures for rate-limit messaging", async () => {
    mocks.rpc.mockResolvedValue({
      data: { ok: false, error: "RATE_LIMITED", retry_after_seconds: 900 },
      error: null,
    });

    await expect(unlockRecordFolder("folder-1", "wrong-password")).resolves.toEqual({
      ok: false,
      error: "RATE_LIMITED",
      expiresAt: undefined,
      retryAfterSeconds: 900,
      remainingAttempts: undefined,
    });
  });

  it("throws backend errors instead of returning mock records", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "FOLDER_LOCKED" },
    });

    await expect(listRecordFolders("month-1")).rejects.toThrow("FOLDER_LOCKED");
  });

  it("maps folder unlock expiry and sends a null default timeout on create", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        id: "folder-1",
        month_id: "month-1",
        name: "Community Care",
        beneficiary_count: 2,
        password_protected: true,
        unlocked: true,
        unlocked_until: "2026-12-19T10:15:00Z",
        session_timeout_minutes: 30,
        can_manage: true,
        can_manage_password: true,
      }],
      error: null,
    });
    const rows = await listRecordFolders("month-1");
    expect(rows[0].unlockedUntil).toBe("2026-12-19T10:15:00Z");
    expect(rows[0].sessionTimeoutMinutes).toBe(30);

    mocks.rpc.mockResolvedValue({ data: { ok: true, id: "folder-2", name: "New folder" }, error: null });
    await createRecordFolder({ monthId: "month-1", name: "New folder" });
    expect(mocks.rpc).toHaveBeenLastCalledWith("create_record_folder", {
      p_month_id: "month-1",
      p_name: "New folder",
      p_password: null,
      p_session_timeout_minutes: null,
    });

    await createRecordFolder({ monthId: "month-1", name: "Timed", password: "longpassword", sessionTimeoutMinutes: 60 });
    expect(mocks.rpc).toHaveBeenLastCalledWith("create_record_folder", {
      p_month_id: "month-1",
      p_name: "Timed",
      p_password: "longpassword",
      p_session_timeout_minutes: 60,
    });
  });

  it("maps the intake folder picker and workspace unlock setting RPCs", async () => {
    mocks.rpc.mockResolvedValue({
      data: [{
        id: "folder-1",
        month_id: "month-1",
        name: "Family Support",
        year: 2026,
        month: 12,
        beneficiary_count: 3,
        password_protected: true,
        unlocked: false,
        unlocked_until: null,
        session_timeout_minutes: 15,
        created_at: "2026-12-01T08:00:00Z",
      }],
      error: null,
    });
    const folders = await listIntakeFolders("family");
    expect(mocks.rpc).toHaveBeenLastCalledWith("list_intake_folders", { p_query: "family" });
    expect(folders).toEqual([{
      id: "folder-1",
      monthId: "month-1",
      name: "Family Support",
      year: 2026,
      month: 12,
      beneficiaryCount: 3,
      passwordProtected: true,
      unlocked: false,
      unlockedUntil: null,
      sessionTimeoutMinutes: 15,
      createdAt: "2026-12-01T08:00:00Z",
    }]);

    mocks.rpc.mockResolvedValueOnce({ data: { default_unlock_minutes: 20 }, error: null });
    await expect(getRecordSecuritySettings()).resolves.toEqual({ defaultUnlockMinutes: 20 });
    expect(mocks.rpc).toHaveBeenLastCalledWith("get_record_security_settings", {});

    mocks.rpc.mockResolvedValueOnce({ data: { ok: true, default_unlock_minutes: 45 }, error: null });
    await expect(setRecordSecuritySettings(45)).resolves.toEqual({ defaultUnlockMinutes: 45 });
    expect(mocks.rpc).toHaveBeenLastCalledWith("set_record_security_settings", {
      p_default_unlock_minutes: 45,
    });
  });
});
