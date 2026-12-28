import { describe, expect, it } from "vitest";
import { limitPriceInput } from "@/lib/validation/input-limits";

describe("saisie du prix d'un service", () => {
  it("garde le séparateur décimal d'un prix existant", () => {
    expect(limitPriceInput("150.5")).toBe("150,5");
  });

  it("limite à deux décimales", () => {
    expect(limitPriceInput("150,555")).toBe("150,55");
    expect(limitPriceInput("150")).toBe("150");
  });
});
