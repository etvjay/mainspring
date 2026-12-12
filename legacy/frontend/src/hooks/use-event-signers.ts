import { useQuery } from "@tanstack/react-query";
import type { Hex } from "viem";
import { publicClient } from "@/lib/chain/registry";

/**
 * Who signed each receipt's transaction. Receipts come from the protocol
 * indexer, so the sender is read back from Arc rather than trusted.
 */
export function useEventSigners(hashes: (string | undefined)[]) {
  const unique = [...new Set(hashes.filter((hash): hash is string => Boolean(hash)))].slice(0, 40);
  return useQuery({
    queryKey: ["event-signers", unique],
    queryFn: async () => {
      const entries = await Promise.all(
        unique.map(async (hash) => {
          try {
            const transaction = await publicClient.getTransaction({ hash: hash as Hex });
            return [hash, transaction.from] as const;
          } catch {
            return [hash, null] as const;
          }
        }),
      );
      return Object.fromEntries(entries) as Record<string, Hex | null>;
    },
    enabled: unique.length > 0,
    staleTime: Infinity,
  });
}
