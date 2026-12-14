import { expect, it } from "vitest";
import { assertSigningContext } from "./signing-context";

const active = { mode: "live" as const, current: true, connectedWallet: "A", preparedWallet: "A", expiresAt: 1001 };
it("accepts an active live session with a matching wallet and valid deadline", () => {
  expect(() => assertSigningContext(active, 1000)).not.toThrow();
});
it.each([
  { mode: "demo" as const }, { current: false }, { connectedWallet: undefined }, { connectedWallet: "B" },
  { expiresAt: 1000 }, { expiresAt: NaN }, { expiresAt: undefined },
])("rejects a changed context or expired request after wallet approval %o", (change) => {
  expect(() => assertSigningContext({ ...active, ...change }, 1000)).toThrow();
});
