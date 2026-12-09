import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  ExternalLink,
  FileCheck2,
  FileText,
  Fingerprint,
  Lock,
  ShieldCheck,
  Upload,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { useConnection } from "wagmi";
import { api } from "@/lib/api";
import type { Milestone, MilestoneState } from "@/lib/api/types";
import { ARC, EIP712_DOMAIN, explorerTx, registryConfigured } from "@/config";
import { useAgreement, useEventFeed, useWalrusClock } from "@/hooks/use-api";
import { useNow } from "@/hooks/use-countdown";
import { usePersona } from "@/hooks/persona";
import { useTxFlow } from "@/hooks/use-tx";
import { hasLocalKey, openStage, submitEvidenceTx, withdrawTx } from "@/lib/chain/registry";
import { useRegistryMeta } from "@/hooks/use-onchain";
import { toUnixSeconds } from "@mainspring/shared";
import { useOnChainAgreement, usePendingWithdrawals, withChainAgreement, withChainState } from "@/hooks/use-onchain";
import { formatDate, usdc } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StageStateBadge, Dot } from "@/components/state-badge";
import { RoleChip } from "@/components/role-chip";
import { EvidenceRow } from "@/components/evidence";
import { EventFeed } from "@/components/event-feed";
import { CopyButton } from "@/components/copy-button";
import { TxDialog } from "@/components/tx-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CardSkeleton, EmptyState, ErrorState } from "@/components/states";
import { cn } from "@/lib/utils";
import { findStage } from "@/lib/stage-id";

const STEPS: { state: MilestoneState; label: string; detail: string }[] = [
  { state: "LOCKED", label: "Locked", detail: "Funds reserved, waiting on the prior stage" },
  { state: "OPEN", label: "Open", detail: "Contractor can attach sealed evidence" },
  { state: "SUBMITTED", label: "In review", detail: "Verifier decrypts and attests" },
  { state: "PAID", label: "Paid", detail: "USDC released on the attestation" },
];

const ORDER: Record<MilestoneState, number> = { LOCKED: 0, OPEN: 1, SUBMITTED: 2, SETTLED: 3, PAID: 3, REJECTED: 1 };

function Stepper({ state }: { state: MilestoneState }) {
  const current = ORDER[state];
  return (
    <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {STEPS.map((step, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <li
            key={step.state}
            className={cn(
              "relative rounded-lg border p-3",
              active ? "border-[rgba(240,180,76,0.35)] bg-[rgba(240,180,76,0.06)]" : "border-[var(--line)] bg-[var(--panel-inset)]",
            )}
          >
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  "flex size-4 items-center justify-center rounded-full border text-[10px]",
                  done
                    ? "border-[rgba(69,214,160,0.4)] bg-[rgba(69,214,160,0.14)] text-[var(--teal)]"
                    : active
                      ? "border-[rgba(240,180,76,0.5)] bg-[rgba(240,180,76,0.16)] text-[var(--gold)]"
                      : "border-[var(--line-strong)] text-[var(--muted-2)]",
                )}
              >
                {done ? <Check className="size-2.5" aria-hidden /> : index + 1}
              </span>
              <span className={cn("text-[11px] font-medium", active ? "text-foreground" : done ? "text-foreground/80" : "text-[var(--muted-2)]")}>
                {step.label}
              </span>
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-[var(--muted-2)]">{step.detail}</p>
          </li>
        );
      })}
    </ol>
  );
}

