import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CircleDollarSign,
  ExternalLink,
  FileSignature,
  Fingerprint,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { Milestone, Role } from "@/lib/api/types";
import { ARC, EIP712_DOMAIN, REGISTRY_ADDRESS, explorerAddress, explorerTx, registryConfigured } from "@/config";
import { useAgreement, useEventFeed, useWalrusClock } from "@/hooks/use-api";
import { useNow } from "@/hooks/use-countdown";
import { usePersona } from "@/hooks/persona";
import { useTxFlow } from "@/hooks/use-tx";
import { sendRegistryAction } from "@/lib/chain/registry";
import { useConnection } from "wagmi";
import { nextAction, progressOf } from "@/lib/domain";
import { formatDate, relativeTime, shortAddress, usdc } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { AgreementStateBadge, Dot } from "@/components/state-badge";
import { MilestoneTimeline } from "@/components/milestone-timeline";
import { EventFeed } from "@/components/event-feed";
import { EvidenceRow } from "@/components/evidence";
import { RoleChip, Avatar } from "@/components/role-chip";
import { CopyButton } from "@/components/copy-button";
import { TxDialog } from "@/components/tx-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress, Separator } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CardSkeleton, EmptyState, ErrorState, RowSkeleton } from "@/components/states";

const EMPTY_MILESTONES: Milestone[] = [];

function PartyLine({ name, role, address, signedAt }: { name: string; role: Role; address: string; signedAt?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-2">
      <Avatar name={name} role={role} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="truncate text-[12px] font-medium text-foreground">{name}</p>
          <RoleChip role={role} />
        </div>
        <div className="mt-0.5 flex items-center gap-1">
          <a
            href={explorerAddress(address)}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[10px] text-[var(--muted-2)] transition-colors hover:text-foreground"
          >
            {shortAddress(address, 6)}
          </a>
          <CopyButton value={address} label="Copy address" />
        </div>
      </div>
      {signedAt ? (
        <span className="flex shrink-0 items-center gap-1 text-[10px] text-[var(--teal)]">
          <ShieldCheck className="size-3" aria-hidden />
          signed
        </span>
      ) : (
        <span className="shrink-0 text-[10px] text-[var(--muted-2)]">{role === "VERIFIER" ? "attests only" : "unsigned"}</span>
      )}
    </div>
  );
}

