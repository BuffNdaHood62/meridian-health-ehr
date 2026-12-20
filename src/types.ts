import type { Role } from "./users";

// ============================================================================
// EHR Domain Types
// Centralized type definitions for the Electronic Health Record system.
// ============================================================================

export type PatientStatus =
  | "Admitted"
  | "Outpatient"
  | "Discharged"
  | "ICU"
  | "Observation";

export type AcuityLevel = "Critical" | "Serious" | "Stable" | "Fair";

export interface Allergy {
  id: string;
  substance: string;
  reaction: string;
  severity: "Mild" | "Moderate" | "Severe";
  noted: string;
}

export interface Medication {
  id: string;
  name: string;
  dose: string;
  route: string; // PO, IV, IM, etc.
  frequency: string; // BID, TID, QD
  status: "Active" | "Hold" | "Discontinued";
  startDate: string;
  prescribedBy: string;
  class: string;
}

export interface VitalReading {
  id: string;
  timestamp: string;
  temp: number; // °F
  hr: number; // heart rate bpm
  bpSys: number; // systolic
  bpDia: number; // diastolic
  rr: number; // respiratory rate
  spo2: number; // oxygen saturation %
  pain: number; // 0-10
}

export interface HistoryEvent {
  id: string;
  date: string;
  title: string;
  type: "Diagnosis" | "Surgery" | "Imaging" | "Procedure" | "Visit" | "Vaccination" | "Allergy";
  description: string;
  provider: string;
}

export interface ClinicalNote {
  id: string;
  date: string;
  author: string;
  role: string;
  type: "Progress" | "Admission" | "Discharge" | "Nursing" | "Consult";
  content: string;
}

export interface Patient {
  id: string;
  mrn: string;
  firstName: string;
  lastName: string;
  preferredName?: string;
  dateOfBirth: string;
  gender: "Male" | "Female" | "Non-binary";
  pronouns: string;
  bloodType: string;
  phone: string;
  email: string;
  address: string;
  status: PatientStatus;
  acuity: AcuityLevel;
  primaryPhysician: string;
  room?: string;
  department: string;
  insurance: string;
  heightCm: number;
  weightKg: number;
  avatarColor: string;
  initials: string;
  allergies: Allergy[];
  medications: Medication[];
  vitals: VitalReading[];
  history: HistoryEvent[];
  notes: ClinicalNote[];
  emergencyContact: { name: string; relation: string; phone: string };
  admitDate?: string;
  codeStatus: "Full Code" | "DNR" | "DNI" | "Comfort Care";
}

export interface Appointment {
  id: string;
  patientId: string;
  patientName: string;
  patientInitials: string;
  avatarColor: string;
  time: string;
  durationMin: number;
  type: "Follow-up" | "New Patient" | "Procedure" | "Telehealth" | "Surgery" | "Consult";
  department: string;
  status: "Scheduled" | "Checked-in" | "In Progress" | "Completed" | "Cancelled" | "No-show";
  notes?: string;
}

export interface Message {
  id: string;
  from: string;
  fromRole: string;
  subject: string;
  preview: string;
  body: string;
  time: string;
  read: boolean;
  priority: "Normal" | "High" | "Urgent";
  category: "Patient" | "Lab" | "Referral" | "System" | "Staff";
  /** Composed in-app (vs. received). Drives the Sent folder. */
  sent?: boolean;
  /** Recipient — only set on composed (sent) messages. */
  to?: string;
}

/** A workspace member the caller may address in a secure message. */
export interface MessageRecipient {
  id: string;
  name: string;
  email: string;
  roles: string[];
}

/** One broadcast audience offered by the server (all members or one role). */
export interface MessageBroadcastScopeOption {
  scope: string;
  label: string;
  roleKey: string | null;
  memberCount: number;
}

/** Conversation row in the Messages list. */
export interface MessageThreadSummary {
  id: string;
  subject: string;
  isBroadcast: boolean;
  broadcastScope: string | null;
  participantCount: number;
  /** Capped participant preview; use participantCount for the real total. */
  participants: MessageRecipient[];
  unreadCount: number;
  sentCount: number;
  receivedCount: number;
  hasUrgent: boolean;
  lastMessage: Message | null;
  updatedAt: string;
}

/** Full conversation opened from the list. */
export interface MessageThreadDetail {
  id: string;
  subject: string;
  isBroadcast: boolean;
  broadcastScope: string | null;
  participantCount: number;
  participants: MessageRecipient[];
  messages: Message[];
}

