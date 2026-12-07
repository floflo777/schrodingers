"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WalletProvider } from "@/lib/wallet";
import { PhraseProvider } from "@/core/runtime";

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: true, refetchIntervalInBackground: false } },
  }));
  return (
    <QueryClientProvider client={client}>
      <WalletProvider><PhraseProvider>{children}</PhraseProvider></WalletProvider>
    </QueryClientProvider>
  );
}
