import { describe, expect, it } from "vitest";
import { buildRecordSelectionParams, recordSelectionKey } from "./clientsSelection";

describe("clients URL selection helpers", () => {
  it("omits absent parts and keeps selection order stable", () => {
    expect(buildRecordSelectionParams({ monthId: "m1" }).toString()).toBe("monthId=m1");
    expect(buildRecordSelectionParams({ monthId: "m1", folderId: "f1" }).toString()).toBe(
      "monthId=m1&folderId=f1",
    );
  });

  it("adds the default visits tab when a client is selected", () => {
    const params = buildRecordSelectionParams({ monthId: "m1", folderId: "f1", membershipId: "b1" });
    expect(params.get("membershipId")).toBe("b1");
    expect(params.get("tab")).toBe("visits");
  });

  it("preserves the measurements tab and ignores tabs without a client", () => {
    const measurements = buildRecordSelectionParams({
      monthId: "m1",
      folderId: "f1",
      membershipId: "b1",
      tab: "measurements",
    });
    expect(measurements.get("tab")).toBe("measurements");
    const noClient = buildRecordSelectionParams({ monthId: "m1", folderId: "f1", tab: "measurements" });
    expect(noClient.has("tab")).toBe(false);
  });

  it("produces distinct keys for month, folder and client changes", () => {
    const base = { monthId: "m1", folderId: "f1", membershipId: "b1" };
    expect(recordSelectionKey(base)).toBe("m1|f1|b1");
    expect(recordSelectionKey({ ...base, membershipId: "b2" })).not.toBe(recordSelectionKey(base));
    expect(recordSelectionKey({ monthId: "m1", folderId: "f1" })).not.toBe(recordSelectionKey(base));
    expect(recordSelectionKey({ monthId: "m1" })).not.toBe(recordSelectionKey({ monthId: "m1", folderId: "f1" }));
  });
});
