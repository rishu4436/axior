"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "@/store/app";

/**
 * Wallet Standard wallets (Phantom, Solflare, Backpack, …) are auto-detected by
 * the adapter when `wallets` is empty. The Connection object is never used for
 * requests from the browser; all RPC calls go through AXIOR's server.
 */
export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 20_000, refetchOnWindowFocus: false, retry: 1 } } }));
  const theme = useApp((s) => s.theme);
  const density = useApp((s) => s.density);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.body.dataset.density = density;
  }, [theme, density]);
  return (
    <QueryClientProvider client={qc}>
      <ConnectionProvider endpoint="https://api.mainnet-beta.solana.com">
        <WalletProvider wallets={[]} autoConnect={false} onError={(e) => console.warn("[wallet]", e.message)}>
          {children}
        </WalletProvider>
      </ConnectionProvider>
    </QueryClientProvider>
  );
}
