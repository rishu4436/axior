/** Evaluate immediately before a wallet prompt and again before submitting its result. */
export function assertSigningContext(session: {
  mode: "demo" | "live";
  current: boolean;
  connectedWallet?: string;
  preparedWallet: string;
  expiresAt?: number;
}, now = Date.now()) {
  if (session.mode !== "live") throw new Error("Signing is disabled in Demo.");
  if (!session.current || !session.connectedWallet || session.connectedWallet !== session.preparedWallet) {
    throw new Error("The wallet or order changed. Prepare again before signing.");
  }
  if (!session.expiresAt || !Number.isFinite(session.expiresAt) || session.expiresAt <= now) {
    throw new Error("This request expired. Prepare again before signing.");
  }
}
