import { describe, expect, it } from "vitest";

import { chartIntervalFor as cif, CHART_INTERVALS as CI } from "./timeframe";
describe("1h chart interval", () => {
  it("is an hourly view, never confused with auto-granularity", () => {
    expect(cif(7, true)).toBe("1h");
    expect(cif(7)).toBe("4h");
    expect(CI["1h"]?.hourly).toBe(true);
    expect(CI["2h"]).toBeUndefined();
  });
});
