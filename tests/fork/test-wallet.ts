/**
 * Headless Wallet Standard test wallet for Playwright (fork tests only).
 *
 * Implements the Wallet Standard registration protocol (wallet-standard:register-wallet /
 * wallet-standard:app-ready) with standard:connect, standard:disconnect, standard:events
 * and solana:signTransaction. The secret key NEVER enters the page: the page asks the
 * Playwright (Node) side to sign through an exposed function, which signs with a LOCAL TEST
 * keypair from .fork/ (gitignored). The Node signer refuses anything other than a
 * VersionedTransaction whose fee payer is the test wallet.
 */
import type { Page } from "@playwright/test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";

export const TEST_WALLET_NAME = "AXIOR Fork Test Wallet";

export async function installTestWallet(page: Page, kp: Keypair, log: { signed: number; requests: string[] } = { signed: 0, requests: [] }) {
  const pub = kp.publicKey.toBase58();
  await page.exposeFunction("__axiorTestWalletSign", async (b64: string) => {
    const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
    const payer = tx.message.staticAccountKeys[0]?.toBase58();
    if (payer !== pub) throw new Error("Test wallet refuses: fee payer is not the test wallet");
    log.requests.push(b64);
    tx.sign([kp]);
    log.signed++;
    return Buffer.from(tx.serialize()).toString("base64");
  });
  await page.addInitScript(({ name, address, pk }) => {
    const icon = "data:image/svg+xml;base64," + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#14D4A4"/></svg>');
    const b64ToBytes = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const bytesToB64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
    const chains = ["solana:mainnet", "solana:localnet"] as const;
    const account = { address, publicKey: new Uint8Array(pk), chains, features: ["solana:signTransaction"], label: name, icon };
    let connected = false;
    const listeners: Record<string, ((p: unknown) => void)[]> = {};
    const emit = (ev: string, p: unknown) => (listeners[ev] ?? []).forEach((l) => l(p));
    const wallet = {
      version: "1.0.0",
      name,
      icon,
      chains,
      get accounts() { return connected ? [account] : []; },
      features: {
        "standard:connect": { version: "1.0.0", connect: async () => { connected = true; emit("change", { accounts: [account] }); return { accounts: [account] }; } },
        "standard:disconnect": { version: "1.0.0", disconnect: async () => { connected = false; emit("change", { accounts: [] }); } },
        "standard:events": { version: "1.0.0", on: (ev: string, l: (p: unknown) => void) => { (listeners[ev] ??= []).push(l); return () => { listeners[ev] = (listeners[ev] ?? []).filter((x) => x !== l); }; } },
        "solana:signTransaction": {
          version: "1.0.0",
          supportedTransactionVersions: ["legacy", 0],
          signTransaction: async (...inputs: { transaction: Uint8Array }[]) =>
            Promise.all(inputs.map(async ({ transaction }) => ({ signedTransaction: b64ToBytes(await (window as any).__axiorTestWalletSign(bytesToB64(transaction))) }))),
        },
      },
    };
    const callback = ({ register }: { register: (w: unknown) => void }) => register(wallet);
    try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback })); } catch {}
    try { window.addEventListener("wallet-standard:app-ready", (e: any) => callback(e.detail)); } catch {}
  }, { name: TEST_WALLET_NAME, address: pub, pk: Array.from(kp.publicKey.toBytes()) });
  return log;
}
