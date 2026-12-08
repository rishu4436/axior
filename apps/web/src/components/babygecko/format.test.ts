import { describe, expect, it } from "vitest";
import { priceParts } from "./format";

describe("subscript-zero price notation", () => {
  it("writes tiny prices as $0.0ₙ digits", () => {
    expect(priceParts(0.00000193).plain).toBe("$0.0₅193");
    expect(priceParts(0.00000195749).plain).toBe("$0.0₅1957");
    expect(priceParts(0.0000000123).plain).toBe("$0.0₇123");
  });
  it("keeps normal prices as before", () => {
    expect(priceParts(60.01).plain).toBe("$60.01");
    expect(priceParts(132.9).plain).toBe("$132.9");
    expect(priceParts(0.5).plain).toBe("$0.5");
  });
});
