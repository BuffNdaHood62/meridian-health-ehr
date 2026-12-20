import { useEffect, useState } from "react";
import { supabase, isSupabaseConfigured, requireBackend } from "../lib/supabase";
import { DEMO_DATA_ALLOWED } from "../env";
import { patients as mockPatients, messages as mockMessages, alerts as mockAlerts, appointments as mockAppointments } from "./mockData";
import { USERS, type Role } from "../users";
import type {
  Patient, Message, Alert, Appointment,
  MessageRecipient, MessageBroadcastScopeOption, MessageThreadSummary, MessageThreadDetail,
  SendMessageInput, SendMessageResult,
} from "../types";

// ============================================================================
// Async data layer. Returns the EXISTING domain types so page render code is
// untouched. When Supabase is configured we query + assemble; otherwise we
// resolve the mock arrays (so the app runs with zero backend) — but ONLY in demo
// mode. See demoFallback(): a production build never answers with fake data.
// ============================================================================

/**
 * Gate for every `return mock…` branch below.
 * Returns true when the fake-data fallback is legal. A production build with no
 * backend is a mis-deploy, and silently serving invented patients on a clinical
 * screen is a patient-safety failure, not a graceful degradation — so that case
 * throws. The check is on the MODE, not on backend presence: a demo build has no
 * backend either, and must still serve its fixture.
 */
function demoFallback(context: string): boolean {
  if (isSupabaseConfigured) return false;
  if (DEMO_DATA_ALLOWED) return true;
  requireBackend(context); // throws: production mode, no backend
  return false;
}

// ---- assembly: child rows -> nested arrays on the Patient shape ----

