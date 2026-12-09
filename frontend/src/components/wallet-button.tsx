import { useState } from "react";
import { ExternalLink, LogOut, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useBalance, useConnect, useConnection, useConnectors, useDisconnect } from "wagmi";
import { formatEther } from "viem";
import { ARC, explorerAddress } from "@/config";
import { shortAddress, usdc } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CopyButton } from "@/components/copy-button";
import { Dot } from "@/components/state-badge";
import { Skeleton } from "@/components/ui/misc";

export function WalletButton() {
  const { address, chainId, status } = useConnection();
  const connectors = useConnectors();
  const { mutate: connect, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const [open, setOpen] = useState(false);
  const connected = status === "connected" && Boolean(address);
  const { data: balance, isLoading: balanceLoading } = useBalance({
    address,
    query: { enabled: connected },
  });

  function handleConnect() {
    const injected = connectors.find((connector) => connector.id === "injected" || connector.type === "injected");
    if (!injected) {
      toast.error("No browser wallet detected", {
        description: "Install a wallet to sign for real. The demo still settles through the simulated chain path.",
      });
      return;
    }
    connect({ connector: injected });
  }

  if (!connected) {
    return (
      <Button size="sm" variant="secondary" onClick={handleConnect} disabled={isPending}>
        <Wallet className="size-3.5" aria-hidden />
        {isPending ? "Connecting…" : "Connect wallet"}
      </Button>
    );
  }

  const wrongChain = chainId !== ARC.id;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-[var(--line-strong)] bg-[rgba(8,18,14,0.045)] px-2.5 font-mono text-[11px] text-foreground transition-colors hover:bg-[rgba(8,18,14,0.10)]"
      >
        <Dot tone={wrongChain ? "danger" : "teal"} />
        {shortAddress(address)}
        <span className="hidden text-[var(--muted-2)] sm:inline">·</span>
        <span className="hidden text-[var(--muted-2)] sm:inline">{wrongChain ? "wrong network" : ARC.shortName}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Wallet</DialogTitle>
            <DialogDescription>Transactions are signed with your own key and sent straight to the registry.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Address</span>
                <CopyButton value={address ?? ""} label="Copy address" />
              </div>
              <p className="mt-1 break-all font-mono text-xs text-foreground">{address}</p>
              <a
                href={explorerAddress(address ?? "")}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                View on Arc Explorer
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-[var(--line)] p-3">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Network</span>
                <p className="mt-1 flex items-center gap-1.5 text-xs text-foreground">
                  <Dot tone={wrongChain ? "danger" : "teal"} />
                  {wrongChain ? `Chain ${chainId}` : ARC.name}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--line)] p-3">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Gas balance</span>
                {balanceLoading ? (
                  <Skeleton className="mt-1.5 h-4 w-16" />
                ) : (
                  <p className="mt-1 font-mono text-xs text-foreground">
                    {balance ? usdc(Number(formatEther(balance.value))) : "—"}
                  </p>
                )}
              </div>
            </div>
          </div>
          <div className="mt-5 flex justify-end">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                disconnect();
                setOpen(false);
                toast.success("Wallet disconnected");
              }}
            >
              <LogOut className="size-3.5" aria-hidden />
              Disconnect
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
