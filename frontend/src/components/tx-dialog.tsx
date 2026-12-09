import { Check, ExternalLink, Loader2, TriangleAlert } from "lucide-react";
import { explorerAddress, explorerTx } from "@/config";
import type { TxState } from "@/hooks/use-tx";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function TxDialog({
  tx,
  onClose,
  onRetry,
}: {
  tx: TxState;
  onClose: () => void;
  onRetry?: () => void;
}) {
  const open = tx.stage !== "idle";
  return (
    <Dialog open={open} onOpenChange={(value) => (!value ? onClose() : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{tx.stage === "error" ? "Transaction failed" : tx.title ?? "Transaction"}</DialogTitle>
          <DialogDescription>{tx.description ?? "Signed with your wallet and sent to the Arc registry."}</DialogDescription>
        </DialogHeader>

        {tx.stage === "pending" ? (
          <div className="flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3.5">
            <Loader2 className="size-4 animate-spin text-[var(--gold)]" aria-hidden />
            <div>
              <p className="text-[12.5px] text-foreground">Waiting for confirmation</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Approve in your wallet, then Arc settles in under a second.
              </p>
            </div>
          </div>
        ) : null}

        {tx.stage === "success" ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-lg border border-[rgba(69,214,160,0.25)] bg-[rgba(69,214,160,0.07)] p-3.5">
              <span className="flex size-6 items-center justify-center rounded-full bg-[rgba(69,214,160,0.16)]">
                <Check className="size-3.5 text-[var(--teal)]" aria-hidden />
              </span>
              <p className="text-[12.5px] text-foreground">Settled and indexed</p>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
              <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Signed by</span>
              {tx.signer ? (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-foreground">
                  <a
                    href={explorerAddress(tx.signer.address)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono hover:text-[var(--gold)]"
                  >
                    {tx.signer.address}
                  </a>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] ${
                      tx.signer.source === "service"
                        ? "border-[rgba(224,169,74,0.35)] text-[#7a5008]"
                        : "border-[rgba(69,214,160,0.3)] text-[var(--teal)]"
                    }`}
                  >
                    {tx.signer.source === "wallet"
                      ? "your wallet"
                      : tx.signer.source === "local"
                        ? "local demo key"
                        : "protocol service"}
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-[11.5px] text-muted-foreground">Unknown signer</p>
              )}
              {tx.signer?.source === "service" ? (
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#7a5008]">
                  This step is relayed by the protocol service, which holds the verifier key. No party wallet signs it.
                </p>
              ) : null}
              <span className="mt-3 block text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Transaction</span>
              <p className="mt-1 break-all font-mono text-[11px] text-foreground">{tx.hash}</p>
              {tx.simulated ? (
                <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#7a5008]">
                  Simulated: no registry address is configured in this build, so the UI followed the same state machine
                  with a locally generated hash.
                </p>
              ) : (
                <a
                  href={explorerTx(tx.hash!)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Open in Arc Explorer
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              )}
            </div>
          </div>
        ) : null}

        {tx.stage === "error" ? (
          <div className="flex items-start gap-3 rounded-lg border border-[rgba(255,112,112,0.25)] bg-[rgba(255,112,112,0.06)] p-3.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[#a02a22]" aria-hidden />
            <p className="text-[12px] leading-relaxed text-muted-foreground">{tx.error}</p>
          </div>
        ) : null}

        <DialogFooter>
          {tx.stage === "error" && onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
          <Button size="sm" variant={tx.stage === "success" ? "default" : "secondary"} onClick={onClose}>
            {tx.stage === "success" ? "Done" : "Close"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
