import { describe, expect, it } from "vitest";
import type { ClinicalConsent } from "../types";
import { consentProblems, consentRecordLines, consentSummary, emptyConsent, isConsentComplete, sealConsent } from "./consent";

function completeConsent(): ClinicalConsent {
  return {
    ...emptyConsent(),
    caregiverName: "Grace Etim",
    relationship: "Mother",
    clinicalCare: true,
    dataUse: true,
    electronicRecords: true,
    childAssent: true,
    followUpContact: true,
    photosVideos: false,
    communications: true,
    method: "verbal_witnessed",
    takenBy: "Nurse Patel",
    recordedAt: "2026-11-29T10:00:00.000Z",
  };
}

describe("clinical consent", () => {
  it("requires identity, method, staff name and all care permissions", () => {
    const problems = consentProblems(emptyConsent());
    expect(problems).toContain("Enter the person giving consent.");
    expect(problems).toContain("Clinical care consent is required.");
    expect(problems).toContain("Select how consent was given.");
    expect(isConsentComplete(emptyConsent())).toBe(false);
  });

  it("does not require optional contact, media or update permissions", () => {
    const consent = completeConsent();
    consent.followUpContact = false;
    consent.photosVideos = false;
    consent.communications = false;
    expect(isConsentComplete(consent)).toBe(true);
  });

  it("summarizes the recorded method and optional permissions", () => {
    expect(consentSummary(completeConsent())).toMatch(/Verbal, witnessed/);
    expect(consentSummary(completeConsent())).toMatch(/follow-up, updates/);
    expect(consentSummary(completeConsent())).not.toMatch(/photos\/videos/);
  });

  it("renders consent details for record export", () => {
    const lines = consentRecordLines(completeConsent());
    expect(lines).toContain("Given by: Grace Etim (Mother)");
    expect(lines).toContain("Taken by: Nurse Patel");
    expect(lines.some((line) => line.startsWith("Optional:"))).toBe(true);
  });

  it("stamps the recorded time without mutating the input consent", () => {
    const consent = { ...completeConsent(), recordedAt: "" };
    const sealed = sealConsent(consent, new Date("2026-12-19T09:00:00.000Z"));
    expect(sealed.recordedAt).toBe("2026-12-19T09:00:00.000Z");
    expect(consent.recordedAt).toBe("");
  });
});
