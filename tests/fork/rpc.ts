/** Minimal fork RPC helpers for Playwright (no workspace-package imports, which need JSON import attributes). */
export async function rpc<T>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result as T;
}
export async function assertLocalSurfnet(url: string) {
  const h = new URL(url).hostname;
  if (h !== "127.0.0.1" && h !== "localhost") throw new Error("fork tests require a loopback Surfpool");
  await rpc(url, "surfnet_getSurfnetInfo");
}
export const fundLamports = async (url: string, a: string, l: number) => { await assertLocalSurfnet(url); return rpc(url, "surfnet_setAccount", [a, { lamports: l }]); };
export const fundToken = async (url: string, owner: string, mint: string, amount: number, program: string) => { await assertLocalSurfnet(url); return rpc(url, "surfnet_setTokenAccount", [owner, mint, { amount, state: "initialized" }, program]); };
export async function confirmed(url: string, sig: string) {
  for (let i = 0; i < 60; i++) {
    const r = await rpc<{ value: ({ confirmationStatus: string; err: unknown } | null)[] }>(url, "getSignatureStatuses", [[sig], { searchTransactionHistory: true }]);
    if (r.value[0]?.confirmationStatus === "confirmed" || r.value[0]?.confirmationStatus === "finalized") return r.value[0];
    await new Promise((x) => setTimeout(x, 500));
  }
  return null;
}
export const getTx = (url: string, sig: string) => rpc<{ slot: number; meta: { err: unknown; fee: number; computeUnitsConsumed?: number } } | null>(url, "getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
