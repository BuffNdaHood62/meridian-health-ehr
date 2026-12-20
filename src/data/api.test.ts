import { describe, expect, it } from "vitest";
import { DEMO_DATA_ALLOWED } from "../env";
import { appointments as mockAppointments, messages as mockMessages, patients as mockPatients } from "./mockData";
import {
  loadAppointments,
  loadMessageBroadcastScopes,
  loadMessageThread,
  loadMessageThreads,
  loadPatients,
  markMessageThreadRead,
  searchMessageRecipients,
  sendThreadMessage,
} from "./api";

// ============================================================================
// The demo build has no backend either, so the mock fallback must key on the
// MODE. This suite is the regression guard for the version of demoFallback()
// that called requireBackend() unconditionally and broke every loader in the
// demo artifact (unit tests stayed green because nothing exercised api.ts).
// ============================================================================

describe("data layer in demo mode", () => {
  it("runs without a configured backend", () => {
    expect(DEMO_DATA_ALLOWED).toBe(true);
  });

  it("serves the whole fixture instead of throwing", async () => {
    const patients = await loadPatients();
    expect(patients).toHaveLength(mockPatients.length);
    for (const p of patients) {
      expect(Array.isArray(p.medications)).toBe(true);
    }
  });

  it("serves appointments for the dashboard KPI", async () => {
    await expect(loadAppointments()).resolves.toHaveLength(mockAppointments.length);
  });
});

describe("secure messages in demo mode", () => {
  it("seeds one conversation thread per fixture message", async () => {
    const threads = await loadMessageThreads();
    expect(threads).toHaveLength(mockMessages.length);
    const first = await loadMessageThread(`demo-thread-${mockMessages[0].id}`);
    expect(first.messages[0].body).toBe(mockMessages[0].body);
  });

  it("searches recipients case-insensitively and returns [] for no match", async () => {
    const doctors = await searchMessageRecipients("DOC");
    expect(doctors.some((r) => r.name === "Dr. Sarah Chen")).toBe(true);
    await expect(searchMessageRecipients("zzzz-no-such-member")).resolves.toEqual([]);
    await expect(searchMessageRecipients("")).resolves.toEqual([]);
  });

  it("sends a direct message, keeps continuity, and clears unread on read", async () => {
    const sent = await sendThreadMessage({
      subject: "Lab follow-up",
      body: "Please recheck the morning panel.",
      priority: "High",
      category: "Lab",
      recipientIds: ["NUR-0307"],
    });
    expect(sent.error).toBeUndefined();
    expect(sent.result?.recipientCount).toBe(1);
    const again = await sendThreadMessage({
      subject: "Different subject",
      body: "Same two people, same conversation.",
      priority: "Normal",
      category: "Staff",
      recipientIds: ["NUR-0307"],
    });
    expect(again.result?.threadId).toBe(sent.result?.threadId);

    const detail = await loadMessageThread(sent.result!.threadId);
    expect(detail.messages).toHaveLength(2);
    await markMessageThreadRead(detail.id);
    const threads = await loadMessageThreads();
    expect(threads.find((t) => t.id === detail.id)?.unreadCount).toBe(0);
  });

  it("rejects deactivated/unknown recipients and empty direct lists", async () => {
    const unknown = await sendThreadMessage({
      subject: "Probe",
      body: "Nobody",
      priority: "Normal",
      category: "Staff",
      recipientIds: ["not-a-user"],
    });
    expect(unknown.error).toBe("One or more recipients are inactive or outside this workspace.");
    const empty = await sendThreadMessage({
      subject: "Probe",
      body: "Nobody",
      priority: "Normal",
      category: "Staff",
      recipientIds: [],
    });
    expect(empty.result).toBeUndefined();
  });

  it("broadcasts to a role scope with the full audience count", async () => {
    const scopes = await loadMessageBroadcastScopes();
    expect(scopes.some((s) => s.scope === "role:doctor" && s.memberCount > 0)).toBe(true);
    const broadcast = await sendThreadMessage({
      subject: "Clinic reminder",
      body: "Protocol update for all doctors.",
      priority: "Normal",
      category: "Staff",
      broadcastScope: "role:doctor",
    });
    expect(broadcast.result?.broadcast).toBe(true);
    expect(broadcast.result?.recipientCount).toBe(1);
    const threads = await loadMessageThreads();
    const thread = threads.find((t) => t.id === broadcast.result?.threadId);
    expect(thread?.isBroadcast).toBe(true);
    expect(thread?.broadcastScope).toBe("role:doctor");
  });
});
