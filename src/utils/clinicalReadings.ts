// ============================================================================
// Unified clinical readings (pure, testable).
// Clients can record vitals through a dedicated health measurement or through
// a clinical visit (unified intake and WWW imports both write visits). The UI
// treats both as readings so a client with intake vitals never shows 0.
// ============================================================================

import type { ClinicalVisit, ClinicalVisitVitals, HealthMeasurement } from "../types";

export type ClinicalReadingSource = "measurement" | "visit";

export interface ClinicalReading {
  id: string;
  readingAt: string;
  source: ClinicalReadingSource;
  temperatureC: number | null;
  weightKg: number | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
  spo2: number | null;
  heartRate: number | null;
  respRate: number | null;
  heightCm: number | null;
  recordedByName: string | null;
  /** The editable health_measurements row, when this reading came from one. */
  measurement?: HealthMeasurement;
}

function vitalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function visitHasVitals(visit: Pick<ClinicalVisit, "vitals"> | null | undefined): boolean {
  const vitals = visit?.vitals;
  if (!vitals) return false;
  return [
    vitals.tempC,
    vitals.spo2Pct,
    vitals.bpSys,
    vitals.bpDia,
    vitals.pulseBpm,
    vitals.respRate,
    vitals.weightKg,
    vitals.heightCm,
  ].some((value) => vitalNumber(value) !== null);
}

function readingTime(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function buildClinicalReadings(
  measurements: HealthMeasurement[],
  visits: ClinicalVisit[],
): ClinicalReading[] {
  const measurementReadings: ClinicalReading[] = measurements.map((measurement) => ({
    id: `measurement:${measurement.id}`,
    readingAt: measurement.measuredAt,
    source: "measurement",
    temperatureC: vitalNumber(measurement.temperatureC),
    weightKg: vitalNumber(measurement.weightKg),
    bpSystolic: vitalNumber(measurement.bpSystolic),
    bpDiastolic: vitalNumber(measurement.bpDiastolic),
    spo2: vitalNumber(measurement.spo2),
    heartRate: vitalNumber(measurement.heartRate),
    respRate: null,
    heightCm: null,
    recordedByName: measurement.recordedByName,
    measurement,
  }));

  const visitReadings: ClinicalReading[] = visits
    .filter((visit) => visitHasVitals(visit))
    .map((visit) => {
      const vitals: Partial<ClinicalVisitVitals> = visit.vitals ?? {};
      return {
        id: `visit:${visit.id}`,
        readingAt: visit.visitAt,
        source: "visit",
        temperatureC: vitalNumber(vitals.tempC),
        weightKg: vitalNumber(vitals.weightKg),
        bpSystolic: vitalNumber(vitals.bpSys),
        bpDiastolic: vitalNumber(vitals.bpDia),
        spo2: vitalNumber(vitals.spo2Pct),
        heartRate: vitalNumber(vitals.pulseBpm),
        respRate: vitalNumber(vitals.respRate),
        heightCm: vitalNumber(vitals.heightCm),
        recordedByName: visit.recordedByName,
      };
    });

  return [...measurementReadings, ...visitReadings].sort((a, b) => {
    const diff = readingTime(b.readingAt) - readingTime(a.readingAt);
    return Number.isNaN(diff) ? 0 : diff;
  });
}
