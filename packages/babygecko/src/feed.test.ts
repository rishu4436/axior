import { describe, expect, it } from "vitest";
import { planFeed, pushRecent } from "./feed";
import { resolveIntent } from "./intent";
import { validateAction } from "./actions";

const ST = new Set(["usdc", "usdt"]);
describe("personal feed (§8)", () => {
  it("orders holdings, then watchlist, then recent research; dedupes; skips stablecoins; caps", () => {
    const p = planFeed({ holdings: ["usdc", "sol", "bonk"], watchlist: ["sol", "jup", "nvdax"], recent: ["wif", "jup", "pyth"], stableIds: ST, max: 5 });
    expect(p.targets).toEqual([{ assetId: "sol", reason: "holding" }, { assetId: "bonk", reason: "holding" }, { assetId: "jup", reason: "watchlist" }, { assetId: "nvdax", reason: "watchlist" }, { assetId: "wif", reason: "recent" }]);
    expect(p.omitted).toBe(1);
    expect(p.stablesOnly).toBe(false);
  });
  it("stablecoin-only holder with nothing else: no speculative suggestions", () => {
    const p = planFeed({ holdings: ["usdc", "usdt"], watchlist: [], recent: [], stableIds: ST });
    expect(p.targets).toEqual([]);
    expect(p.stablesOnly).toBe(true);
    expect(p.heldStables).toEqual(["usdc", "usdt"]);
  });
  it("recent list is most-recent-first and capped", () => {
    expect(pushRecent(["a", "b", "c"], "b", 3)).toEqual(["b", "a", "c"]);
    expect(pushRecent(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
  it("feed phrases resolve to PERSONAL_FEED, not a single-asset news summary", () => {
    for (const t of ["my feed", "show my news feed", "news for my holdings", "my watchlist news"]) expect(resolveIntent(t).intents.map((i) => i.kind)).toEqual(["PERSONAL_FEED"]);
    expect(resolveIntent("show recent news").intents.map((i) => i.kind)).not.toContain("PERSONAL_FEED");
  });
  it("feed preference actions are validated", () => {
    expect(validateAction({ type: "MUTE_FEED_SOURCE", publisher: "CoinDesk", on: true, contextVersion: 1 }, { version: 1 }).ok).toBe(true);
    expect(validateAction({ type: "MUTE_FEED_SOURCE", publisher: "", on: true, contextVersion: 1 }, { version: 1 }).ok).toBe(false);
    expect(validateAction({ type: "CLEAR_FEED_HISTORY", contextVersion: 1 }, { version: 1 }).ok).toBe(true);
  });
});
