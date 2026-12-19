// ============================================================================
// Clients selection <-> URL helpers (pure, testable).
// The URL mirrors the current month/folder/client selection. Internal selection
// changes mark the written URL as already applied, so the one-shot deep-link
// restore effect only runs for initial links and external history navigation.
// ============================================================================

export interface RecordSelection {
  monthId?: string | null;
  folderId?: string | null;
  membershipId?: string | null;
}

export function recordSelectionKey(selection: RecordSelection): string {
  return `${selection.monthId ?? ""}|${selection.folderId ?? ""}|${selection.membershipId ?? ""}`;
}

export function buildRecordSelectionParams(
  selection: RecordSelection & { tab?: string | null },
): URLSearchParams {
  const next = new URLSearchParams();
  if (selection.monthId) next.set("monthId", selection.monthId);
  if (selection.folderId) next.set("folderId", selection.folderId);
  if (selection.membershipId) {
    next.set("membershipId", selection.membershipId);
    next.set("tab", selection.tab === "measurements" ? "measurements" : "visits");
  }
  return next;
}
