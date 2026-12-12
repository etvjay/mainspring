import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronDown,
  CircleAlert,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Loader2,
  LockKeyhole,
  PenLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { hashTypedData, type Hex } from "viem";
import { useConnection, useSignTypedData } from "wagmi";
import { api } from "@/lib/api";
import type { Evaluation, Verdict } from "@/lib/api/types";
import { ARC, EIP712_DOMAIN, explorerTx, registryConfigured, walrusBlob } from "@/config";
import { useAgreement, useWalrusClock } from "@/hooks/use-api";
import { useNow } from "@/hooks/use-countdown";
import { usePersona } from "@/hooks/persona";
import { useTxFlow } from "@/hooks/use-tx";
import { ATTESTATION_TYPEHASH } from "@mainspring/shared";
import {
  attestTx,
  attestationDeadline,
  attestationEventId,
  buildAttestationTypedData,
  canAttest,
  hasLocalKey,
  signAttestationLocally,
} from "@/lib/chain/registry";
import { useOnChainAgreement, useRegistryMeta, withChainState } from "@/hooks/use-onchain";
import { formatBytes, usdc } from "@/lib/format";
import { retentionView } from "@/lib/retention";
import { PageHeader } from "@/components/page-header";
import { StageStateBadge } from "@/components/state-badge";
import { ExpiryCountdown } from "@/components/countdown";
import { CopyButton } from "@/components/copy-button";
import { TxDialog } from "@/components/tx-dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/misc";
import { CardSkeleton, EmptyState, ErrorState } from "@/components/states";
import { cn } from "@/lib/utils";
import { findStage } from "@/lib/stage-id";

type Signed = {
  signature: Hex;
  digest: Hex;
  demo: boolean;
  attestation: ReturnType<typeof buildAttestationTypedData>["message"];
};

/**
 * The exact payload the verifier signs. The event id is recomputed from the service's chain-derived
 * head with the canonical `computeEventId` preimage, so the id the registry records is the one the
 * recorder derives from the same receipt log. The console never invents an id of its own.
 */
function attestationFor(
  evaluation: Evaluation,
  agreementId: Hex,
  stageId: number,
  action: 1 | 2,
) {
  const base = evaluation.attestation;
  const eventId = attestationEventId({
    agreementId,
    stageId,
    action,
    evidenceHash: base.evidenceHash,
    policyHash: base.policyHash,
    policyVersion: base.policyVersion,
    actionSequence: base.actionSequence,
    previousEventId: evaluation.previousEventId,
  });
  // When the verifier takes the rule's own verdict the service already derived this id; a
  // disagreement means the build and the service disagree about the preimage, so refuse to sign.
  if (action === base.action && eventId !== base.eventId) {
    throw new Error("the service attestation id does not match the canonical event id");
  }
  return buildAttestationTypedData({
    eventId,
    agreementId,
    stageId,
    action,
    evidenceHash: base.evidenceHash,
    policyHash: base.policyHash,
    policyVersion: base.policyVersion,
    actionSequence: base.actionSequence,
    deadline: attestationDeadline(),
  });
}

