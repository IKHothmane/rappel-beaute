import { describe, expect, it } from "vitest";
import { validateUpdateStaff } from "@/lib/validation/staff";

describe("modification d'une employée", () => {
  it("efface les champs vidés", () => {
    const result = validateUpdateStaff({ phone: "", email: "", position: "", hireDate: "" });
    expect(result).toEqual({ ok: true, data: { phone: null, email: null, position: null, hireDate: null } });
  });

  it("laisse intacts les champs absents", () => {
    expect(validateUpdateStaff({ status: "INACTIVE" })).toEqual({ ok: true, data: { status: "INACTIVE" } });
  });
});
