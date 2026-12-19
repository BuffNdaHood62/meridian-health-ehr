import type { ClinicalConsent } from "../types";

export function emptyConsent(): ClinicalConsent {
  return {
    caregiverName: "",
    relationship: "",
    clinicalCare: false,
    dataUse: false,
    electronicRecords: false,
    childAssent: false,
    followUpContact: false,
    photosVideos: false,
    communications: false,
    method: "",
    takenBy: "",
    recordedAt: "",
  };
}

export function consentProblems(consent: ClinicalConsent): string[] {
  const problems: string[] = [];
  if (!consent.caregiverName.trim()) problems.push("Enter the person giving consent.");
  if (!consent.relationship) problems.push("Select the relationship to the client.");
  if (!consent.clinicalCare) problems.push("Clinical care consent is required.");
  if (!consent.dataUse) problems.push("Data collection and use consent is required.");
  if (!consent.electronicRecords) problems.push("Electronic record consent is required.");
  if (!consent.childAssent) problems.push("Record child assent or that it is not applicable.");
  if (!consent.method) problems.push("Select how consent was given.");
  if (!consent.takenBy.trim()) problems.push("Enter who took the consent.");
  return problems;
}

export function isConsentComplete(consent: ClinicalConsent): boolean {
  return consentProblems(consent).length === 0;
}

/** Stamps the moment consent was taken; call once, right before the write. */
export function sealConsent(consent: ClinicalConsent, at: Date = new Date()): ClinicalConsent {
  return { ...consent, recordedAt: at.toISOString() };
}

export function consentSummary(consent: ClinicalConsent): string {
  if (!isConsentComplete(consent)) return "Consent incomplete";
  const method = consent.method === "verbal_witnessed" ? "Verbal, witnessed" : "Signed paper form";
  const optional = [
    consent.followUpContact ? "follow-up" : "",
    consent.photosVideos ? "photos/videos" : "",
    consent.communications ? "updates" : "",
  ].filter(Boolean);
  return `${method} · ${consent.caregiverName} (${consent.relationship}) · taken by ${consent.takenBy}${optional.length ? ` · optional: ${optional.join(", ")}` : ""}`;
}

export function consentRecordLines(consent: ClinicalConsent): string[] {
  return [
    "Consent",
    `Given by: ${consent.caregiverName || "—"} (${consent.relationship || "—"})`,
    `Method: ${consent.method === "verbal_witnessed" ? "Verbal, witnessed" : consent.method === "signed_paper" ? "Signed paper form" : "—"}`,
    `Taken by: ${consent.takenBy || "—"}`,
    `Recorded: ${consent.recordedAt ? new Date(consent.recordedAt).toLocaleString() : "—"}`,
    `Required: care ${consent.clinicalCare ? "yes" : "no"} · data use ${consent.dataUse ? "yes" : "no"} · electronic record ${consent.electronicRecords ? "yes" : "no"} · assent/not applicable ${consent.childAssent ? "yes" : "no"}`,
    `Optional: follow-up ${consent.followUpContact ? "yes" : "no"} · photos/videos ${consent.photosVideos ? "yes" : "no"} · updates ${consent.communications ? "yes" : "no"}`,
  ];
}
