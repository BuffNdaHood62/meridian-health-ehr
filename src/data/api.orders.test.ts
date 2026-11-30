import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadOrders } from "./api";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
}));

vi.mock("../env", () => ({ DEMO_DATA_ALLOWED: false }));
vi.mock("../lib/supabase", () => ({
  isSupabaseConfigured: true,
  requireBackend: vi.fn(),
  supabase: { from: mocks.from },
}));

describe("order loading", () => {
  beforeEach(() => {
    mocks.from.mockReset();
  });

  it("does not query orders before a patient is selected", async () => {
    await expect(loadOrders("")).resolves.toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
