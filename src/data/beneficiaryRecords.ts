import { requireSupabase } from "../lib/supabase";
import type {
  Beneficiary,
  ClinicalVisit,
  ClinicalVisitInput,
  HealthMeasurement,
  HealthMeasurementInput,
  IntakeFolder,
  RecordAccess,
  RecordAccessLevel,
  RecordAccessLog,
  RecordAccessUser,
  RecordFolder,
  RecordMonth,
  RecordSecuritySettings,
} from "../types";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await requireSupabase().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

function monthLabel(year: number, month: number): string {
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export async function getRecordAccess(): Promise<RecordAccess> {
  const row = await rpc<{
    role: RecordAccess["role"];
    can_view: boolean;
    can_manage: boolean;
    can_manage_password: boolean;
  }>("get_record_access");
  return {
    role: row.role,
    canView: row.can_view,
    canManage: row.can_manage,
    canManagePassword: row.can_manage_password,
  };
}

export async function listRecordMonths(): Promise<RecordMonth[]> {
  const rows = await rpc<Array<{ id: string; year: number; month: number; folder_count: number }>>("list_record_months");
  return rows.map((row) => ({
    id: row.id,
    year: row.year,
    month: row.month,
    folderCount: row.folder_count,
  }));
}

export async function createRecordMonth(year: number, month: number): Promise<RecordMonth> {
  const row = await rpc<{ ok: boolean; id: string; year: number; month: number }>("create_record_month", {
    p_year: year,
    p_month: month,
  });
  return { id: row.id, year: row.year, month: row.month, folderCount: 0 };
}

export async function listRecordFolders(monthId: string): Promise<RecordFolder[]> {
  const rows = await rpc<Array<{
    id: string;
    month_id: string;
    name: string;
    beneficiary_count: number;
    password_protected: boolean;
    unlocked: boolean;
    unlocked_until?: string | null;
    session_timeout_minutes: number;
    can_manage: boolean;
    can_manage_password: boolean;
  }>>("list_record_folders", { p_month_id: monthId });
  return rows.map((row) => ({
    id: row.id,
    monthId: row.month_id,
    name: row.name,
    beneficiaryCount: row.beneficiary_count,
    passwordProtected: row.password_protected,
    unlocked: row.unlocked,
    unlockedUntil: row.unlocked_until ?? null,
    sessionTimeoutMinutes: row.session_timeout_minutes,
    canManage: row.can_manage,
    canManagePassword: row.can_manage_password,
  }));
}

export async function listIntakeFolders(query = ""): Promise<IntakeFolder[]> {
  const rows = await rpc<Array<{
    id: string;
    month_id: string;
    name: string;
    year: number;
    month: number;
    beneficiary_count: number;
    password_protected: boolean;
    unlocked: boolean;
    unlocked_until: string | null;
    session_timeout_minutes: number;
    created_at?: string | null;
  }>>("list_intake_folders", { p_query: query });
  return rows.map((row) => ({
    id: row.id,
    monthId: row.month_id,
    name: row.name,
    year: row.year,
    month: row.month,
    beneficiaryCount: row.beneficiary_count,
    passwordProtected: row.password_protected,
    unlocked: row.unlocked,
    unlockedUntil: row.unlocked_until,
    sessionTimeoutMinutes: row.session_timeout_minutes,
    createdAt: row.created_at ?? null,
  }));
}

export async function getRecordSecuritySettings(): Promise<RecordSecuritySettings> {
  const row = await rpc<{ default_unlock_minutes: number }>("get_record_security_settings");
  return { defaultUnlockMinutes: row.default_unlock_minutes };
}

export async function setRecordSecuritySettings(defaultUnlockMinutes: number): Promise<RecordSecuritySettings> {
  const row = await rpc<{ ok: boolean; default_unlock_minutes: number }>("set_record_security_settings", {
    p_default_unlock_minutes: defaultUnlockMinutes,
  });
  return { defaultUnlockMinutes: row.default_unlock_minutes };
}

export async function createRecordFolder(input: {
  monthId: string;
  name: string;
  password?: string;
  sessionTimeoutMinutes?: number;
}): Promise<{ id: string; name: string }> {
  return rpc("create_record_folder", {
    p_month_id: input.monthId,
    p_name: input.name,
    p_password: input.password ?? null,
    p_session_timeout_minutes: input.sessionTimeoutMinutes ?? null,
  });
}

export async function renameRecordFolder(folderId: string, name: string): Promise<void> {
  await rpc("rename_record_folder", { p_folder_id: folderId, p_name: name });
}

export async function deleteRecordFolder(folderId: string, confirmName: string): Promise<void> {
  await rpc("delete_record_folder", { p_folder_id: folderId, p_confirm_name: confirmName });
}

export async function setRecordFolderPassword(input: {
  folderId: string;
  password?: string;
  remove?: boolean;
  sessionTimeoutMinutes?: number;
}): Promise<{ passwordProtected: boolean; sessionTimeoutMinutes: number }> {
  const row = await rpc<{ password_protected: boolean; session_timeout_minutes: number }>(
    "set_record_folder_password",
    {
      p_folder_id: input.folderId,
      p_password: input.password ?? null,
      p_remove: input.remove ?? false,
      p_session_timeout_minutes: input.sessionTimeoutMinutes ?? null,
    },
  );
  return {
    passwordProtected: row.password_protected,
    sessionTimeoutMinutes: row.session_timeout_minutes,
  };
}

export async function unlockRecordFolder(
  folderId: string,
  password: string,
): Promise<{ ok: boolean; error?: string; expiresAt?: string; retryAfterSeconds?: number; remainingAttempts?: number }> {
  const row = await rpc<{
    ok: boolean;
    error?: string;
    expires_at?: string;
    retry_after_seconds?: number;
    remaining_attempts?: number;
  }>("unlock_record_folder", { p_folder_id: folderId, p_password: password });
  return {
    ok: row.ok,
    error: row.error,
    expiresAt: row.expires_at,
    retryAfterSeconds: row.retry_after_seconds,
    remainingAttempts: row.remaining_attempts,
  };
}

export async function closeRecordFolder(folderId: string): Promise<void> {
  await rpc("close_record_folder", { p_folder_id: folderId });
}

export async function listRecordBeneficiaries(folderId: string): Promise<Beneficiary[]> {
  const rows = await rpc<Array<{
    membership_id: string;
    beneficiary_id: string;
    full_name: string;
    registration_number: string | null;
    folder_name: string;
    measurement_count: number;
    last_measurement_at: string | null;
  }>>("list_record_beneficiaries", { p_folder_id: folderId });
  return rows.map((row) => ({
    membershipId: row.membership_id,
    beneficiaryId: row.beneficiary_id,
    fullName: row.full_name,
    registrationNumber: row.registration_number,
    folderName: row.folder_name,
    measurementCount: row.measurement_count,
    lastMeasurementAt: row.last_measurement_at,
  }));
}

export async function addRecordBeneficiary(input: {
  folderId: string;
  fullName: string;
  registrationNumber?: string;
}): Promise<{ membershipId: string; beneficiaryId: string }> {
  const row = await rpc<{ membership_id: string; beneficiary_id: string }>("add_record_beneficiary", {
    p_folder_id: input.folderId,
    p_full_name: input.fullName,
    p_registration_number: input.registrationNumber ?? null,
  });
  return { membershipId: row.membership_id, beneficiaryId: row.beneficiary_id };
}

export async function updateRecordBeneficiary(input: {
  folderId: string;
  membershipId: string;
  fullName: string;
  registrationNumber?: string;
}): Promise<void> {
  await rpc("update_record_beneficiary", {
    p_folder_id: input.folderId,
    p_membership_id: input.membershipId,
    p_full_name: input.fullName,
    p_registration_number: input.registrationNumber ?? null,
  });
}

export async function removeRecordBeneficiary(folderId: string, membershipId: string): Promise<void> {
  await rpc("remove_record_beneficiary", { p_folder_id: folderId, p_membership_id: membershipId });
}

export async function listHealthMeasurements(folderId: string, membershipId: string): Promise<HealthMeasurement[]> {
  const rows = await rpc<Array<{
    id: string;
    membership_id: string;
    measured_at: string;
    temperature_c: number | null;
    weight_kg: number | null;
    bp_systolic: number | null;
    bp_diastolic: number | null;
    spo2: number | null;
    heart_rate: number | null;
    recorded_by: string | null;
    recorded_by_name: string | null;
    created_at: string;
    updated_at: string;
  }>>("list_health_measurements", { p_folder_id: folderId, p_membership_id: membershipId });
  return rows.map((row) => ({
    id: row.id,
    membershipId: row.membership_id,
    measuredAt: row.measured_at,
    temperatureC: row.temperature_c,
    weightKg: row.weight_kg,
    bpSystolic: row.bp_systolic,
    bpDiastolic: row.bp_diastolic,
    spo2: row.spo2,
    heartRate: row.heart_rate,
    recordedBy: row.recorded_by,
    recordedByName: row.recorded_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function addHealthMeasurement(input: {
  folderId: string;
  membershipId: string;
  measurement: HealthMeasurementInput;
}): Promise<void> {
  await rpc("add_health_measurement", {
    p_folder_id: input.folderId,
    p_membership_id: input.membershipId,
    p_measured_at: input.measurement.measuredAt,
    p_temperature_c: input.measurement.temperatureC,
    p_weight_kg: input.measurement.weightKg,
    p_bp_systolic: input.measurement.bpSystolic,
    p_bp_diastolic: input.measurement.bpDiastolic,
    p_spo2: input.measurement.spo2,
    p_heart_rate: input.measurement.heartRate,
    p_consent: input.measurement.consent,
  });
}

export async function updateHealthMeasurement(input: {
  folderId: string;
  measurementId: string;
  measurement: HealthMeasurementInput;
}): Promise<void> {
  await rpc("update_health_measurement", {
    p_folder_id: input.folderId,
    p_measurement_id: input.measurementId,
    p_measured_at: input.measurement.measuredAt,
    p_temperature_c: input.measurement.temperatureC,
    p_weight_kg: input.measurement.weightKg,
    p_bp_systolic: input.measurement.bpSystolic,
    p_bp_diastolic: input.measurement.bpDiastolic,
    p_spo2: input.measurement.spo2,
    p_heart_rate: input.measurement.heartRate,
    p_consent: input.measurement.consent,
  });
}

export async function listRecordVisits(folderId: string, membershipId: string): Promise<ClinicalVisit[]> {
  const rows = await rpc<Array<{
    id: string;
    membership_id: string | null;
    beneficiary_id: string;
    source: ClinicalVisit["source"];
    source_id: string | null;
    visit_at: string;
    facility: string | null;
    age_band: string | null;
    status: string | null;
    complaints: string | null;
    allergies: string | null;
    diagnosis: string | null;
    vitals: ClinicalVisit["vitals"];
    demographics: Record<string, unknown>;
    consent: ClinicalVisit["consent"];
    payload: Record<string, unknown>;
    recorded_by: string | null;
    recorded_by_name: string | null;
    created_at: string;
  }>>("list_record_visits", { p_folder_id: folderId, p_membership_id: membershipId });
  return rows.map((row) => ({
    id: row.id,
    membershipId: row.membership_id,
    beneficiaryId: row.beneficiary_id,
    source: row.source,
    sourceId: row.source_id,
    visitAt: row.visit_at,
    facility: row.facility,
    ageBand: row.age_band,
    status: row.status,
    complaints: row.complaints,
    allergies: row.allergies,
    diagnosis: row.diagnosis,
    vitals: row.vitals,
    demographics: row.demographics,
    consent: row.consent,
    payload: row.payload,
    recordedBy: row.recorded_by,
    recordedByName: row.recorded_by_name,
    createdAt: row.created_at,
  }));
}

export async function addRecordVisit(input: {
  folderId: string;
  visit: ClinicalVisitInput;
}): Promise<{ id: string; inserted: boolean }> {
  const row = await rpc<{ ok: boolean; id: string; inserted: boolean }>("add_record_visit", {
    p_folder_id: input.folderId,
    p_membership_id: input.visit.membershipId,
    p_visit_at: input.visit.visitAt,
    p_facility: input.visit.facility,
    p_age_band: input.visit.ageBand,
    p_status: input.visit.status,
    p_complaints: input.visit.complaints,
    p_allergies: input.visit.allergies,
    p_diagnosis: input.visit.diagnosis,
    p_vitals: input.visit.vitals,
    p_demographics: input.visit.demographics,
    p_consent: input.visit.consent,
    p_source: input.visit.source,
    p_source_id: input.visit.sourceId,
    p_payload: input.visit.payload,
  });
  return { id: row.id, inserted: row.inserted };
}

export async function listRecordAccessUsers(): Promise<RecordAccessUser[]> {
  const rows = await rpc<Array<{
    user_id: string;
    full_name: string;
    email: string;
    app_role: RecordAccessUser["appRole"];
    access_level: RecordAccessLevel | null;
  }>>("list_record_access_users");
  return rows.map((row) => ({
    userId: row.user_id,
    fullName: row.full_name,
    email: row.email,
    appRole: row.app_role,
    accessLevel: row.access_level,
  }));
}

export async function setRecordAccess(userId: string, accessLevel: RecordAccessLevel | null): Promise<void> {
  await rpc("set_record_access", { p_user_id: userId, p_access_level: accessLevel });
}

export async function listRecordAccessLogs(folderId?: string): Promise<RecordAccessLog[]> {
  const rows = await rpc<Array<{
    id: string;
    folder_id: string | null;
    folder_name: string | null;
    user_id: string | null;
    user_name: string | null;
    action: string;
    detail: Record<string, unknown>;
    created_at: string;
  }>>("list_record_access_logs", { p_folder_id: folderId ?? null });
  return rows.map((row) => ({
    id: row.id,
    folderId: row.folder_id,
    folderName: row.folder_name,
    userId: row.user_id,
    userName: row.user_name,
    action: row.action,
    detail: row.detail,
    createdAt: row.created_at,
  }));
}

export { monthLabel };