export interface SendMessageInput {
  subject: string;
  body: string;
  priority: Message["priority"];
  category: Message["category"];
  /** Direct/group recipients. Ignored when threadId or broadcastScope is set. */
  recipientIds?: string[];
  /** "all" or "role:<role_key>". Ignored when threadId is set. */
  broadcastScope?: string | null;
  /** Append to an existing conversation (reply). */
  threadId?: string | null;
}

export interface SendMessageResult {
  threadId: string;
  messageId: string;
  recipientCount: number;
  broadcast: boolean;
  subject: string;
}

export interface Alert {
  id: string;
  patientName: string;
  patientId: string;
  avatarColor: string;
  initials: string;
  type: "Critical Lab" | "Fall Risk" | "Allergy" | "Medication" | "Vital" | "Code";
  message: string;
  time: string;
  severity: "Critical" | "Warning" | "Info";
}

// ============================================================================
// WWW registry (spec 2026-09-28)
// ============================================================================

/** Demographics captured by the unified intake wizard and stored on the beneficiary. */
export interface Demographics {
  firstName: string;
  lastName: string;
  dob: string;
  gender: string;
  phone: string;
  address: string;
  nextOfKin: string;
  nextOfKinPhone: string;
  motherName: string;
  motherPhone: string;
  fatherName: string;
  fatherPhone: string;
  /** Field names the clinician explicitly marked as not applicable (e.g. a minor's own phone). */
  notApplicable?: string[];
}

export type ConsentMethod = "verbal_witnessed" | "signed_paper";

/** Caregiver/patient permissions recorded during a clinical intake. */
export interface ClinicalConsent {
  caregiverName: string;
  relationship: string;
  clinicalCare: boolean;
  dataUse: boolean;
  electronicRecords: boolean;
  childAssent: boolean;
  followUpContact: boolean;
  photosVideos: boolean;
  communications: boolean;
  method: ConsentMethod | "";
  takenBy: string;
  recordedAt: string;
}

/** Medical Review captured on the Dashboard; registered into Medical History. */
export interface MedicalReviewEntry {
  id: string;
  clientName: string;
  diagnosis: string;
  historyOfEvents: string;
  vitals: Record<string, number | null>;
  consent?: ClinicalConsent;
  savedAt: string;
  /** Optional encounter context supplied by the unified intake wizard. */
  visitAt?: string;
  facility?: string;
  status?: WwwStatus | "";
  ageBand?: WwwAgeBand | "";
}

export const WWW_AGE_BANDS = [
  "Below 1 year",
  "1-4 years",
  "5-9 years",
  "10-12 years",
  "13-19 years",
  "Above 20 years",
] as const;

export type WwwAgeBand = (typeof WWW_AGE_BANDS)[number];
export type WwwStatus = "Admitted" | "Not admitted";

/** One immutable visit/check-up record for a WWW client. */
export interface WwwVisitEntry {
  id: string;
  /** Auto-assigned "001"…"999"; reuses the client's number on later visits. */
  wwwNumber: string;
  clientName: string;
  ageBand: WwwAgeBand | "";
  facility: string;
  /** "" when the visit came from a Medical Review and admission wasn't recorded. */
  status: WwwStatus | "";
  complaints: string;
  /** Subjective free-text note from the client. */
  allergies: string;
  /** Diagnosis carried in from a Dashboard Medical Review ("" for manual entries). */
  diagnosis?: string;
  consent?: ClinicalConsent;
  // Demographics / biography (spec §1) — optional, filled from the demographics slot.
  address?: string;
  nextOfKin?: string;
  nextOfKinPhone?: string;
  motherName?: string;
  motherPhone?: string;
  fatherName?: string;
  fatherPhone?: string;
  vitals: {
    tempC: number | null;
    spo2Pct: number | null;
    bpSys: number | null;
    bpDia: number | null;
    pulseBpm: number | null;
    respRate: number | null;
    weightKg: number | null;
    heightCm: number | null;
  };
  visitAt: string;
  savedAt: string;
}

// ============================================================================
// Monthly beneficiary records
// ============================================================================

export type RecordAccessRole = "none" | "admin" | "health_staff" | "viewer";
export type RecordAccessLevel = "viewer" | "health_staff";

export interface RecordAccess {
  role: RecordAccessRole;
  canView: boolean;
  canManage: boolean;
  canManagePassword: boolean;
}

export interface RecordMonth {
  id: string;
  year: number;
  month: number;
  folderCount: number;
}

