import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  CircleAlert,
  Eye,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { formatEther, formatGwei } from "viem";
import { useBalance, useBlockNumber, useConnection, useGasPrice } from "wagmi";
import { ARC, EIP712_DOMAIN, REGISTRY_ADDRESS, explorerAddress, registryConfigured } from "@/config";
import { arcPublicClient } from "@/lib/chain/arc";
import { switchToArc } from "@/lib/chain/wallet";
import { REGISTRY_ABI } from "@/lib/chain/registry";
import { useRegistryMeta } from "@/hooks/use-onchain";
import { ATTESTATION_TYPEHASH } from "@mainspring/shared";
import { useEventFeed } from "@/hooks/use-api";
import { useNow } from "@/hooks/use-countdown";
import { shortAddress, usdc } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StreamStatusChip } from "@/components/event-feed";
import { CopyButton } from "@/components/copy-button";
import { Dot } from "@/components/state-badge";
import { WalletButton } from "@/components/wallet-button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/misc";
import { ErrorState } from "@/components/states";

const WRITE_FUNCTIONS = ["registerAgreement", "openStage", "submitEvidence", "attest", "withdraw"];
const VIEW_FUNCTIONS = ["agreements", "stages", "pendingWithdrawals", "nextSequence"];

export default function ChainStateRoute() {
  const now = useNow(5000);
  const { address, chainId, status } = useConnection();
  const block = useBlockNumber({ watch: true });
  const gas = useGasPrice();
  const balance = useBalance({ address, query: { enabled: Boolean(address) } });
  const feed = useEventFeed();
  const meta = useRegistryMeta();
  const typehashOk = meta.data
    ? meta.data.attestationTypehash.toLowerCase() === ATTESTATION_TYPEHASH.toLowerCase()
    : undefined;

  const health = useQuery({
    queryKey: ["rpc-health"],
    queryFn: async () => {
      const started = performance.now();
      const [chain, latest, price] = await Promise.all([
        arcPublicClient.getChainId(),
        arcPublicClient.getBlockNumber(),
        arcPublicClient.getGasPrice(),
      ]);
      return { chain, latest, price, latency: Math.round(performance.now() - started) };
    },
    refetchInterval: 12_000,
    retry: 1,
  });

  const wrongChain = status === "connected" && chainId !== ARC.id;
  const chainMatches = health.data?.chain === ARC.id;

  return (
    <>
      <PageHeader
        eyebrow="Protocol"
        title="Chain state"
        description="What this console reads live from Arc, what it signs with your wallet, and the one contract surface it is allowed to touch."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void health.refetch()}
            disabled={health.isFetching}
          >
            {health.isFetching ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <RefreshCw className="size-3.5" aria-hidden />}
            Refresh reads
          </Button>
        }
      />

      <div className="mb-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { name: "Agreement", detail: "Parties, value and state, owned by the registry." },
          { name: "Stage", detail: "The unit of work and release: locked → open → submitted → paid." },
          { name: "Evidence commitment", detail: "keccak over the ciphertext manifest, recorded on Arc." },
          { name: "Attestation", detail: "EIP-712 verdict by the enumerated verifier." },
          { name: "Receipt", detail: "Event id + tx hash; writeback is idempotent on both." },
        ].map((primitive) => (
          <div key={primitive.name} className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
            <p className="text-[11px] font-medium text-foreground">{primitive.name}</p>
            <p className="mt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">{primitive.detail}</p>
          </div>
        ))}
      </div>

      <Card className="mb-4">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2">
            <Eye className="size-3.5 text-muted-foreground" aria-hidden />
            What is public on Arc
          </CardTitle>
          <p className="max-w-3xl text-[11px] leading-relaxed text-muted-foreground">
            Arc is a public EVM chain. Everything the registry writes is readable by anyone with a block
            explorer — Mainspring keeps evidence private by sealing it, not by hiding the transaction.
          </p>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div>
            <Badge variant="gold">Public — anyone with a block explorer</Badge>
            <ul className="mt-2 space-y-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
              {[
                "Payer, payee, verifier and registry addresses, plus every sender and recipient on a USDC transfer.",
                "Per-stage amounts and the escrow total, in USDC.",
                "The policy hash and policy version each agreement settled under.",
                "The evidence commitment — keccak256(manifest) — recorded per stage.",
                "The action sequence (open, submit, attest, withdraw) and the order it ran in.",
                "Timing: agreement end, evidence expiry, submitted-at, and every block timestamp.",
                "Every transaction hash and event log.",
              ].map((item) => (
                <li key={item} className="flex gap-1.5">
                  <span className="mt-[5px] size-1 shrink-0 rounded-full bg-[var(--gold)]" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <Badge variant="violet">Private — only a party the policy authorizes</Badge>
            <ul className="mt-2 space-y-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
              {[
                "The manifest contents. Evidence is sealed with Seal and stored on Walrus as ciphertext, and only a party the policy authorizes can decrypt it.",
                "Anything that never reached the chain: draft prose, party names, and the sealed files themselves.",
              ].map((item) => (
                <li key={item} className="flex gap-1.5">
                  <span className="mt-[5px] size-1 shrink-0 rounded-full bg-[var(--violet)]" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="text-[10px] leading-relaxed text-[var(--muted-2)] sm:col-span-2">
            A commitment proves the evidence existed without publishing it. That is the entire privacy claim —
            the chain itself hides nothing.
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Server className="size-3.5 text-muted-foreground" aria-hidden />
                RPC health
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">Direct JSON-RPC reads, no indexer in between.</p>
            </div>
            {health.isError ? (
              <Badge variant="danger">unreachable</Badge>
            ) : health.isLoading ? (
              <Badge variant="muted">checking</Badge>
            ) : (
              <Badge variant={chainMatches ? "teal" : "danger"}>
                <Dot tone={chainMatches ? "teal" : "danger"} pulse />
                {chainMatches ? "matching chain" : "chain mismatch"}
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            {health.isError ? (
              <ErrorState
                title="Arc RPC did not answer"
                message={(health.error as Error)?.message}
                onRetry={() => void health.refetch()}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Block</p>
                  {health.isLoading ? <Skeleton className="mt-2 h-6 w-20" /> : <p className="num mt-1.5 text-[18px] text-foreground">{Number(health.data?.latest ?? block.data ?? 0).toLocaleString("en-US")}</p>}
                  <p className="mt-1 text-[10px] text-[var(--muted-2)]">live, polled every 12s</p>
                </div>
                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Gas price</p>
                  {health.isLoading ? <Skeleton className="mt-2 h-6 w-16" /> : <p className="num mt-1.5 text-[18px] text-foreground">{health.data ? formatGwei(health.data.price).slice(0, 6) : gas.data ? formatGwei(gas.data).slice(0, 6) : "—"}<span className="ml-1 text-[10px] text-[var(--muted-2)]">gwei</span></p>}
                  <p className="mt-1 text-[10px] text-[var(--muted-2)]">floor {ARC.minBaseFeeGwei} gwei</p>
                </div>
                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Round trip</p>
                  {health.isLoading ? <Skeleton className="mt-2 h-6 w-14" /> : <p className="num mt-1.5 text-[18px] text-foreground">{health.data?.latency ?? "—"}<span className="ml-1 text-[10px] text-[var(--muted-2)]">ms</span></p>}
                  <p className="mt-1 text-[10px] text-[var(--muted-2)]">three batched reads</p>
                </div>
                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Chain id</p>
                  {health.isLoading ? <Skeleton className="mt-2 h-6 w-20" /> : <p className="num mt-1.5 text-[18px] text-foreground">{health.data?.chain ?? "—"}</p>}
                  <p className="mt-1 text-[10px] text-[var(--muted-2)]">expected {ARC.id}</p>
                </div>
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] pt-3">
              <p className="font-mono text-[10.5px] text-[var(--muted-2)]">{ARC.rpcUrl}</p>
              <a href={ARC.explorerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground hover:text-foreground">
                Arc Explorer
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Wallet className="size-3.5 text-muted-foreground" aria-hidden />
              Wallet
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {status !== "connected" || !address ? (
              <>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  No wallet connected. Chain reads still work; signing falls back to a simulated attestation.
                </p>
                <WalletButton />
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-muted-foreground">Address</span>
                  <span className="flex items-center gap-1 font-mono text-[11px] text-foreground">
                    {shortAddress(address, 6)}
                    <CopyButton value={address} label="Copy address" />
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-muted-foreground">Network</span>
                  <span className="flex items-center gap-1.5 text-[11px] text-foreground">
                    <Dot tone={wrongChain ? "danger" : "teal"} />
                    {wrongChain ? `chain ${chainId}` : ARC.name}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-muted-foreground">USDC balance</span>
                  <span className="num text-[11px] text-foreground">
                    {balance.isLoading ? "…" : balance.data ? usdc(Number(formatEther(balance.data.value))) : "—"}
                  </span>
                </div>
                {wrongChain ? (
                  <Button
                    size="sm"
                    className="w-full"
                    onClick={async () => {
                      const result = await switchToArc();
                      if (result === "rejected") return;
                    }}
                  >
                    Switch to Arc {ARC.id}
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" className="w-full" asChild>
                    <a href={explorerAddress(address)} target="_blank" rel="noreferrer">
                      View on explorer
                      <ExternalLink className="size-3" aria-hidden />
                    </a>
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Link2 className="size-3.5 text-muted-foreground" aria-hidden />
                Registry contract
              </CardTitle>
              <p className="mt-0.5 text-[11px] text-muted-foreground">ReactiveEventRegistry · one address per deployment.</p>
            </div>
            <Badge variant={registryConfigured ? "teal" : "gold"}>
              {registryConfigured ? "live testnet" : "not configured"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Address</p>
              {registryConfigured ? (
                <div className="mt-1 flex items-center gap-1">
                  <span className="break-all font-mono text-[11px] text-foreground">{REGISTRY_ADDRESS}</span>
                  <CopyButton value={REGISTRY_ADDRESS} label="Copy registry address" />
                </div>
              ) : (
                <div className="mt-1 flex items-start gap-2">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[#7a5008]" aria-hidden />
                  <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                    Set <span className="font-mono text-foreground">VITE_ARC_REGISTRY_ADDRESS</span> to point at the deployed
                    registry. Until then writes are simulated and labelled as such.
                  </p>
                </div>
              )}
              {meta.data ? (
                <div className="mt-2 space-y-1 border-t border-[var(--line)] pt-2 font-mono text-[10px] text-[var(--muted-2)]">
                  <p className="truncate">domainSeparator {meta.data.domainSeparator}</p>
                  <p className="truncate">usdc {meta.data.usdc}</p>
                  <p>
                    max {meta.data.maxStages} stages · {meta.data.maxTermEpochs} epochs · dispute tail {meta.data.disputeTail}s
                  </p>
                </div>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">Attestation typehash</span>
              {typehashOk === undefined ? (
                <span className="text-[10px] text-[var(--muted-2)]">reading…</span>
              ) : (
                <Badge variant={typehashOk ? "teal" : "danger"}>{typehashOk ? "matches build" : "mismatch"}</Badge>
              )}
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Write surface</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {WRITE_FUNCTIONS.map((fn) => (
                  <span key={fn} className="rounded border border-[var(--line)] bg-[rgba(8,18,14,0.04)] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {fn}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Read surface</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {VIEW_FUNCTIONS.map((fn) => (
                  <span key={fn} className="rounded border border-[var(--line)] bg-[rgba(8,18,14,0.04)] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {fn}
                  </span>
                ))}
                <span className="rounded border border-[var(--line)] bg-[rgba(8,18,14,0.04)] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {REGISTRY_ABI.filter((item) => item.type === "event").length} events
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden />
              EIP-712 domain
            </CardTitle>
            <p className="text-[11px] text-muted-foreground">The exact domain the verifier signs under.</p>
          </CardHeader>
          <CardContent>
            <pre className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
{`{
  "name": "${EIP712_DOMAIN.name}",
  "version": "${EIP712_DOMAIN.version}",
  "chainId": ${EIP712_DOMAIN.chainId},
  "verifyingContract": "${EIP712_DOMAIN.verifyingContract}"
}`}
            </pre>
            <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Stage states: LOCKED → OPEN → SUBMITTED → PAID, with SUBMITTED → OPEN on rejection. Agreement states:
              DRAFT → ACTIVE → COMPLETED.
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <Activity className="size-3.5 text-muted-foreground" aria-hidden />
              Event indexer
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Stream</span>
              <StreamStatusChip status={feed.status} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Events indexed</span>
              <span className="num text-foreground">{feed.events.length}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Newest event</span>
              <span className="text-foreground">{feed.events[0] ? new Date(feed.events[0].timestamp).toLocaleTimeString("en-GB") : "—"}</span>
            </div>
            <p className="pt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Delivery is idempotent on <span className="font-mono">(chainId, txHash, logIndex)</span>.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Retention economics</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-[11px]">
            <div className="flex justify-between"><span className="text-muted-foreground">Epoch</span><span className="text-foreground">{ARC.name.includes("Testnet") ? "1 day (testnet)" : "14 days"}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Max purchase</span><span className="num text-foreground">53 epochs</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">On mainnet</span><span className="num text-foreground">742 days</span></div>
            <p className="pt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Terms are capped so a receipt cannot outlive its evidence. Renewal is a documented extension, not a cron.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Real vs simulated</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-[10.5px]">
            {[
              ["Live", "chain id, block height, gas price, balances"],
              ["Live", "EIP-712 digest and wallet signature"],
              ["Live", "registry writes, attestations, withdrawals"],
              ["Stubbed", "agreement index + evidence manifests (mock API)"],
            ].map(([kind, what]) => (
              <div key={what} className="flex items-start gap-2">
                <Badge variant={kind === "Live" ? "teal" : "gold"} className="mt-0.5 shrink-0">{kind}</Badge>
                <span className="leading-relaxed text-muted-foreground">{what}</span>
              </div>
            ))}
            <p className="pt-1 text-[10px] text-[var(--muted-2)]">Last read {new Date(now).toLocaleTimeString("en-GB")}.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
