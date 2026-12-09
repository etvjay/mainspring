import { useState } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useConnection } from "wagmi";
import { ARC } from "@/config";
import { switchToArc } from "@/lib/chain/wallet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ChainBanner() {
  const { chainId, status } = useConnection();
  const [pending, setPending] = useState(false);
  const [showParams, setShowParams] = useState(false);
  const [done, setDone] = useState(false);
  const wrong = status === "connected" && chainId !== ARC.id;

  if (!wrong || done) return null;

  return (
    <div className="border-b border-[rgba(240,180,76,0.25)] bg-[rgba(240,180,76,0.07)]">
      <div className="mx-auto w-full max-w-[1440px] px-5 py-3 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--gold)]" aria-hidden />
            <div>
              <p className="text-[13px] font-medium text-foreground">
                Your wallet is on chain {chainId}. The registry only settles on Arc Testnet.
              </p>
              <button
                type="button"
                onClick={() => setShowParams((value) => !value)}
                className="mt-0.5 inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                Network parameters
                <ChevronDown className={cn("size-3 transition-transform", showParams && "rotate-180")} aria-hidden />
              </button>
              {showParams ? (
                <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-[10.5px] text-muted-foreground sm:grid-cols-2">
                  <div className="flex gap-2"><dt>chainId</dt><dd className="text-foreground">{ARC.id} ({ARC.idHex})</dd></div>
                  <div className="flex gap-2"><dt>name</dt><dd className="text-foreground">{ARC.name}</dd></div>
                  <div className="flex gap-2"><dt>rpc</dt><dd className="truncate text-foreground">{ARC.rpcUrl}</dd></div>
                  <div className="flex gap-2"><dt>currency</dt><dd className="text-foreground">USDC (18 dec native)</dd></div>
                  <div className="flex gap-2"><dt>explorer</dt><dd className="truncate text-foreground">{ARC.explorerUrl}</dd></div>
                </dl>
              ) : null}
            </div>
          </div>
          <Button
            size="sm"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                const result = await switchToArc();
                if (result === "rejected") {
                  toast.error("The wallet declined the network switch");
                } else {
                  toast.success(result === "added" ? "Arc Testnet added and selected" : "Switched to Arc Testnet");
                  setDone(true);
                }
              } catch (error) {
                toast.error("Could not switch network", { description: (error as Error).message });
              } finally {
                setPending(false);
              }
            }}
          >
            {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ArrowRight className="size-3.5" aria-hidden />}
            {pending ? "Switching…" : "Switch to Arc"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function ChainOkHint() {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
      <Check className="size-3 text-[var(--teal)]" aria-hidden />
      Arc Testnet · {ARC.id}
    </span>
  );
}