export default function StageRoute() {
  const { agreementId = "", stageId = "" } = useParams();
  const { role } = usePersona();
  const { status } = useConnection();
  const now = useNow(1000);
  const queryClient = useQueryClient();
  const detail = useAgreement(agreementId);
  const clock = useWalrusClock();
  const meta = useRegistryMeta();
  const feed = useEventFeed(agreementId);
  const tx = useTxFlow();
  const [confirm, setConfirm] = useState(false);

  const apiMilestones = detail.data?.milestones ?? [];
  const chain = useOnChainAgreement(agreementId, apiMilestones.length);
  const milestones = withChainState(apiMilestones, chain.data?.stages);
  const agreement = withChainAgreement(detail.data?.agreement, chain.data?.agreement, milestones);
  const stage: Milestone | undefined = useMemo(
    () => findStage(milestones, agreementId, stageId),
    [milestones, agreementId, stageId],
  );
  const pending = usePendingWithdrawals(detail.data?.agreement.contractor.address);
  const currentEpoch = clock.data?.currentEpoch ?? 0;
  // Events carry the composite `${agreementId}:${index}`; the URL may carry only the index, so compare
  // against the resolved stage rather than the raw param or the feed is empty on a bare-index link.
  const milestoneEvents = useMemo(
    () =>
      feed.events.filter(
        (event) =>
          event.type.startsWith("AGREEMENT") ||
          (stage ? event.milestoneId === stage.id || event.milestoneId === `${agreementId}:${stage.index}` : false),
      ),
    [feed.events, stage, agreementId],
  );

  async function submit() {
    if (!agreement || !stage) return;
    const latest = stage.evidence[stage.evidence.length - 1];
    const account = agreement.contractor.address;
    if (registryConfigured && status !== "connected" && !hasLocalKey(account)) {
      toast.error("Connect the contractor wallet", {
        description: "The evidence commitment is written by the payee on Arc.",
      });
      return;
    }
    // The commitment's expiry is the registry's evidenceExpiresAt in unix seconds — read from the
    // chain stage when it is there, else the value the index holds (normalised: legacy rows carry
    // milliseconds). It is lifted to the contract's floor, never derived from a Walrus epoch, which
    // is a different counter from the clock and would put the expiry a year or a day out.
    const onChainExpiry = chain.data?.stages?.[stage.index]?.evidenceExpiresAt ?? 0;
    const recordedExpiry = latest.retentionExpiresAt || toUnixSeconds(onChainExpiry);
    const floor = (agreement.endsAt ?? 0) + (meta.data?.disputeTail ?? 0) + 86_400;
    const evidenceExpiresAt = Math.max(recordedExpiry, floor);
    const result = await tx.run({
      title: "Submit stage for review",
      description: `${stage.title} · ${stage.evidence.length} sealed file(s)`,
      execute: async () => {
        const sent = await submitEvidenceTx({
          agreementId: agreement.id as `0x${string}`,
          stageId: stage.index,
          evidenceHash: latest.evidenceCommitment,
          evidenceExpiresAt,
          account,
        });
        // The payee signs submitEvidence; the service only indexes the transaction it sent.
        if (api.mode === "mock" || !sent.simulated) {
          await api.submitMilestone(stage.id, { txHash: sent.simulated ? undefined : sent.hash });
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
          queryClient.invalidateQueries({ queryKey: ["agreements"] }),
          queryClient.invalidateQueries({ queryKey: ["events"] }),
          queryClient.invalidateQueries({ queryKey: ["onchain-agreement"] }),
        ]);
        return sent;
      },
    });
    if (result) {
      setConfirm(false);
      toast.success("Submitted for verifier review");
    }
  }

  async function open() {
    if (!agreement || !stage) return;
    const account = agreement.contractor.address;
    const result = await tx.run({
      title: "Open stage",
      description: `${stage.title} becomes available to the contractor`,
      execute: async () => {
        const sent = await openStage({ agreementId: agreement.id as `0x${string}`, stageId: stage.index, account });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["onchain-agreement"] }),
          queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
          queryClient.invalidateQueries({ queryKey: ["agreements"] }),
        ]);
        return sent;
      },
    });
    if (result) toast.success("Stage opened on Arc");
  }

  async function withdraw() {
    if (!agreement) return;
    const account = agreement.contractor.address;
    const result = await tx.run({
      title: "Withdraw released funds",
      description: `${agreement.contractor.name} claims the released USDC`,
      execute: async () => {
        const sent = await withdrawTx(account);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["pending-withdrawals"] }),
          queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
        ]);
        return sent;
      },
    });
    if (result) toast.success("Withdrawal sent");
  }

  if (detail.isLoading) {
    return (
      <div className="space-y-4">
        <CardSkeleton className="h-24" />
        <CardSkeleton className="h-48" />
      </div>
    );
  }

  if (!agreement || !stage) {
    return (
      <ErrorState
        title="Stage not found"
        message="The registry index has no stage under that id for this agreement."
        onRetry={() => void detail.refetch()}
      />
    );
  }

  const canUpload = role === "CONTRACTOR" && stage.state === "OPEN";
  const canSubmit = role === "CONTRACTOR" && stage.state === "OPEN" && stage.evidence.length > 0;
  const canReview = role === "VERIFIER" && stage.state === "SUBMITTED";
  const latestCommitment = stage.evidence[stage.evidence.length - 1]?.evidenceCommitment;

  return (
    <>
      <PageHeader
        breadcrumb={[
          { label: "Agreements", to: "/" },
          { label: agreement.code, to: `/app/agreements/${agreement.id}` },
          { label: stage.title },
        ]}
        title={stage.title}
        description={stage.description}
        actions={
          <>
            <Button size="sm" variant="ghost" asChild>
              <Link to={`/app/agreements/${agreement.id}`}>
                <ArrowLeft className="size-3.5" aria-hidden />
                Agreement
              </Link>
            </Button>
            {canUpload ? (
              <Button size="sm" variant="secondary" asChild>
                <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}/evidence`}>
                  <Upload className="size-3.5" aria-hidden />
                  {stage.evidence.length ? "Add evidence" : "Upload evidence"}
                </Link>
              </Button>
            ) : null}
            {canSubmit ? (
              <Button size="sm" onClick={() => setConfirm(true)}>
                <FileCheck2 className="size-3.5" aria-hidden />
                Submit for review
              </Button>
            ) : null}
            {!canUpload && !canReview && stage.evidence.length ? (
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}/evidence`}>
                  <FileText className="size-3.5" aria-hidden />
                  View evidence
                </Link>
              </Button>
            ) : null}
            {canReview ? (
              <Button size="sm" asChild>
                <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}/verify`}>
                  <ShieldCheck className="size-3.5" aria-hidden />
                  Review evidence
                </Link>
              </Button>
            ) : null}
            {role === "CONTRACTOR" && stage.state === "LOCKED" ? (
              <Button size="sm" variant="secondary" onClick={() => void open()}>
                Open stage
              </Button>
            ) : null}
            {role === "CONTRACTOR" && pending.data && pending.data > 0n ? (
              <Button size="sm" variant="secondary" onClick={() => void withdraw()}>
                <Wallet className="size-3.5" aria-hidden />
                Withdraw {usdc(Number(pending.data) / 1e6)}
              </Button>
            ) : null}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <StageStateBadge state={stage.state} />
        <span className="num text-[13px] text-foreground">{usdc(stage.amountUsdc)}</span>
        {stage.dueAt ? <span className="text-[11px] text-muted-foreground">due {formatDate(stage.dueAt)}</span> : null}
        <span className="text-[11px] text-[var(--muted-2)]">stage {stage.index + 1} of {agreement.milestoneCount}</span>
        <div className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
          waiting on <RoleChip role={stage.state === "SUBMITTED" ? "VERIFIER" : stage.state === "PAID" ? "CLIENT" : "CONTRACTOR"} />
          <span className="text-[var(--muted-2)]">{stage.state === "PAID" ? "settled" : stage.state === "SUBMITTED" ? "a decision" : "the next action"}</span>
        </div>
      </div>

      <Stepper state={stage.state} />

      {stage.rejectionReason ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[rgba(255,112,112,0.25)] bg-[rgba(255,112,112,0.06)] p-3.5">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-[#a02a22]" aria-hidden />
          <div>
            <p className="text-[12px] font-medium text-foreground">Verifier rejected this submission</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted-foreground">{stage.rejectionReason}</p>
            <p className="mt-1 text-[10.5px] text-[var(--muted-2)]">The stage is open again; re-upload and resubmit.</p>
          </div>
        </div>
      ) : null}

      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Sealed evidence</CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Ciphertext on Walrus. The contract only ever sees the commitment.
                </p>
              </div>
              <Badge variant="violet">{stage.evidence.length} blobs</Badge>
            </CardHeader>
            <CardContent className="space-y-2">
              {stage.evidence.length === 0 ? (
                <EmptyState
                  icon={<Fingerprint className="size-4" aria-hidden />}
                  title="No evidence attached"
                  description={
                    canUpload
                      ? "Encrypt the deliverable client-side, publish it to Walrus, then submit the commitment on Arc."
                      : "The contractor has not attached evidence yet."
                  }
                  action={
                    canUpload ? (
                      <Button size="sm" asChild>
                        <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}/evidence`}>
                          <Upload className="size-3.5" aria-hidden />
                          Upload evidence
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                stage.evidence.map((item) => (
                  <EvidenceRow key={item.blobId} evidence={item} currentEpoch={currentEpoch} now={now} />
                ))
              )}
            </CardContent>
          </Card>

          {stage.attestation ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="size-3.5 text-[var(--violet)]" aria-hidden />
                  Verifier attestation
                </CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  EIP-712 signature over the agreement, stage, commitment and verdict.
                </p>
              </CardHeader>
              <CardContent className="space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">Verdict</span>
                  <Badge variant={stage.attestation.verdict === "APPROVE" ? "teal" : "danger"}>
                    {stage.attestation.verdict === "APPROVE" ? "Approved" : "Rejected"}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">Signer</span>
                  <span className="font-mono text-foreground">{stage.attestation.signer.slice(0, 12)}…</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">Typed-data digest</span>
                  <span className="flex items-center gap-1 font-mono text-foreground">
                    {stage.attestation.typedDataDigest.slice(0, 14)}…
                    <CopyButton value={stage.attestation.typedDataDigest} label="Copy digest" />
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">Signature</span>
                  <span className="max-w-[210px] truncate font-mono text-foreground">{stage.attestation.signature}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">Attested</span>
                  <span className="text-foreground">{formatDate(stage.attestation.signedAt)}</span>
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Release</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[11px]">
              <div className="flex items-baseline justify-between">
                <span className="text-muted-foreground">Stage value</span>
                <span className="num text-[15px] text-foreground">{usdc(stage.amountUsdc)}</span>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">State</span>
                <StageStateBadge state={stage.state} />
              </div>
              {stage.submitTxHash ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Submit tx</span>
                  <a href={explorerTx(stage.submitTxHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-foreground hover:text-[var(--gold)]">
                    {stage.submitTxHash.slice(0, 8)}…
                    <ExternalLink className="size-2.5" aria-hidden />
                  </a>
                </div>
              ) : null}
              {stage.paymentTxHash ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Payment tx</span>
                  <a href={explorerTx(stage.paymentTxHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-foreground hover:text-[var(--gold)]">
                    {stage.paymentTxHash.slice(0, 8)}…
                    <ExternalLink className="size-2.5" aria-hidden />
                  </a>
                </div>
              ) : null}
              <Separator />
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Settlement</span>
                <span className="text-foreground">USDC on Arc · {ARC.id}</span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Seal policy</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Version</span>
                <span className="font-mono text-foreground">{agreement.policy.version}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Policy object</span>
                <div className="mt-1 flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--panel-inset)] px-2 py-1.5">
                  <span className="truncate font-mono text-[10px] text-foreground">{agreement.policy.registryObjectId}</span>
                  <CopyButton value={agreement.policy.registryObjectId} label="Copy policy id" />
                </div>
              </div>
              <div>
                <span className="text-muted-foreground">Evidence commitment</span>
                <div className="mt-1 flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--panel-inset)] px-2 py-1.5">
                  <span className="truncate font-mono text-[10px] text-foreground">{latestCommitment ?? "none yet"}</span>
                  {latestCommitment ? <CopyButton value={latestCommitment} label="Copy commitment" /> : null}
                </div>
              </div>
              <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
                Only the verifier address enumerated by the policy can decrypt. The policy cannot read Arc state, so the
                verifier role is mirrored on Sui.
              </p>
            </CardContent>
          </Card>

          <Card className="overflow-hidden">
            <EventFeed
              events={milestoneEvents.slice(0, 6)}
              status={feed.status}
              now={now}
              signingParties={[
                agreement.client.address,
                agreement.contractor.address,
                agreement.verifier.address,
              ]}
              className="max-h-[320px]"
              hideEmptyDescription
            />
          </Card>

          {registryConfigured ? (
            <p className="px-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Domain {EIP712_DOMAIN.name} v{EIP712_DOMAIN.version} · chain {EIP712_DOMAIN.chainId}
            </p>
          ) : (
            <p className="px-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
              Registry address unset: submissions are simulated through the same state machine.
            </p>
          )}
        </aside>
      </div>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit for review</DialogTitle>
            <DialogDescription>
              The registry records the evidence commitment and its expiry in unix seconds, then hands the stage to{" "}
              {agreement.verifier.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3 text-[11px]">
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Stage</span><span className="text-foreground">{stage.title}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Value</span><span className="num text-foreground">{usdc(stage.amountUsdc)}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Sealed files</span><span className="text-foreground">{stage.evidence.length}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Registry expiry</span><span className="font-mono text-foreground">{stage.evidence[stage.evidence.length - 1]?.retentionExpiresAt ? formatDate(new Date(stage.evidence[stage.evidence.length - 1]!.retentionExpiresAt! * 1000).toISOString()) : "not recorded"}</span></div>
            <div className="flex justify-between gap-2"><span className="text-muted-foreground">Commitment</span><span className="max-w-[200px] truncate font-mono text-foreground">{latestCommitment}</span></div>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void submit()}>
              <FileCheck2 className="size-3.5" aria-hidden />
              Submit to registry
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <TxDialog tx={tx.tx} onClose={tx.reset} />

      {!registryConfigured ? (
        <div className="mt-4 flex items-center gap-1.5 text-[10px] text-[var(--muted-2)]">
          <Lock className="size-2.5" aria-hidden />
          Evidence stays encrypted end to end; the console never uploads plaintext.
          <ArrowRight className="size-2.5" aria-hidden />
          <Link to="/app/chain" className="hover:text-foreground">chain state</Link>
          <FileText className="ml-2 size-2.5" aria-hidden />
          seeded demo data
          <Dot tone="gold" />
        </div>
      ) : null}
    </>
  );
}
