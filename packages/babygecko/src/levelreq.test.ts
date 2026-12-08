import { describe, expect, it } from "vitest";
import { levelRequests } from "./levelreq";

describe("levelRequests (§5.2 per-timeframe sides)", () => {
  it("draw 2 hour support, 3 hour resistance", () => expect(levelRequests("draw 2 hour support, 3 hour resistance")).toEqual([{ timeframe: "2h", sides: ["support"] }, { timeframe: "3h", sides: ["resistance"] }]));
  it("Draw resistance on one hour chart", () => expect(levelRequests("Draw resistance on one hour chart")).toEqual([{ timeframe: "1h", sides: ["resistance"] }]));
  it("support and resistance on 4h", () => expect(levelRequests("draw support and resistance on 4h for SOL")).toEqual([{ timeframe: "4h", sides: ["support", "resistance"] }]));
  it("support on 2h and resistance on 3h", () => expect(levelRequests("support on 2h and resistance on 3h")).toEqual([{ timeframe: "2h", sides: ["support"] }, { timeframe: "3h", sides: ["resistance"] }]));
  it("no timeframe → one request, caller default", () => expect(levelRequests("support")).toEqual([{ timeframe: null, sides: ["support"] }]));
  it("generic levels → both sides", () => expect(levelRequests("levels on 4h")).toEqual([{ timeframe: "4h", sides: ["support", "resistance"] }]));
  it("a timeframe with no own side inherits the clause's sides", () => expect(levelRequests("support on 1h and 4h")).toEqual([{ timeframe: "1h", sides: ["support"] }, { timeframe: "4h", sides: ["support"] }]));
  it("'unsupported' is not support", () => expect(levelRequests("unsupported 4h")).toEqual([{ timeframe: "4h", sides: ["support", "resistance"] }]));
});
