import { describe, expect, it } from "vitest";
import { ageBandFromDob, normaliseDemographics } from "./demographics";

describe("demographics helpers", () => {
  it("derives age bands only for valid past dates of birth", () => {
    expect(ageBandFromDob("")).toBe("");
    expect(ageBandFromDob("not-a-date")).toBe("");
    expect(ageBandFromDob("1990-05-04")).toBe("Above 20 years");
    const future = new Date(Date.now() + 400 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    expect(ageBandFromDob(future)).toBe("");
  });

  it("normalises stored records with missing fields and N/A flags", () => {
    expect(normaliseDemographics({ phone: "08000000000", notApplicable: ["address", 4] })).toEqual({
      firstName: "",
      lastName: "",
      dob: "",
      gender: "Male",
      phone: "08000000000",
      address: "",
      nextOfKin: "",
      nextOfKinPhone: "",
      motherName: "",
      motherPhone: "",
      fatherName: "",
      fatherPhone: "",
      notApplicable: ["address"],
    });
  });
});
