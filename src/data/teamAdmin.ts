import { requireSupabase } from "../lib/supabase";
import type { Role } from "../users";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await requireSupabase().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export interface TeamAssignment {
  assignmentId: string;
  instanceId: string;
  roleKey: Role;
  label: string;
  slotNo: number;
}

export interface TeamMember {
  userId: string;
  fullName: string;
  email: string;
  legacyRole: Role;
  verified: boolean;
  disabledAt: string | null;
  isSelf: boolean;
  isOwner: boolean;
  membershipStatus: "active" | "suspended" | "removed";
  assignments: TeamAssignment[];
}

export interface TeamFreeSlot {
  instanceId: string;
  roleKey: Role;
  label: string;
  slotNo: number;
}

export interface TeamSnapshot {
  members: TeamMember[];
  freeSlots: TeamFreeSlot[];
}

interface TeamSnapshotRow {
  members: Array<{
    user_id: string;
    full_name: string;
    email: string;
    legacy_role: Role;
    verified: boolean;
    disabled_at: string | null;
    is_self: boolean;
    is_owner: boolean;
    membership_status: TeamMember["membershipStatus"];
    assignments: Array<{
      assignment_id: string;
      instance_id: string;
      role_key: Role;
      label: string;
      slot_no: number;
    }>;
  }>;
  free_slots: Array<{
    instance_id: string;
    role_key: Role;
    label: string;
    slot_no: number;
  }>;
}

export async function listTeamMembers(): Promise<TeamSnapshot> {
  const row = await rpc<TeamSnapshotRow>("list_team_members");
  return {
    members: (row.members ?? []).map((m) => ({
      userId: m.user_id,
      fullName: m.full_name,
      email: m.email,
      legacyRole: m.legacy_role,
      verified: m.verified,
      disabledAt: m.disabled_at,
      isSelf: m.is_self,
      isOwner: m.is_owner,
      membershipStatus: m.membership_status,
      assignments: (m.assignments ?? []).map((a) => ({
        assignmentId: a.assignment_id,
        instanceId: a.instance_id,
        roleKey: a.role_key,
        label: a.label,
        slotNo: a.slot_no,
      })),
    })),
    freeSlots: (row.free_slots ?? []).map((s) => ({
      instanceId: s.instance_id,
      roleKey: s.role_key,
      label: s.label,
      slotNo: s.slot_no,
    })),
  };
}

export async function approveProfileAsRole(userId: string, role: Role): Promise<void> {
  await rpc("approve_profile", { p_user_id: userId, p_role: role });
}

export async function assignRoleSlot(userId: string, instanceId: string): Promise<void> {
  await rpc("assign_role", { p_user: userId, p_role_instance: instanceId });
}

export async function revokeRoleAssignment(assignmentId: string): Promise<void> {
  await rpc("revoke_role", { p_assignment: assignmentId });
}

export async function suspendTeamMember(userId: string, suspended: boolean): Promise<void> {
  await rpc("suspend_membership", { p_user: userId, p_suspended: suspended });
}

export async function createRoleSlot(roleKey: Role, label?: string): Promise<string> {
  return rpc<string>("create_role_instance", { p_role_key: roleKey, p_label: label ?? null });
}