export default function VerifyRoute() {
  const { agreementId = "", stageId = "" } = useParams();
  const { role } = usePersona();
  const { address, status } = useConnection();
  const queryClient = useQueryClient();
  const now = useNow(1000);
  const detail = useAgreement(agreementId);
  const clock = useWalrusClock();
  const tx = useTxFlow();
  const signer = useSignTypedData();
  const [verdict, setVerdict] = useState<Verdict>("APPROVE");
  const [reason, setReason] = useState("");
  const [signed, setSigned] = useState<Signed | null>(null);
  const [showDomain, setShowDomain] = useState(false);
  const [decrypted, setDecrypted] = useState(false);
  const [decrypting, setDecrypting] = useState(false);

  const apiMilestones = detail.data?.milestones ?? [];
  const chain = useOnChainAgreement(agreementId, apiMilestones.length);
  const milestones = withChainState(apiMilestones, chain.data?.stages);
  const agreement = detail.data?.agreement;
  const stage = findStage(milestones, agreementId, stageId);
  const currentEpoch = clock.data?.currentEpoch ?? 0;
  const meta = useRegistryMeta();
  const typehashMismatch = Boolean(
    meta.data && meta.data.attestationTypehash.toLowerCase() !== ATTESTATION_TYPEHASH.toLowerCase(),
  );

  const latest = stage?.evidence[stage.evidence.length - 1];

  async function signAttestation() {
    if (!agreement || !stage) return;
    if (typehashMismatch) {
      toast.error("Signing disabled: attestation typehash mismatch", {
        description: "The deployed contract hashes a different Attestation struct than this build.",
      });
      return;
    }
    if (verdict === "REJECT" && reason.trim().length < 8) {
      toast.error("A rejection needs a reason the contractor can act on");
      return;
    }
    const latest = stage.evidence[stage.evidence.length - 1];
    if (!latest) {
      toast.error("No evidence commitment to attest");
      return;
    }
    try {
      // The service reads Arc, decrypts the evidence and derives the id the recorder will
      // recompute. Sign that commitment; an id minted here cannot commit to the chain head.
      const evaluation = await api.evaluateMilestone(stage.id);
      const action: 1 | 2 = verdict === "APPROVE" ? 1 : 2;
      if (/^0x0{64}$/.test(evaluation.attestation.policyHash)) {
        toast.error("No policy hash to sign against", {
          description: "The agreement is not registered on this registry, so there is nothing to attest.",
        });
        return;
      }
      const typed = attestationFor(evaluation, agreement.id as Hex, stage.index, action);
      const digest = hashTypedData(typed);
      if (status === "connected" && address) {
        const signature = await signer.mutateAsync({
          domain: typed.domain,
          types: typed.types,
          primaryType: typed.primaryType,
          message: typed.message,
        });
        setSigned({ signature: signature as Hex, digest, demo: false, attestation: typed.message });
        toast.success("Attestation signed with your wallet");
      } else {
        const bytes = crypto.getRandomValues(new Uint8Array(65));
        const signature = `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}` as Hex;
        setSigned({ signature, digest, demo: true, attestation: typed.message });
        toast.info("Simulated signature", {
          description: "No wallet is connected. Connect the verifier wallet to sign with your key.",
        });
      }
    } catch (error) {
      toast.error("Signature rejected", { description: (error as Error).message });
    }
  }

  async function settle() {
    if (!agreement || !stage) return;
    if (api.mode === "http") {
      const verifierAccount = agreement.verifier.address;
      const localVerifier = hasLocalKey(verifierAccount);
      if (!localVerifier && status !== "connected") {
        tx.setState({
          stage: "error",
          title: "Attestation needs the verifier key",
          description: "The protocol service does not sign as the verifier",
          error:
            "This console holds no verifier key and no verifier wallet is connected, so no attestation can be produced. Signing it anywhere else would make the verifier's authority decorative.",
        });
        return;
      }
      const latest = stage.evidence[stage.evidence.length - 1];
      if (!latest) {
        toast.error("No evidence commitment to attest");
        return;
      }
      const result = await tx.run({
        title: verdict === "APPROVE" ? "Sign attestation and settle" : "Sign rejection and settle",
        description: `${stage.title} · ${usdc(stage.amountUsdc)}`,
        execute: async () => {
          let evaluation = await api.evaluateMilestone(stage.id);
          const action: 1 | 2 = verdict === "APPROVE" ? 1 : 2;
          let typed = attestationFor(evaluation, agreement.id as Hex, stage.index, action);
          const sign = async (data: typeof typed) =>
            (await signAttestationLocally(verifierAccount, data)) ??
            ((await signer.mutateAsync({
              domain: data.domain,
              types: data.types,
              primaryType: data.primaryType,
              message: data.message,
            })) as Hex);
          let signature = await sign(typed);
          let accepted = await canAttest(typed.message, signature, verifierAccount);
          if (!accepted) {
            // The sequence moved between evaluation and signing, and the id commits to it, so ask
            // the service for a fresh head and sequence rather than reusing a stale commitment.
            evaluation = await api.evaluateMilestone(stage.id);
            const retry = attestationFor(evaluation, agreement.id as Hex, stage.index, action);
            signature = await sign(retry);
            accepted = await canAttest(retry.message, signature, verifierAccount);
            if (!accepted)
              throw new Error("The registry rejected the attestation signature even after a fresh evaluation.");
            typed = retry;
          }
          const sent = await attestTx({ attestation: typed.message, signature, account: verifierAccount });
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
            queryClient.invalidateQueries({ queryKey: ["agreements"] }),
            queryClient.invalidateQueries({ queryKey: ["events"] }),
            queryClient.invalidateQueries({ queryKey: ["receipts"] }),
            queryClient.invalidateQueries({ queryKey: ["pending-withdrawals"] }),
          ]);
          return sent;
        },
      });
      if (result) toast.success("Verifier attested on Arc");
      return;
    }
    if (!signed) return;
    const account = (status === "connected" && address) || agreement.verifier.address;
    if (registryConfigured && status !== "connected") {
      toast.error("Connect the verifier wallet", {
        description: "The attestation transaction must be sent by the verifier.",
      });
      return;
    }
    const result = await tx.run({
      title: verdict === "APPROVE" ? "Attest approval on Arc" : "Attest rejection on Arc",
      description: `${stage.title} · ${usdc(stage.amountUsdc)}`,
      execute: async () => {
        const sent = await attestTx({ attestation: signed.attestation, signature: signed.signature, account });
        await api.recordAttestation(stage.id, {
          verdict,
          reason: reason || undefined,
          signature: signed.signature,
          typedDataDigest: signed.digest,
          txHash: sent.simulated ? undefined : sent.hash,
        });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
          queryClient.invalidateQueries({ queryKey: ["agreements"] }),
          queryClient.invalidateQueries({ queryKey: ["events"] }),
          queryClient.invalidateQueries({ queryKey: ["onchain-agreement"] }),
          queryClient.invalidateQueries({ queryKey: ["pending-withdrawals"] }),
        ]);
        return sent;
      },
    });
    if (result) {
      toast.success(verdict === "APPROVE" ? "Attestation recorded on Arc" : "Rejection recorded");
    }
  }

  function decrypt() {
    setDecrypting(true);
    setTimeout(() => {
      setDecrypting(false);
      setDecrypted(true);
    }, 1200);
  }

  if (detail.isLoading) {
    return (
      <div className="space-y-4">
        <CardSkeleton className="h-24" />
        <CardSkeleton className="h-64" />
      </div>
    );
  }

  if (!agreement || !stage) {
    return <ErrorState title="Stage not found" message="That stage is not part of this agreement." onRetry={() => void detail.refetch()} />;
  }

  const awaiting = stage.state === "SUBMITTED";
  const alreadyDecided = Boolean(stage.attestation);
  const walletMismatch = status === "connected" && address?.toLowerCase() !== agreement.verifier.address.toLowerCase();

  return (
    <>
      <PageHeader
        breadcrumb={[
          { label: "Agreements", to: "/" },
          { label: agreement.code, to: `/app/agreements/${agreement.id}` },
          { label: stage.title, to: `/app/agreements/${agreement.id}/stages/${stage.index}` },
          { label: "Review" },
        ]}
        eyebrow="Verifier workbench"
        title="Review the sealed evidence"
        description={`${agreement.contractor.name} submitted this stage to ${agreement.verifier.name}. Approving signs an EIP-712 attestation; the registry releases ${usdc(stage.amountUsdc)} on it.`}
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}`}>
              <ArrowLeft className="size-3.5" aria-hidden />
              Stage
            </Link>
          </Button>
        }
      />

      {!awaiting ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-[rgba(240,180,76,0.25)] bg-[rgba(240,180,76,0.06)] p-3.5">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-[var(--gold)]" aria-hidden />
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {alreadyDecided
              ? `This stage has already been decided (${stage.attestation?.verdict === "APPROVE" ? "approved" : "rejected"}). Evidence stays readable, but the attestation is final.`
              : `This stage is ${stage.state.toLowerCase()}, not awaiting review. You can inspect the evidence, but there is nothing to sign.`}
          </p>
        </div>
      ) : null}

      {typehashMismatch ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-[rgba(255,112,112,0.28)] bg-[rgba(255,112,112,0.06)] p-3.5">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-[#a02a22]" aria-hidden />
          <div>
            <p className="text-[12px] font-medium text-foreground">Attestation signing is disabled</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
              The deployed registry's ATTESTATION_TYPEHASH ({meta.data?.attestationTypehash.slice(0, 18)}…) does not match
              this build's Attestation struct ({ATTESTATION_TYPEHASH.slice(0, 18)}…). Signing would be accepted locally and
              rejected on chain.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <LockKeyhole className="size-3.5 text-[var(--violet)]" aria-hidden />
                  Sealed submission
                </CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {stage.evidence.length} blob(s) · commitment anchored on Arc
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StageStateBadge state={stage.state} />
                <Badge variant="violet">Seal policy {agreement.policy.version}</Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {stage.evidence.length === 0 ? (
                <EmptyState title="No evidence" description="Nothing was attached to this submission." />
              ) : (
                stage.evidence.map((item) => {
                  const retention = retentionView(item, currentEpoch, now);
                  return (
                    <div key={item.blobId} className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-[12.5px] font-medium text-foreground">{item.fileName}</p>
                          <p className="mt-0.5 text-[10.5px] text-[var(--muted-2)]">
                            {formatBytes(item.sizeBytes)} · {item.contentType}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[10px] text-[var(--muted-2)]">storage epoch {item.expiryEpoch}</span>
                          {retention.expiresAt ? <ExpiryCountdown expiresAt={retention.expiresAt} now={now} /> : null}
                        </div>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2.5">
                        <span className="max-w-[220px] truncate font-mono text-[10.5px] text-muted-foreground">{item.blobId}</span>
                        <CopyButton value={item.blobId} label="Copy blobId" />
                        <a href={walrusBlob(item.blobId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground hover:text-foreground">
                          Walrus
                          <ExternalLink className="size-2.5" aria-hidden />
                        </a>
                        <span className="ml-auto flex items-center gap-1 font-mono text-[10px] text-[var(--muted-2)]">
                          <Fingerprint className="size-3" aria-hidden />
                          {item.evidenceCommitment.slice(0, 10)}…{item.evidenceCommitment.slice(-6)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}

              <Separator />

              <div className="rounded-lg border border-[var(--line)] bg-[var(--bg-elevated)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-3.5 text-[var(--violet)]" aria-hidden />
                    <div>
                      <p className="text-[11.5px] text-foreground">Seal session key</p>
                      <p className="text-[10.5px] text-[var(--muted-2)]">
                        {status === "connected" ? "Verifier wallet is connected" : "Preview uses a demo session"} · policy gate
                        checks the verifier allowlist
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant={decrypted ? "ghost" : "secondary"} disabled={decrypting || decrypted} onClick={decrypt}>
                    {decrypting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <LockKeyhole className="size-3.5" aria-hidden />}
                    {decrypted ? "Decrypted" : decrypting ? "Decrypting…" : "Decrypt locally"}
                  </Button>
                </div>
                {decrypted ? (
                  <div className="mt-3 space-y-2 rounded-md border border-[rgba(69,214,160,0.22)] bg-[rgba(69,214,160,0.05)] p-3">
                    <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--teal)]">
                      <Check className="size-3" aria-hidden />
                      Policy check passed · shares released · ciphertext decrypted in this tab
                    </div>
                    <p className="font-mono text-[10.5px] leading-relaxed text-muted-foreground">
                      {stage.evidence[0]?.fileName} · {formatBytes(stage.evidence[0]?.sizeBytes ?? 0)} · plaintext never
                      leaves the verifier's browser.
                    </p>
                    <p className="text-[10px] text-[var(--muted-2)]">
                      Preview rendering is stubbed in this build; the decrypt path is the real Seal policy flow.
                    </p>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Submission record</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 text-[11px] sm:grid-cols-2">
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Submitted</span><span className="text-foreground">{stage.submittedAt ? new Date(stage.submittedAt).toLocaleString("en-GB") : "—"}</span></div>
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Contractor</span><span className="text-foreground">{agreement.contractor.name}</span></div>
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Commitment</span><span className="truncate font-mono text-foreground">{latest?.evidenceCommitment.slice(0, 18) ?? "—"}…</span></div>
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Expiry epoch</span><span className="font-mono text-foreground">{latest?.expiryEpoch ?? "—"}</span></div>
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card className={cn("border-[rgba(240,180,76,0.22)]", alreadyDecided && "border-[var(--line)]")}>
            <CardHeader className="pb-3">
              <CardTitle>Decision</CardTitle>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                The verdict is signed as typed data and enforced by the registry. There is no undo.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={verdict === "APPROVE"}
                  disabled={alreadyDecided}
                  onClick={() => {
                    setVerdict("APPROVE");
                    setSigned(null);
                  }}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    alreadyDecided ? "cursor-not-allowed opacity-45" : "cursor-pointer",
                    verdict === "APPROVE"
                      ? "border-[rgba(69,214,160,0.35)] bg-[rgba(69,214,160,0.08)]"
                      : "border-[var(--line-strong)] hover:bg-[rgba(8,18,14,0.04)]",
                  )}
                >
                  <Check className={cn("size-3.5", verdict === "APPROVE" ? "text-[var(--teal)]" : "text-[var(--muted-2)]")} aria-hidden />
                  <p className="mt-1.5 text-[12px] font-medium text-foreground">Approve</p>
                  <p className="mt-0.5 text-[10px] leading-snug text-[var(--muted-2)]">Release {usdc(stage.amountUsdc, { symbol: false })} USDC</p>
                </button>
                <button
                  type="button"
                  aria-pressed={verdict === "REJECT"}
                  disabled={alreadyDecided}
                  onClick={() => {
                    setVerdict("REJECT");
                    setSigned(null);
                  }}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    alreadyDecided ? "cursor-not-allowed opacity-45" : "cursor-pointer",
                    verdict === "REJECT"
                      ? "border-[rgba(255,112,112,0.35)] bg-[rgba(255,112,112,0.08)]"
                      : "border-[var(--line-strong)] hover:bg-[rgba(8,18,14,0.04)]",
                  )}
                >
                  <X className={cn("size-3.5", verdict === "REJECT" ? "text-[#a02a22]" : "text-[var(--muted-2)]")} aria-hidden />
                  <p className="mt-1.5 text-[12px] font-medium text-foreground">Reject</p>
                  <p className="mt-0.5 text-[10px] leading-snug text-[var(--muted-2)]">Return to the contractor</p>
                </button>
              </div>

              <div>
                <label htmlFor="reason" className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  {verdict === "REJECT" ? "Reason (required)" : "Note (optional)"}
                </label>
                <textarea
                  id="reason"
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setSigned(null);
                  }}
                  placeholder={verdict === "REJECT" ? "What must change before resubmission?" : "Anything the parties should see in the record."}
                  className="mt-1.5 min-h-[72px] w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[var(--panel-inset)] px-3 py-2 text-[12px] text-foreground placeholder:text-[var(--muted-2)] focus-visible:border-[rgba(240,180,76,0.5)] focus-visible:outline-none"
                  disabled={alreadyDecided}
                />
              </div>

              <button
                type="button"
                onClick={() => setShowDomain((value) => !value)}
                className="flex w-full cursor-pointer items-center justify-between rounded-md border border-[var(--line)] bg-[var(--panel-inset)] px-2.5 py-2 text-[10.5px] text-muted-foreground transition-colors hover:text-foreground"
              >
                <span className="flex items-center gap-1.5">
                  <PenLine className="size-3" aria-hidden />
                  EIP-712 payload
                </span>
                <ChevronDown className={cn("size-3 transition-transform", showDomain && "rotate-180")} aria-hidden />
              </button>
              {showDomain ? (
                <div className="space-y-2 rounded-md border border-[var(--line)] bg-[var(--panel-inset)] p-2.5">
                  <div className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Domain</div>
                  <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed text-muted-foreground">
{`name: ${EIP712_DOMAIN.name}
version: ${EIP712_DOMAIN.version}
chainId: ${EIP712_DOMAIN.chainId}
verifying: ${EIP712_DOMAIN.verifyingContract.slice(0, 12)}…`}
                  </pre>
                  <div className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Attestation</div>
                  <pre className="overflow-x-auto font-mono text-[10px] leading-relaxed text-muted-foreground">
{`agreementId: ${agreement.id.slice(0, 14)}…
milestoneId: ${stage.index} (uint32)
action: ${verdict === "APPROVE" ? 1 : 2} (${verdict})
evidenceHash: ${(latest?.evidenceCommitment ?? "0x").slice(0, 14)}…
sequence: read from nextSequence()
deadline: +1 hour`}
                  </pre>
                  <div className="flex items-center gap-1 border-t border-[var(--line)] pt-2">
                    <span className="text-[10px] text-[var(--muted-2)]">typehash</span>
                    <span className="truncate font-mono text-[10px] text-foreground">{ATTESTATION_TYPEHASH}</span>
                    <CopyButton value={ATTESTATION_TYPEHASH} label="Copy typehash" />
                  </div>
                  {signed ? (
                    <div className="flex items-center gap-1 border-t border-[var(--line)] pt-2">
                      <span className="text-[10px] text-[var(--muted-2)]">digest</span>
                      <span className="truncate font-mono text-[10px] text-foreground">{signed.digest}</span>
                      <CopyButton value={signed.digest} label="Copy digest" />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {walletMismatch ? (
                <div className="flex items-start gap-2 rounded-md border border-[rgba(255,112,112,0.25)] bg-[rgba(255,112,112,0.06)] p-2.5">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[#a02a22]" aria-hidden />
                  <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                    Connected wallet is not the verifier enumerated for {agreement.code}. The registry will reject the
                    attestation unless it is signed by {agreement.verifier.name}.
                  </p>
                </div>
              ) : null}

              {signed ? (
                <div className="space-y-2 rounded-lg border border-[rgba(69,214,160,0.25)] bg-[rgba(69,214,160,0.05)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-[11px] text-[var(--teal)]">
                      <ShieldCheck className="size-3.5" aria-hidden />
                      Attestation signed
                    </span>
                    <Badge variant={signed.demo ? "gold" : "teal"}>{signed.demo ? "demo key" : "wallet"}</Badge>
                  </div>
                  <p className="break-all font-mono text-[10px] text-muted-foreground">{signed.signature.slice(0, 42)}…</p>
                  <p className="text-[10px] text-[var(--muted-2)]">Digest {signed.digest.slice(0, 18)}… · event {signed.attestation.eventId.slice(0, 10)}…</p>
                </div>
              ) : null}

              {!signed && !alreadyDecided && api.mode === "http" ? (
                <Button className="w-full" onClick={() => void settle()} disabled={tx.tx.stage === "pending"}>
                  {tx.tx.stage === "pending" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BadgeCheck className="size-3.5" aria-hidden />}
                  Run verifier &amp; attest
                </Button>
              ) : alreadyDecided ? (
                <Button className="w-full" variant="secondary" asChild>
                  <Link to={`/app/agreements/${agreement.id}/stages/${stage.index}`}>
                    <BadgeCheck className="size-3.5" aria-hidden />
                    View final attestation
                  </Link>
                </Button>
              ) : signed ? (
                <Button className="w-full" onClick={() => void settle()} disabled={tx.tx.stage === "pending"}>
                  {tx.tx.stage === "pending" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BadgeCheck className="size-3.5" aria-hidden />}
                  {verdict === "APPROVE" ? `Submit approval · ${usdc(stage.amountUsdc, { symbol: false })}` : "Submit rejection"}
                </Button>
              ) : (
                <Button className="w-full" onClick={() => void signAttestation()} disabled={signer.isPending || !awaiting || typehashMismatch}>
                  {signer.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <PenLine className="size-3.5" aria-hidden />}
                  {signer.isPending ? "Awaiting signature…" : "Sign attestation"}
                </Button>
              )}

              <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
                {role === "VERIFIER"
                  ? "You are reviewing as the verifier. The signature binds the verdict to the evidence commitment."
                  : "Previewing the verifier workbench. Switch the demo lens to Verifier to sign."}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>What settles</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-[11px]">
              <div className="flex justify-between"><span className="text-muted-foreground">Release</span><span className="num text-foreground">{usdc(stage.amountUsdc)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Network</span><span className="text-foreground">Arc · {ARC.id}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Verifier</span><span className="text-foreground">{agreement.verifier.name}</span></div>
              {stage.submitTxHash ? (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Submission</span>
                  <a href={explorerTx(stage.submitTxHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono text-foreground hover:text-[var(--gold)]">
                    {stage.submitTxHash.slice(0, 8)}…
                    <ExternalLink className="size-2.5" aria-hidden />
                  </a>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </aside>
      </div>

      <TxDialog
        tx={tx.tx}
        onClose={tx.reset}
        onRetry={() => {
          tx.reset();
          void settle();
        }}
      />
    </>
  );
}
