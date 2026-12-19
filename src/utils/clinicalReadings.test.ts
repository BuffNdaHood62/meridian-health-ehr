import { describe, expect, it } from "vitest";
import type { ClinicalVisit, HealthMeasurement } from "../types";
import { buildClinicalReadings, visitHasVitals } from "./clinicalReadings";

const measurement: HealthMeasurement = {
  id: "m-1",
  membershipId: "mem-1",
  measuredAt: "2026-09-10T09:00:00Z",
  temperatureC: 36.8,
  weightKg: 52,
  bpSystolic: 110,
  bpDiastolic: 70,
  spo2: 98,
  heartRate: 78,
  recordedBy: "user-1",
  recordedByName: "Nurse Patel",
  createdAt: "2026-09-10T09:00:00Z",
  updatedAt: "2026-09-10T09:00:00Z",
};

const visit: ClinicalVisit = {
  id: "v-1",
  membershipId: "mem-1",
  beneficiaryId: "ben-1",
  source: "manual",
  sourceId: "idem-1",
  visitAt: "2026-09-12T09:00:00Z",
  facility: null,
  ageBand: null,
  status: "Not admitted",
  complaints: "Fever",
  allergies: null,
  diagnosis: null,
  vitals: {
    tempC: 38.4,
    spo2Pct: 96,
    bpSys: 118,
    bpDia: 76,
    pulseBpm: 88,
    respRate: 20,
    weightKg: 65,
    heightCm: null,
  },
  demographics: {},
  consent: null,
  payload: {},
  recordedBy: "user-2",
  recordedByName: "Dr. Sarah Chen",
  createdAt: "2026-09-12T09:00:00Z",
};

describe("clinical readings", () => {
  it("treats visits with at least one numeric vital as readings", () => {
    expect(visitHasVitals(visit)).toBe(true);
    const allNull = {
      tempC: null,
      spo2Pct: null,
      bpSys: null,
      bpDia: null,
      pulseBpm: null,
      respRate: null,
      weightKg: null,
      heightCm: null,
    };
    expect(visitHasVitals({ vitals: allNull })).toBe(false);
    expect(visitHasVitals({ vitals: { ...allNull, tempC: 0 } })).toBe(true);
  });

  it("combines measurements and visits newest first", () => {
    const readings = buildClinicalReadings([measurement], [visit]);
    expect(readings.map((reading) => reading.source)).toEqual(["visit", "measurement"]);
    expect(readings[0]).toMatchObject({
      id: "visit:v-1",
      readingAt: "2026-09-12T09:00:00Z",
      source: "visit",
      temperatureC: 38.4,
      weightKg: 65,
      bpSystolic: 118,
      bpDiastolic: 76,
      spo2: 96,
      heartRate: 88,
      respRate: 20,
      heightCm: null,
      recordedByName: "Dr. Sarah Chen",
    });
    expect(readings[0].measurement).toBeUndefined();
    expect(readings[1].measurement).toBe(measurement);
  });

  it("skips visits without vitals so empty encounters do not count as readings", () => {
    const emptyVisit = { ...visit, id: "v-empty", vitals: { ...visit.vitals } };
    for (const key of Object.keys(emptyVisit.vitals) as Array<keyof typeof emptyVisit.vitals>) {
      emptyVisit.vitals[key] = null;
    }
    const allNull = buildClinicalReadings([], [emptyVisit]);
    expect(allNull).toEqual([]);
    const malformed = { ...visit, id: "v-malformed", vitals: undefined as unknown as ClinicalVisit["vitals"] };
    expect(buildClinicalReadings([], [malformed])).toEqual([]);
  });

  it("keeps measurement-only records working and handles invalid dates", () => {
    const readings = buildClinicalReadings(
      [{ ...measurement, measuredAt: "not-a-date" }],
      [{ ...visit, visitAt: "2026-09-12T09:00:00Z" }],
    );
    expect(readings.map((reading) => reading.id)).toEqual(["visit:v-1", "measurement:m-1"]);
    expect(readings[1]).toMatchObject({
      source: "measurement",
      temperatureC: 36.8,
      bpSystolic: 110,
      spo2: 98,
      heartRate: 78,
      recordedByName: "Nurse Patel",
    });
  });
});