export interface RecordFolder {
  id: string;
  monthId: string;
  name: string;
  beneficiaryCount: number;
  passwordProtected: boolean;
  unlocked: boolean;
  /** Exact expiry of the current user's unlock session, when unlocked. */
  unlockedUntil: string | null;
  sessionTimeoutMinutes: number;
  canManage: boolean;
  canManagePassword: boolean;
}

export interface Beneficiary {
  membershipId: string;
  beneficiaryId: string;
  fullName: string;
  registrationNumber: string | null;
  folderName: string;
  measurementCount: number;
  lastMeasurementAt: string | null;
}

export interface HealthMeasurement {
  id: string;
  membershipId: string;
  measuredAt: string;
  temperatureC: number | null;
  weightKg: number | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  spo2: number | null;
  heartRate: number | null;
  recordedBy: string | null;
  recordedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HealthMeasurementInput {
  measuredAt: string;
  temperatureC: number | null;
  weightKg: number | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  spo2: number | null;
  heartRate: number | null;
  /** Required: every clinical write carries a complete, timestamped consent. */
  consent: ClinicalConsent;
}

export type ClinicalVisitSource = "www_registry" | "medical_review" | "supabase_patient" | "manual";

export interface ClinicalVisitVitals {
  tempC: number | null;
  spo2Pct: number | null;
  bpSys: number | null;
  bpDia: number | null;
  pulseBpm: number | null;
  respRate: number | null;
  weightKg: number | null;
  heightCm: number | null;
}

export interface ClinicalVisit {
  id: string;
  membershipId: string | null;
  beneficiaryId: string;
  source: ClinicalVisitSource;
  sourceId: string | null;
  visitAt: string;
  facility: string | null;
  ageBand: string | null;
  status: string | null;
  complaints: string | null;
  allergies: string | null;
  diagnosis: string | null;
  vitals: ClinicalVisitVitals;
  demographics: Record<string, unknown>;
  consent: ClinicalConsent | null;
  payload: Record<string, unknown>;
  recordedBy: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface ClinicalVisitInput {
  membershipId: string;
  visitAt: string;
  facility: string | null;
  ageBand: string | null;
  status: string | null;
  complaints: string | null;
  allergies: string | null;
  diagnosis: string | null;
  vitals: ClinicalVisitVitals;
  demographics: Record<string, unknown>;
  /** Required: every clinical write carries a complete, timestamped consent. */
  consent: ClinicalConsent;
  source: ClinicalVisitSource;
  sourceId: string | null;
  payload: Record<string, unknown>;
}

// ============================================================================
// Unified intake (Demographics + Medical Review in one wizard)
// ============================================================================

/** A beneficiary as the intake wizard sees it: identity + current demographics. */
export interface IntakeClient {
  id: string;
  fullName: string;
  registrationNumber: string | null;
  demographics: Demographics;
  version: number;
}

export interface IntakeClientResult {
  client: IntakeClient;
  created: boolean;
}

export interface IntakeCommitInput {
  clientId: string;
  clientName: string;
  visitAt: string;
  facility: string | null;
  status: string | null;
  ageBand: string | null;
  complaints: string | null;
  allergies: string | null;
  diagnosis: string | null;
  vitals: ClinicalVisitVitals;
  demographics: Demographics;
  beneficiaryVersion: number;
  consent: ClinicalConsent;
  idempotencyKey: string;
  /** Existing folder to reuse; null files into the monthly Unified intake folder. */
  folderId?: string | null;
}

/** An existing record folder displayed by the intake folder picker. */
export interface IntakeFolder {
  id: string;
  monthId: string;
  name: string;
  year: number;
  month: number;
  beneficiaryCount: number;
  passwordProtected: boolean;
  unlocked: boolean;
  unlockedUntil: string | null;
  sessionTimeoutMinutes: number;
  createdAt?: string | null;
}

export interface RecordSecuritySettings {
  defaultUnlockMinutes: number;
}

export interface IntakeCommitResult {
  id: string;
  beneficiaryId: string;
  inserted: boolean;
}

export interface RecordAccessUser {
  userId: string;
  fullName: string;
  email: string;
  appRole: Role;
  accessLevel: RecordAccessLevel | null;
}

export interface RecordAccessLog {
  id: string;
  folderId: string | null;
  folderName: string | null;
  userId: string | null;
  userName: string | null;
  action: string;
  detail: Record<string, unknown>;
  createdAt: string;
}
