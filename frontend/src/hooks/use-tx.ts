import { useCallback, useState } from "react";
import type { Hex } from "viem";

export type TxStage = "idle" | "pending" | "success" | "error";

export interface TxState {
  stage: TxStage;
  title?: string;
  description?: string;
  hash?: Hex;
  simulated?: boolean;
  error?: string;
}

export function useTxFlow() {
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const run = useCallback(
    async (options: {
      title: string;
      description?: string;
      execute: () => Promise<{ hash: Hex; simulated: boolean }>;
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
        });
        return result;
      } catch (error) {
        setState({
          stage: "error",
          title: options.title,
          description: options.description,
          error: (error as Error).message,
        });
        return null;
      }
    },
    [],
  );

  const reset = useCallback(() => setState({ stage: "idle" }), []);

  return { tx: state, run, reset, setState };
}
