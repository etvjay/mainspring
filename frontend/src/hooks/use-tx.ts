import { useCallback, useState } from "react";
import type { Hex } from "viem";
import type { TxSigner } from "@/lib/chain/registry";

export type TxStage = "idle" | "pending" | "success" | "error";

export interface TxState {
  stage: TxStage;
  title?: string;
  description?: string;
  hash?: Hex;
  simulated?: boolean;
  signer?: TxSigner;
  error?: string;
}

export function useTxFlow() {
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const run = useCallback(
    async (options: {
      title: string;
      description?: string;
      signer?: TxSigner;
      execute: () => Promise<{ hash: Hex; simulated: boolean; signer?: TxSigner }>;
    }) => {
      setState({ stage: "pending", title: options.title, description: options.description });
      try {
        const result = await options.execute();
        setState({
          stage: "success",
          title: options.title,
          description: options.description,
          hash: result.hash,
          simulated: result.simulated,
          signer: result.signer ?? options.signer,
        });
        return result;
      } catch (error) {
        setState({
          stage: "error",
          title: options.title,
          description: options.description,
          error: (error as Error).message,
          signer: options.signer,
        });
        return null;
      }
    },
    [],
  );

  const reset = useCallback(() => setState({ stage: "idle" }), []);

  return { tx: state, run, reset, setState };
}
