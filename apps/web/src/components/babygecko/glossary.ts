/** Internally reviewed definitions for the "Did you know?" bubble. Educational, not market claims. */
export const BG_GLOSSARY: { term: string; text: string }[] = [
  { term: "slippage", text: "Slippage tolerance is the worst price you accept for a swap; if the market moves past it before confirmation, the swap fails instead of filling worse." },
  { term: "price-impact", text: "Price impact is how much your own order moves a pool's price. It grows with order size relative to pool liquidity." },
  { term: "funding", text: "Perpetual funding is a periodic payment between longs and shorts that keeps the perp price near spot. Venues settle it on different intervals." },
  { term: "token-2022", text: "Token-2022 is Solana's newer token program. Extensions like transfer hooks or permanent delegates can change what a token's issuer is able to do." },
  { term: "minimum-received", text: "Minimum received is the floor a swap must deliver after slippage. AXIOR reconciles it against the actual amount after settlement." },
  { term: "xstocks", text: "xStocks are tokenized equities. They trade on-chain 24/7 while the underlying US market has fixed hours, so prices can drift while it is closed." },
];
