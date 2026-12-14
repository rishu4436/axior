import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let saved: string | null;
beforeEach(() => {
  vi.resetModules();
  saved = null;
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem: (_key: string, value: string) => { saved = value; },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("execution after reload", () => {
  it.each([["demo", "live"], ["live", "demo"]] as const)("honors the %s deployment default over a legacy saved %s selection", async (configured, previous) => {
    vi.stubEnv("NEXT_PUBLIC_DEFAULT_TRADING_MODE", configured);
    saved = JSON.stringify({ state: { mode: previous, theme: "light" }, version: 0 });
    const { useApp } = await import("./app");
    expect(useApp.getState()).toMatchObject({ mode: configured, theme: "light" });
    useApp.getState().setMode(previous);
    expect(JSON.parse(saved!).state).not.toHaveProperty("mode");
  });

  it("recovers an unfinished request in Demo without restoring wallet approval", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEFAULT_TRADING_MODE", undefined);
    const { useApp } = await import("./app");
    const request = { wallet: "owner", txid: "id", action: "increase-position" as const, positionPubkey: "position", submittedAt: 123 };
    useApp.getState().setMode("live");
    useApp.getState().rememberPerp(request);
    useApp.getState().rememberPerp(request);
    vi.resetModules();
    const { useApp: reloaded } = await import("./app");
    expect(reloaded.getState()).toMatchObject({ mode: "demo", perpRequests: [request] });
    reloaded.getState().dismissPerp(request.txid);
    expect(JSON.parse(saved!).state.perpRequests).toEqual([]);
  });
});