// A failed query must reject, never resolve to `data ?? []` — in a clinical
// screen, a silent empty list is indistinguishable from "no records".
function ensure(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

// ponytail: column shapes mirror supabase/migrations/0001+0004; widen if schema grows.
interface PatientRow {
  id: string;
  mrn: string;
  first_name: string;
  last_name: string;
  preferred_name?: string;
  date_of_birth: string;
  gender: string;
  pronouns?: string;
  blood_type?: string;
  phone?: string;
  email?: string;
  address?: string;
  status: string;
  acuity: string;
  primary_physician?: string;
  room?: string;
  department?: string;
  insurance?: string;
  height_cm?: number;
  weight_kg?: number;
  avatar_color?: string;
  emergency_contact?: { name?: string; relation?: string; phone?: string };
  admit_date?: string;
  code_status?: string;
}
interface ChildRow {
  id: string;
  patient_id: string;
  table: string;
  substance?: string; reaction?: string; severity?: string; noted?: string;
  name?: string; dose?: string; route?: string; frequency?: string; status?: string; start_date?: string; prescribed_by?: string; class?: string;
  value?: string; unit?: string; range?: string; flag?: string; category?: string; collected?: string;
  recorded_at?: string; temp?: number; hr?: number; bp_sys?: number; bp_dia?: number; rr?: number; spo2?: number; pain?: number;
  event_date?: string; title?: string; type?: string; description?: string; provider?: string;
  note_date?: string; author?: string; author_role?: string; note_type?: string; content?: string;
}

function assemblePatient(p: PatientRow, children: ChildRow[]): Patient {
  const byTable: Record<string, ChildRow[]> = {};
  for (const c of children) {
    (byTable[c.table] ??= []).push(c);
  }
  return {
    id: p.id,
    mrn: p.mrn,
    firstName: p.first_name,
    lastName: p.last_name,
    preferredName: p.preferred_name ?? undefined,
    dateOfBirth: p.date_of_birth,
    gender: p.gender,
    pronouns: p.pronouns ?? "",
    bloodType: p.blood_type ?? "",
    phone: p.phone ?? "",
    email: p.email ?? "",
    address: p.address ?? "",
    status: p.status,
    acuity: p.acuity,
    primaryPhysician: p.primary_physician ?? "",
    room: p.room ?? undefined,
    department: p.department ?? "",
    insurance: p.insurance ?? "",
    heightCm: p.height_cm ?? 0,
    weightKg: p.weight_kg ?? 0,
    avatarColor: p.avatar_color ?? "#13726c",
    initials: `${(p.first_name?.[0] ?? "")}${(p.last_name?.[0] ?? "")}`.toUpperCase(),
    allergies: (byTable.allergies ?? []).map((a) => ({ id: a.id, substance: a.substance ?? "", reaction: a.reaction ?? "", severity: a.severity ?? "Mild", noted: a.noted ?? "" })),
    medications: (byTable.medications ?? []).map((m) => ({ id: m.id, name: m.name ?? "", dose: m.dose ?? "", route: m.route ?? "", frequency: m.frequency ?? "", status: m.status ?? "Active", startDate: m.start_date ?? "", prescribedBy: m.prescribed_by ?? "", class: m.class ?? "" })),
    vitals: (byTable.vitals ?? []).map((v) => ({ id: v.id, timestamp: v.recorded_at ?? "", temp: v.temp ?? 0, hr: v.hr ?? 0, bpSys: v.bp_sys ?? 0, bpDia: v.bp_dia ?? 0, rr: v.rr ?? 0, spo2: v.spo2 ?? 0, pain: v.pain ?? 0 })),
    history: (byTable.history ?? []).map((h) => ({ id: h.id, date: h.event_date ?? "", title: h.title ?? "", type: h.type ?? "Visit", description: h.description ?? "", provider: h.provider ?? "" })),
    notes: (byTable.notes ?? []).map((n) => ({ id: n.id, date: n.note_date ?? "", author: n.author ?? "", role: n.author_role ?? "", type: n.note_type ?? "Progress", content: n.content ?? "" })),
    emergencyContact: p.emergency_contact?.name
      ? { name: p.emergency_contact.name, relation: p.emergency_contact.relation ?? "", phone: p.emergency_contact.phone ?? "" }
      : { name: "", relation: "", phone: "" },
    admitDate: p.admit_date ? String(p.admit_date) : undefined,
    codeStatus: p.code_status ?? "Full Code",
  } as Patient;
}

// Fetch the six clinical child tables, optionally scoped to one patient.
// Each row is tagged with its table name so assemblePatient can bucket them.
async function fetchChildRows(patientId?: string): Promise<ChildRow[]> {
  const tables = ["allergies", "medications", "vitals", "history", "notes"] as const;
  const buckets = await Promise.all(
    tables.map(async (t) => {
      const base = supabase.from(t).select("*");
      const { data, error } = await (patientId ? base.eq("patient_id", patientId) : base);
      ensure(error, `Failed to load ${t}`);
      return (data ?? []).map((r) => ({ ...r, table: t }));
    })
  );
  return buckets.flat() as ChildRow[];
}

export async function loadPatients(): Promise<Patient[]> {
  // Spec 2026-09-28: MRNs should read in ascending order everywhere clients are listed.
  const byMrn = (a: Patient, b: Patient) => a.mrn.localeCompare(b.mrn);
  if (demoFallback("loadPatients")) return [...mockPatients].sort(byMrn);
  const { data: ps, error } = await supabase.from("patients").select("*");
  ensure(error, "Failed to load patients");
  const children = await fetchChildRows();
  return (ps ?? []).map((p) => assemblePatient(p, children.filter((c) => c.patient_id === p.id))).sort(byMrn);
}

// Single-patient fetch: queries scoped by id instead of load-all-then-filter.
export async function loadPatient(id: string): Promise<Patient | null> {
  if (demoFallback("loadPatient")) return mockPatients.find((p) => p.id === id) ?? null;
  const { data: p, error } = await supabase.from("patients").select("*").eq("id", id).maybeSingle();
  ensure(error, "Failed to load patient");
  if (!p) return null;
  const children = await fetchChildRows(id);
  return assemblePatient(p, children);
}

// ============================================================================
// Secure Messages — conversation threads, recipient search, broadcasts.
//
// Every server path is an RPC: list_message_threads(), list_thread_messages(),
// search_message_recipients(), list_message_broadcast_scopes(), send_message()
// and mark_message_thread_read(). The browser never inserts into messages
// directly — that path was the production RLS failure and let senders address
// arbitrary rows. Demo mode resolves an in-memory thread store seeded from the
// fixture; a production build with no backend still throws via demoFallback().
// ============================================================================

const ROLE_PLURALS: Record<string, string> = {
  doctor: "Doctors",
  nurse: "Nurses",
  reception: "Reception",
  admin: "Admins",
  lab: "Lab",
};

const MESSAGE_ERROR_COPY: Record<string, string> = {
  FORBIDDEN: "Your role cannot use messaging in this workspace.",
  SUBJECT_REQUIRED: "Subject is required.",
  SUBJECT_TOO_LONG: "Subject must be 200 characters or fewer.",
  BODY_REQUIRED: "Write a message before sending.",
  BODY_TOO_LONG: "Message must be 8000 characters or fewer.",
  INVALID_PRIORITY: "Choose a valid priority.",
  INVALID_CATEGORY: "Choose a valid category.",
  NO_RECIPIENTS: "Add at least one active recipient.",
  RECIPIENT_UNAVAILABLE: "One or more recipients are inactive or outside this workspace.",
  INVALID_BROADCAST_SCOPE: "Choose a valid broadcast audience.",
  THREAD_APPEND_ONLY: "Replies go to the existing conversation only.",
  THREAD_NOT_FOUND: "That conversation is no longer available.",
};

function readableRpcError(error: { message?: string } | null, fallback: string): string {
  const raw = error?.message ?? fallback;
  const key = Object.keys(MESSAGE_ERROR_COPY).find((k) => raw.includes(k));
  return key ? MESSAGE_ERROR_COPY[key] : raw;
}

interface DemoThread {
  id: string;
  subject: string;
  isBroadcast: boolean;
  broadcastScope: string | null;
  participants: MessageRecipient[];
  messages: Message[];
  lastReadAt: string | null;
  updatedAt: string;
}

const DEMO_ME_ID = "demo-me";
const DEMO_ME: MessageRecipient = { id: DEMO_ME_ID, name: "You", email: "", roles: [] };
const DEMO_ROLE_KEYS: Role[] = ["doctor", "nurse", "reception", "admin", "lab"];
// ponytail: browser-memory store seeded from the fixture — a reload resets
// demo conversations. The Supabase RPC path above is the persistent upgrade.
// The fixture directory has no emails, so demo search matches name and role.
let demoThreadStore: DemoThread[] | null = null;
let demoSeq = 0;

function demoThreads(): DemoThread[] {
  if (demoThreadStore) return demoThreadStore;
  demoThreadStore = mockMessages.map((m) => ({
    id: `demo-thread-${m.id}`,
    subject: m.subject,
    isBroadcast: false,
    broadcastScope: null,
    participants: [
      { id: `demo-sender-${m.id}`, name: m.from, email: "", roles: [m.fromRole] },
      DEMO_ME,
    ],
    messages: [m],
    lastReadAt: m.read ? m.time : null,
    updatedAt: m.time,
  }));
  return demoThreadStore;
}

function demoRecipient(u: { id: string; name: string; roles: readonly string[] }): MessageRecipient {
  return { id: u.id, name: u.name, email: "", roles: [...u.roles] };
}

function demoTime(value: string): number {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function demoUnreadCount(t: DemoThread): number {
  const readAt = t.lastReadAt ? demoTime(t.lastReadAt) : null;
  return t.messages.filter(
    (m) => !m.sent && !m.read && (readAt === null || demoTime(m.time) > readAt)
  ).length;
}

function demoSummary(t: DemoThread): MessageThreadSummary {
  const ordered = [...t.messages].sort((a, b) => demoTime(a.time) - demoTime(b.time));
  return {
    id: t.id,
    subject: t.subject,
    isBroadcast: t.isBroadcast,
    broadcastScope: t.broadcastScope,
    participantCount: t.participants.length,
    participants: t.participants,
    unreadCount: demoUnreadCount(t),
    sentCount: t.messages.filter((m) => m.sent).length,
    receivedCount: t.messages.filter((m) => !m.sent).length,
    hasUrgent: t.messages.some((m) => m.priority === "Urgent"),
    lastMessage: ordered[ordered.length - 1] ?? null,
    updatedAt: t.updatedAt,
  };
}

function demoScopeLabel(scope: string | null): string {
  if (!scope || scope === "all") return "All workspace members";
  const role = scope.startsWith("role:") ? scope.slice(5) : "";
  return ROLE_PLURALS[role] ?? "Workspace members";
}

function demoThreadRecipientLabel(t: DemoThread): string {
  if (t.isBroadcast) return demoScopeLabel(t.broadcastScope);
  const others = t.participants.filter((p) => p.id !== DEMO_ME_ID);
  if (!others.length) return "You";
  const names = others.slice(0, 4).map((p) => p.name);
  return names.join(", ") + (others.length > 4 ? ` +${others.length - 4}` : "");
}

function demoSearchRecipients(query: string): MessageRecipient[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return USERS.map((u) => {
    const name = u.name.toLowerCase();
    const roles = u.roles.map((r) => r.toLowerCase());
    const rank =
      name === q ? 0
      : name.startsWith(q) ? 1
      : name.includes(q) ? 2
      : roles.some((r) => r.startsWith(q)) ? 3
      : roles.some((r) => r.includes(q)) ? 4
      : -1;
    return { recipient: demoRecipient(u), rank };
  })
    .filter((x) => x.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.recipient.name.localeCompare(b.recipient.name))
    .slice(0, 8)
    .map((x) => x.recipient);
}

function demoBroadcastScopes(): MessageBroadcastScopeOption[] {
  return [
    { scope: "all", label: "All workspace members", roleKey: null, memberCount: USERS.length },
    ...DEMO_ROLE_KEYS.map((role) => ({
      scope: `role:${role}`,
      label: ROLE_PLURALS[role],
      roleKey: role,
      memberCount: USERS.filter((u) => u.roles.includes(role)).length,
    })).filter((o) => o.memberCount > 0),
  ];
}

async function demoSendThreadMessage(
  input: SendMessageInput
): Promise<{ result?: SendMessageResult; error?: string }> {
  const store = demoThreads();
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (!subject) return { error: MESSAGE_ERROR_COPY.SUBJECT_REQUIRED };
  if (!body) return { error: MESSAGE_ERROR_COPY.BODY_REQUIRED };
  const time = new Date().toISOString();
  const id = `demo-msg-${++demoSeq}-${Date.now()}`;

  if (input.threadId) {
    const thread = store.find((t) => t.id === input.threadId);
    if (!thread) return { error: MESSAGE_ERROR_COPY.THREAD_NOT_FOUND };
    thread.messages.push({
      id, from: DEMO_ME.name, fromRole: "You", to: demoThreadRecipientLabel(thread),
      subject: thread.subject, preview: body.slice(0, 80), body, time, read: true,
      priority: input.priority, category: input.category, sent: true,
    });
    thread.updatedAt = time;
    return {
      result: {
        threadId: thread.id, messageId: id, recipientCount: Math.max(thread.participants.length - 1, 0),
        broadcast: thread.isBroadcast, subject: thread.subject,
      },
    };
  }

  if (input.broadcastScope) {
    const scope = input.broadcastScope;
    const role = scope.startsWith("role:") ? scope.slice(5) : null;
    const targets = USERS.filter((u) => (role ? u.roles.includes(role as Role) : true));
    if (!targets.length) return { error: MESSAGE_ERROR_COPY.NO_RECIPIENTS };
    const label = demoScopeLabel(scope);
    const thread: DemoThread = {
      id: `demo-thread-${++demoSeq}-${Date.now()}`,
      subject, isBroadcast: true, broadcastScope: scope,
      participants: [...targets.map(demoRecipient), DEMO_ME],
      messages: [], lastReadAt: null, updatedAt: time,
    };
    thread.messages.push({
      id, from: DEMO_ME.name, fromRole: "You", to: label, subject, preview: body.slice(0, 80),
      body, time, read: true, priority: input.priority, category: input.category, sent: true,
    });
    store.push(thread);
    return {
      result: {
        threadId: thread.id, messageId: id, recipientCount: targets.length,
        broadcast: true, subject,
      },
    };
  }

  const ids = Array.from(new Set(input.recipientIds ?? []));
  if (!ids.length) return { error: MESSAGE_ERROR_COPY.NO_RECIPIENTS };
  const targets = ids
    .map((rid) => USERS.find((u) => u.id === rid))
    .filter((u): u is (typeof USERS)[number] => !!u);
  if (targets.length !== ids.length) {
    return { error: MESSAGE_ERROR_COPY.RECIPIENT_UNAVAILABLE };
  }
  const participants = [...targets.map(demoRecipient), DEMO_ME];
  const key = participants.map((p) => p.id).sort().join("|");
  let thread = store.find(
    (t) => !t.isBroadcast && t.participants.map((p) => p.id).sort().join("|") === key
  );
  if (!thread) {
    thread = {
      id: `demo-thread-${++demoSeq}-${Date.now()}`,
      subject, isBroadcast: false, broadcastScope: null,
      participants, messages: [], lastReadAt: null, updatedAt: time,
    };
    store.push(thread);
  }
  thread.messages.push({
    id, from: DEMO_ME.name, fromRole: "You",
    to: targets.map((u) => u.name).join(", "), subject: thread.subject,
    preview: body.slice(0, 80), body, time, read: true,
    priority: input.priority, category: input.category, sent: true,
  });
  thread.updatedAt = time;
  return {
    result: {
      threadId: thread.id, messageId: id, recipientCount: targets.length,
      broadcast: false, subject: thread.subject,
    },
  };
}

function mapRecipient(row: {
  id?: string; name?: string | null; email?: string | null; roles?: string[] | null;
}): MessageRecipient {
  return {
    id: row.id ?? "",
    name: row.name ?? "Staff member",
    email: row.email ?? "",
    roles: Array.isArray(row.roles) ? row.roles : [],
  };
}

function mapThreadMessage(
  row: {
    id?: string; subject?: string | null; body?: string | null; recipient?: string | null;
    from_role?: string | null; sender_id?: string | null; sender_name?: string | null;
    created_at?: string | null; priority?: string | null; category?: string | null;
    read?: boolean | null;
  },
  myId: string
): Message {
  const sent = !!row.sender_id && row.sender_id === myId;
  return {
    id: row.id ?? "",
    from: row.sender_name ?? row.from_role ?? "System",
    fromRole: row.from_role ?? "System",
    to: row.recipient ?? undefined,
    subject: row.subject ?? "",
    preview: (row.body ?? "").slice(0, 80),
    body: row.body ?? "",
    time: row.created_at ?? "",
    read: sent ? true : (row.read ?? false),
    priority: (row.priority ?? "Normal") as Message["priority"],
    category: (row.category ?? "Staff") as Message["category"],
    sent,
  };
}

function mapThreadSummary(
  row: {
    id?: string; subject?: string | null; is_broadcast?: boolean; broadcast_scope?: string | null;
    participant_count?: number; participants?: unknown[]; unread_count?: number;
    sent_count?: number; received_count?: number; has_urgent?: boolean;
    last_message?: Parameters<typeof mapThreadMessage>[0] | null; updated_at?: string | null;
  },
  myId: string
): MessageThreadSummary {
  const lastMessage = row.last_message ? mapThreadMessage(row.last_message, myId) : null;
  return {
    id: row.id ?? "",
    subject: row.subject ?? lastMessage?.subject ?? "Conversation",
    isBroadcast: !!row.is_broadcast,
    broadcastScope: row.broadcast_scope ?? null,
    participantCount: row.participant_count ?? 0,
    participants: (row.participants ?? []).map((p) => mapRecipient(p as Parameters<typeof mapRecipient>[0])),
    unreadCount: row.unread_count ?? 0,
    sentCount: row.sent_count ?? 0,
    receivedCount: row.received_count ?? 0,
    hasUrgent: !!row.has_urgent,
    lastMessage,
    updatedAt: row.updated_at ?? lastMessage?.time ?? "",
  };
}

async function currentProfileId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? "";
}

export async function loadMessageThreads(): Promise<MessageThreadSummary[]> {
  if (demoFallback("loadMessageThreads")) {
    return demoThreads()
      .map(demoSummary)
      .sort((a, b) => demoTime(b.updatedAt) - demoTime(a.updatedAt));
  }
  const myId = await currentProfileId();
  if (!myId) throw new Error("Not signed in.");
  const { data, error } = await supabase.rpc("list_message_threads", { p_limit: 50 });
  if (error) throw new Error(readableRpcError(error, "Failed to load message threads"));
  const rows = Array.isArray(data) ? data : [];
  return rows.map((row) => mapThreadSummary(row as Parameters<typeof mapThreadSummary>[0], myId));
}

export async function loadMessageThread(threadId: string): Promise<MessageThreadDetail> {
  if (demoFallback("loadMessageThread")) {
    const thread = demoThreads().find((t) => t.id === threadId);
    if (!thread) throw new Error(MESSAGE_ERROR_COPY.THREAD_NOT_FOUND);
    return {
      id: thread.id,
      subject: thread.subject,
      isBroadcast: thread.isBroadcast,
      broadcastScope: thread.broadcastScope,
      participantCount: thread.participants.length,
      participants: thread.participants,
      messages: [...thread.messages].sort((a, b) => demoTime(a.time) - demoTime(b.time)),
    };
  }
  const myId = await currentProfileId();
  if (!myId) throw new Error("Not signed in.");
  const { data, error } = await supabase.rpc("list_thread_messages", {
    p_thread: threadId,
    p_limit: 200,
  });
  if (error) throw new Error(readableRpcError(error, "Failed to load conversation"));
  if (!data) throw new Error(MESSAGE_ERROR_COPY.THREAD_NOT_FOUND);
  const row = data as Parameters<typeof mapThreadSummary>[0] & { messages?: unknown[] };
  return {
    id: row.id ?? threadId,
    subject: row.subject ?? "Conversation",
    isBroadcast: !!row.is_broadcast,
    broadcastScope: row.broadcast_scope ?? null,
    participantCount: row.participant_count ?? 0,
    participants: (row.participants ?? []).map((p) =>
      mapRecipient(p as Parameters<typeof mapRecipient>[0])
    ),
    messages: (row.messages ?? []).map((m) =>
      mapThreadMessage(m as Parameters<typeof mapThreadMessage>[0], myId)
    ),
  };
}

export async function markMessageThreadRead(threadId: string): Promise<void> {
  if (demoFallback("markMessageThreadRead")) {
    const thread = demoThreads().find((t) => t.id === threadId);
    if (thread) {
      thread.lastReadAt = new Date().toISOString();
      thread.messages = thread.messages.map((m) => (m.sent ? m : { ...m, read: true }));
    }
    return;
  }
  const { error } = await supabase.rpc("mark_message_thread_read", { p_thread: threadId });
  if (error) throw new Error(readableRpcError(error, "Failed to mark conversation read"));
}

export async function searchMessageRecipients(query: string): Promise<MessageRecipient[]> {
  if (demoFallback("searchMessageRecipients")) return demoSearchRecipients(query);
  const q = query.trim();
  if (!q) return [];
  const { data, error } = await supabase.rpc("search_message_recipients", {
    p_query: q,
    p_limit: 8,
  });
  if (error) throw new Error(readableRpcError(error, "Recipient search failed"));
  return Array.isArray(data)
    ? data.map((row) => mapRecipient(row as Parameters<typeof mapRecipient>[0]))
    : [];
}

export async function loadMessageBroadcastScopes(): Promise<MessageBroadcastScopeOption[]> {
  if (demoFallback("loadMessageBroadcastScopes")) return demoBroadcastScopes();
  const { data, error } = await supabase.rpc("list_message_broadcast_scopes");
  if (error) throw new Error(readableRpcError(error, "Failed to load broadcast audiences"));
  if (!Array.isArray(data)) return [];
  return data.map((row) => {
    const r = row as { scope?: string; label?: string; role_key?: string | null; member_count?: number };
    return {
      scope: r.scope ?? "",
      label: r.label ?? "",
      roleKey: r.role_key ?? null,
      memberCount: r.member_count ?? 0,
    };
  });
}

export async function sendThreadMessage(
  input: SendMessageInput
): Promise<{ result?: SendMessageResult; error?: string }> {
  if (demoFallback("sendThreadMessage")) return demoSendThreadMessage(input);
  const { data, error } = await supabase.rpc("send_message", {
    p_subject: input.subject,
    p_body: input.body,
    p_priority: input.priority,
    p_category: input.category,
    p_recipient_ids: input.recipientIds ?? [],
    p_broadcast_scope: input.broadcastScope ?? null,
    p_thread_id: input.threadId ?? null,
  });
  if (error) return { error: readableRpcError(error, "Send failed") };
  const row = (data ?? {}) as {
    thread_id?: string; message_id?: string; recipient_count?: number;
    broadcast?: boolean; subject?: string;
  };
  return {
    result: {
      threadId: row.thread_id ?? "",
      messageId: row.message_id ?? "",
      recipientCount: row.recipient_count ?? 0,
      broadcast: !!row.broadcast,
      subject: row.subject ?? input.subject,
    },
  };
}

export async function loadAlerts(): Promise<Alert[]> {
  if (demoFallback("loadAlerts")) return mockAlerts;
  const { data, error } = await supabase.from("alerts").select("*"); // ponytail: alerts table assumed; seed separately
  ensure(error, "Failed to load alerts");
  return (data ?? []).map((a) => ({
    id: a.id, patientId: a.patient_id, patientName: a.patient_name, initials: a.initials ?? "",
    avatarColor: a.avatar_color ?? "#e11d48", type: a.type ?? "Alert", message: a.message ?? "",
    time: a.time ?? "", severity: a.severity ?? "Info",
  })) as Alert[];
}

export async function loadAppointments(): Promise<Appointment[]> {
  if (demoFallback("loadAppointments")) return mockAppointments;
  const { data, error } = await supabase.from("appointments").select("*");
  ensure(error, "Failed to load appointments");
  return (data ?? []).map((a) => ({
    id: a.id, patientId: a.patient_id, patientName: a.patient_name, patientInitials: a.patient_initials ?? "",
    avatarColor: a.avatar_color ?? "#13726c", time: a.time ?? "", durationMin: a.duration_min ?? 30,
    type: a.type ?? "Follow-up", department: a.department ?? "", status: a.status ?? "Scheduled", notes: a.notes ?? undefined,
  })) as Appointment[];
}

// ---- tiny async hook so pages stay declarative ----
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []): { data: T | null; loading: boolean; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    loader()
      .then((d) => active && setData(d))
      .catch((e) => active && setError(e instanceof Error ? e.message : "Load failed"))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, loading, error };
}