export default function AgreementRoute() {
  const { agreementId = "" } = useParams();
  const { role } = usePersona();
  const now = useNow(1000);
  const queryClient = useQueryClient();
  const { address, status } = useConnection();
  const walletAddress = status === "connected" ? address : undefined;
  const detail = useAgreement(agreementId);
  const clock = useWalrusClock();
  const feed = useEventFeed(agreementId);
  const tx = useTxFlow();
  const [fundOpen, setFundOpen] = useState(false);
  const [signOpen, setSignOpen] = useState(false);

  const agreement = detail.data?.agreement;
  const milestones = detail.data?.milestones ?? EMPTY_MILESTONES;
  const currentEpoch = clock.data?.currentEpoch ?? 0;

  const evidence = useMemo(() => milestones.flatMap((milestone) => milestone.evidence.map((item) => ({ milestone, item }))), [milestones]);
  const progress = progressOf(milestones);
  const remaining = agreement ? Number(agreement.fundedUsdc) - Number(agreement.paidUsdc) : 0;
  const action = agreement ? nextAction(agreement, milestones) : null;

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
      queryClient.invalidateQueries({ queryKey: ["agreements"] }),
      queryClient.invalidateQueries({ queryKey: ["events"] }),
    ]);
  }

  function accountFor(roleToUse: Role) {
    if (!agreement) return undefined;
    if (walletAddress) return walletAddress;
    return { CLIENT: agreement.client, CONTRACTOR: agreement.contractor, VERIFIER: agreement.verifier }[roleToUse].address;
  }

  async function sign() {
    if (!agreement) return;
    const result = await tx.run({
      title: "Counter-sign agreement",
      description: `${agreement.code} · ${agreement.title}`,
      execute: async () => {
        const sent = await sendRegistryAction({
          action: "sign",
          agreement,
          account: accountFor(role) ?? agreement.contractor.address,
        });
        await api.signAgreement(agreement.id, sent.simulated ? undefined : sent.hash);
        await refresh();
        return sent;
      },
    });
    if (result) toast.success("Agreement counter-signed");
  }

  async function fund() {
    if (!agreement) return;
    const result = await tx.run({
      title: "Fund escrow",
      description: `${usdc(agreement.totalUsdc)} into ${agreement.code}`,
      execute: async () => {
        const sent = await sendRegistryAction({
          action: "fund",
          agreement,
          amountUsdc: agreement.totalUsdc,
          account: accountFor("CLIENT") ?? agreement.client.address,
        });
        await api.fundAgreement(agreement.id, { txHash: sent.simulated ? undefined : sent.hash });
        await refresh();
        return sent;
      },
    });
    if (result) setFundOpen(false);
  }

  if (detail.isLoading) {
    return (
      <div className="space-y-4">
        <CardSkeleton className="h-24" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card><CardContent className="p-5"><RowSkeleton rows={3} /></CardContent></Card>
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (detail.isError || !agreement) {
    return (
      <ErrorState
        title="Agreement not found"
        message={(detail.error as Error)?.message ?? "The registry index has no record under that id."}
        onRetry={() => void detail.refetch()}
      />
    );
  }

  const canFund = role === "CLIENT" && agreement.state !== "COMPLETED" && Number(agreement.fundedUsdc) === 0;
  const canSign =
    role === "CONTRACTOR" && agreement.state === "DRAFT" && !agreement.contractor.signedAt;
  const unsignedClient = agreement.state === "DRAFT" && !agreement.client.signedAt;

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Agreements", to: "/" }, { label: agreement.code }]}
        title={agreement.title}
        description={agreement.description}
        actions={
          <>
            {canSign ? (
              <Button size="sm" onClick={() => setSignOpen(true)}>
                <FileSignature className="size-3.5" aria-hidden />
                Sign agreement
              </Button>
            ) : null}
            {canFund ? (
              <Button size="sm" onClick={() => setFundOpen(true)}>
                <Wallet className="size-3.5" aria-hidden />
                Fund escrow
              </Button>
            ) : null}
            {action?.milestoneId ? (
              <Button size="sm" variant="secondary" asChild>
                <Link to={`/agreements/${agreement.id}/milestones/${action.milestoneId}`}>
                  {action.label}
                </Link>
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" asChild>
              <Link to="/chain">Chain state</Link>
            </Button>
          </>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-4 hairline">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Agreement</span>
            <AgreementStateBadge state={agreement.state} />
          </div>
          <p className="mt-2 font-mono text-[13px] text-foreground">{agreement.code}</p>
          <p className="mt-1 text-[10.5px] text-[var(--muted-2)]">opened {formatDate(agreement.createdAt)}</p>
        </div>
        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-4 hairline">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Escrow</span>
            <CircleDollarSign className="size-3.5 text-[var(--gold)]" aria-hidden />
          </div>
          <p className="num mt-2 text-[16px] text-foreground">{usdc(remaining)}</p>
          <p className="mt-1 text-[10.5px] text-[var(--muted-2)]">of {usdc(agreement.fundedUsdc)} funded</p>
        </div>
        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-4 hairline">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Delivery</span>
            <Fingerprint className="size-3.5 text-[var(--violet)]" aria-hidden />
          </div>
          <p className="num mt-2 text-[16px] text-foreground">
            {progress.paid}<span className="text-[var(--muted-2)]">/{progress.total}</span>
          </p>
          <p className="mt-1 text-[10.5px] text-[var(--muted-2)]">milestones released</p>
        </div>
        <div className="rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] p-4 hairline">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Waiting on</span>
            {action ? <RoleChip role={action.role} /> : null}
          </div>
          <p className="mt-2 truncate text-[13px] text-foreground">{action?.label ?? "—"}</p>
          <p className="mt-1 truncate text-[10.5px] text-[var(--muted-2)]">{action?.detail ?? "settled"}</p>
        </div>
      </div>

      {unsignedClient || (agreement.state === "DRAFT" && !agreement.contractor.signedAt) ? (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg border border-[rgba(240,180,76,0.22)] bg-[rgba(240,180,76,0.06)] px-4 py-2.5 text-[11.5px] text-muted-foreground">
          <Dot tone="gold" />
          Draft is missing a counter-signature. Escrow cannot be funded until both parties sign.
        </div>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-2">
              <div>
                <CardTitle>Milestones</CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">One release per verified milestone, in order.</p>
              </div>
              <span className="font-mono text-[10px] text-[var(--muted-2)]">{milestones.length} total</span>
            </CardHeader>
            <CardContent>
              {milestones.length ? (
                <MilestoneTimeline agreement={agreement} milestones={milestones} role={role} />
              ) : (
                <EmptyState title="No milestones" description="This agreement has no milestones yet." />
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Sealed evidence</CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Ciphertext on Walrus, gated by a Seal policy. Expiry is the product risk here.
                </p>
              </div>
              <Badge variant="violet">{evidence.length} blobs</Badge>
            </CardHeader>
            <CardContent className="space-y-2">
              {clock.isLoading ? (
                <RowSkeleton rows={2} />
              ) : evidence.length === 0 ? (
                <EmptyState
                  icon={<Fingerprint className="size-4" aria-hidden />}
                  title="No evidence attached yet"
                  description="When the contractor uploads a file it is encrypted client-side before it ever reaches Walrus."
                />
              ) : (
                evidence.map(({ item }) => (
                  <EvidenceRow key={item.blobId} evidence={item} currentEpoch={currentEpoch} now={now} />
                ))
              )}
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <EventFeed
              events={feed.events}
              status={feed.status}
              isLoading={feed.isLoading}
              error={feed.error}
              onRetry={() => void feed.refetch()}
              now={now}
              className="max-h-[520px]"
            />
          </Card>

          <Card>
            <CardHeader className="pb-1">
              <CardTitle>Parties</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="divide-y divide-[var(--line)]">
                <PartyLine name={agreement.client.name} role="CLIENT" address={agreement.client.address} signedAt={agreement.client.signedAt} />
                <PartyLine name={agreement.contractor.name} role="CONTRACTOR" address={agreement.contractor.address} signedAt={agreement.contractor.signedAt} />
                <PartyLine name={agreement.verifier.name} role="VERIFIER" address={agreement.verifier.address} signedAt={agreement.verifier.signedAt} />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-1">
              <CardTitle>Escrow ledger</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-muted-foreground">Released</span>
                  <span className="num text-foreground">{usdc(agreement.paidUsdc, { symbol: false })}</span>
                </div>
                <Progress className="mt-2" value={agreement.fundedUsdc === "0.00" ? 0 : (Number(agreement.paidUsdc) / Number(agreement.fundedUsdc)) * 100} />
              </div>
              <Separator />
              <dl className="space-y-1.5 text-[11px]">
                <div className="flex justify-between"><dt className="text-muted-foreground">Total</dt><dd className="num text-foreground">{usdc(agreement.totalUsdc)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Funded</dt><dd className="num text-foreground">{usdc(agreement.fundedUsdc)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Held</dt><dd className="num text-foreground">{usdc(remaining)}</dd></div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-1">
              <CardTitle>Chain footprint</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Registry</span>
                {registryConfigured ? (
                  <a href={explorerAddress(REGISTRY_ADDRESS)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-foreground hover:text-[var(--gold)]">
                    {shortAddress(REGISTRY_ADDRESS, 4)}
                    <ExternalLink className="size-2.5" aria-hidden />
                  </a>
                ) : (
                  <span className="text-[10px] text-[#e0a94a]">not configured</span>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Domain</span>
                <span className="font-mono text-foreground">{EIP712_DOMAIN.name} v{EIP712_DOMAIN.version}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Chain</span>
                <span className="font-mono text-foreground">{ARC.id}</span>
              </div>
              {agreement.fundingTxHash ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Funding tx</span>
                  <a href={explorerTx(agreement.fundingTxHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-foreground hover:text-[var(--gold)]">
                    {agreement.fundingTxHash.slice(0, 8)}…
                    <ExternalLink className="size-2.5" aria-hidden />
                  </a>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Evidence policy</span>
                <span className="font-mono text-[10px] text-foreground">{agreement.policy.version}</span>
              </div>
              <p className="pt-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
                Last movement {relativeTime(agreement.updatedAt, now)}.
              </p>
            </CardContent>
          </Card>
        </aside>
      </div>

      <Dialog open={fundOpen} onOpenChange={setFundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Fund escrow</DialogTitle>
            <DialogDescription>
              Move {usdc(agreement.totalUsdc)} into the registry. USDC is the native gas token on Arc, so the same
              balance pays the fee.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 rounded-lg border border-[var(--line)] bg-[#0a0c10] p-3 text-[11px]">
            <div className="flex justify-between"><span className="text-muted-foreground">Agreement</span><span className="font-mono text-foreground">{agreement.code}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Amount</span><span className="num text-foreground">{usdc(agreement.totalUsdc)}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Network</span><span className="text-foreground">{ARC.name} · {ARC.id}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Signer</span><span className="font-mono text-foreground">{shortAddress(accountFor("CLIENT") ?? "", 4)}</span></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setFundOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void fund()}>
              <Wallet className="size-3.5" aria-hidden />
              Fund {usdc(agreement.totalUsdc, { symbol: false })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={signOpen} onOpenChange={setSignOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Counter-sign agreement</DialogTitle>
            <DialogDescription>
              Your signature binds {agreement.contractor.name} to the milestones, amounts and verifier in {agreement.code}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 rounded-lg border border-[var(--line)] bg-[#0a0c10] p-3 text-[11px]">
            <div className="flex justify-between"><span className="text-muted-foreground">Client</span><span className="text-foreground">{agreement.client.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Contractor</span><span className="text-foreground">{agreement.contractor.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Verifier</span><span className="text-foreground">{agreement.verifier.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Value</span><span className="num text-foreground">{usdc(agreement.totalUsdc)}</span></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setSignOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void sign()}>
              <FileSignature className="size-3.5" aria-hidden />
              Sign with wallet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TxDialog tx={tx.tx} onClose={tx.reset} />
    </>
  );
}
