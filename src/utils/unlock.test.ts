import { describe, expect, it } from "vitest";
import { formatRemaining, remainingSeconds } from "./unlock";

describe("folder unlock countdown helpers", () => {
  it("rounds the remaining time up so the label never shows 00:00 while still unlocked", () => {
    const now = Date.parse("2026-12-19T10:00:00.000Z");
    expect(remainingSeconds("2026-12-19T10:15:00.000Z", now)).toBe(900);
    expect(remainingSeconds("2026-12-19T10:00:00.200Z", now)).toBe(1);
    expect(remainingSeconds("2026-12-19T10:00:00.000Z", now)).toBe(0);
  });

  it("clamps elapsed and invalid timestamps to zero", () => {
    const now = Date.parse("2026-12-19T10:00:00.000Z");
    expect(remainingSeconds("2026-12-19T09:00:00.000Z", now)).toBe(0);
    expect(remainingSeconds("not-a-date", now)).toBe(0);
    expect(remainingSeconds(null, now)).toBe(0);
  });

  it("formats mm:ss including windows longer than an hour", () => {
    expect(formatRemaining(0)).toBe("00:00");
    expect(formatRemaining(59)).toBe("00:59");
    expect(formatRemaining(60)).toBe("01:00");
    expect(formatRemaining(899)).toBe("14:59");
    expect(formatRemaining(7200)).toBe("120:00");
    expect(formatRemaining(-5)).toBe("00:00");
  });
});
