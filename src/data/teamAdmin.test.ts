import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  approveProfileAsRole,
  assignRoleSlot,
  listTeamMembers,
  revokeRoleAssignment,
  suspendTeamMember,
} from "./teamAdmin";

const mocks = vi.hoisted(() => ({
  requireSupabase: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
  requireSupabase: mocks.requireSupabase,
}));

describe("team admin data client", () => {
  beforeEach(() => {
    mocks.requireSupabase.mockReset();
    mocks.rpc.mockReset();
    mocks.requireSupabase.mockReturnValue({ rpc: mocks.rpc });
  });

  it("maps the team snapshot RPC into domain types", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        members: [{
          user_id: "user-1",
          full_name: "Jane Doe",
          email: "jane@example.org",
          legacy_role: "doctor",
          verified: true,
          disabled_at: null,
          is_self: false,
          is_owner: false,
          membership_status: "active",
          assignments: [{
            assignment_id: "assignment-1",
            instance_id: "slot-1",
            role_key: "doctor",
            label: "Doctor-1",
            slot_no: 1,
          }],
        }],
        free_slots: [{
          instance_id: "slot-2",
          role_key: "admin",
          label: "Admin-2",
          slot_no: 2,
        }],
      },
      error: null,
    });

    await expect(listTeamMembers()).resolves.toEqual({
      members: [{
        userId: "user-1",
        fullName: "Jane Doe",
        email: "jane@example.org",
        legacyRole: "doctor",
        verified: true,
        disabledAt: null,
        isSelf: false,
        isOwner: false,
        membershipStatus: "active",
        assignments: [{
          assignmentId: "assignment-1",
          instanceId: "slot-1",
          roleKey: "doctor",
          label: "Doctor-1",
          slotNo: 1,
        }],
      }],
      freeSlots: [{ instanceId: "slot-2", roleKey: "admin", label: "Admin-2", slotNo: 2 }],
    });
    expect(mocks.rpc).toHaveBeenCalledWith("list_team_members", {});
  });

  it("calls the existing admin RPCs with their exact arguments", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    await approveProfileAsRole("user-1", "admin");
    await assignRoleSlot("user-1", "slot-9");
    await revokeRoleAssignment("assignment-1");
    await suspendTeamMember("user-1", true);

    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "approve_profile", { p_user_id: "user-1", p_role: "admin" });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "assign_role", { p_user: "user-1", p_role_instance: "slot-9" });
    expect(mocks.rpc).toHaveBeenNthCalledWith(3, "revoke_role", { p_assignment: "assignment-1" });
    expect(mocks.rpc).toHaveBeenNthCalledWith(4, "suspend_membership", { p_user: "user-1", p_suspended: true });
  });

  it("propagates server denials instead of hiding them", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "FORBIDDEN" },
    });

    await expect(listTeamMembers()).rejects.toThrow("FORBIDDEN");
  });
});
