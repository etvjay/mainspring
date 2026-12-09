import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  CloudUpload,
  ExternalLink,
  FileCheck2,
  FileText,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { submitEvidenceTx } from "@/lib/chain/registry";
import type { Evidence } from "@/lib/api/types";
import { WALRUS, walrusBlob } from "@/config";
import { useAgreement, useWalrusClock } from "@/hooks/use-api";
import { useRegistryMeta } from "@/hooks/use-onchain";
import { useNow } from "@/hooks/use-countdown";
import { usePersona } from "@/hooks/persona";
import { epochExpiry, formatBytes, formatDate } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { EvidenceRow } from "@/components/evidence";
import { RoleChip } from "@/components/role-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Progress, Separator } from "@/components/ui/misc";
import { CardSkeleton, ErrorState } from "@/components/states";
import { cn } from "@/lib/utils";

/** Unix seconds for a blob's last readable epoch; kept out of render so nothing impure runs there. */
function expiryFromEpoch(expiryEpoch: number, currentEpoch: number) {
  const remaining = Math.max(1, expiryEpoch - currentEpoch);
  return Math.floor(Date.now() / 1000) + remaining * WALRUS.epochSeconds;
}

const MAX_BYTES = 25 * 1024 * 1024;

export default function EvidenceUploadRoute() {
  const { agreementId = "", stageId = "" } = useParams();
  const { role } = usePersona();
  const now = useNow(1000);
  const queryClient = useQueryClient();
  const detail = useAgreement(agreementId);
  const clock = useWalrusClock();
  const meta = useRegistryMeta();
  const [file, setFile] = useState<File | null>(null);
  const [epochs, setEpochs] = useState(14);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<Evidence | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const agreement = detail.data?.agreement;
  const stage = detail.data?.milestones.find((item) => item.id === stageId);
  const currentEpoch = clock.data?.currentEpoch ?? 0;
  const disputeTail = meta.data?.disputeTail ?? 0;
  const expiry = epochExpiry(currentEpoch + epochs, currentEpoch);
  const canUpload = role === "CONTRACTOR" && stage?.state === "OPEN";

  function pick(next: File | null) {
    setError(null);
    if (!next) return;
    if (next.size > MAX_BYTES) {
      setError(`${formatBytes(next.size)} is over the 25 MB sealed-envelope limit. Split the bundle and attach the parts separately.`);
      return;
    }
    setFile(next);
  }

  async function upload() {
    if (!file || !stage) return;
    setUploading(true);
    setError(null);
    setProgress(0);
    try {
      const result = await api.uploadEvidence(stage.id, {
        file,
        epochs,
        onProgress: (fraction) => setProgress(fraction),
      });
      if (api.mode === "http" && agreement) {
        // The registry rejects evidence that expires before the agreement ends
        // plus the dispute tail, so the console never submits the raw blob
        // deadline: it lifts it to the on-chain minimum.
        const floor = (agreement.endsAt ?? 0) + disputeTail + 86_400;
        const expiresAt = Math.max(result.evidenceExpiresAt ?? 0, expiryFromEpoch(result.evidence.expiryEpoch, currentEpoch), floor);
        await submitEvidenceTx({
          agreementId: agreement.id as `0x${string}`,
          stageId: stage.index,
          evidenceHash: result.evidence.evidenceCommitment,
          evidenceExpiresAt: expiresAt,
          account: agreement.contractor.address,
        });
      }
      setUploaded(result.evidence);
      setFile(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agreement", agreementId] }),
        queryClient.invalidateQueries({ queryKey: ["agreements"] }),
      ]);
      toast.success(
        api.mode === "http" ? "Evidence submitted on Arc and sealed on Walrus" : "Evidence sealed and published to Walrus",
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setUploading(false);
    }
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

  const tooShort = epochs < 10;
  const attachedEvidence = uploaded && !stage.evidence.some((item) => item.blobId === uploaded.blobId)
    ? [...stage.evidence, uploaded]
    : stage.evidence;

  return (
    <>
      <PageHeader
        breadcrumb={[
          { label: "Agreements", to: "/" },
          { label: agreement.code, to: `/agreements/${agreement.id}` },
          { label: stage.title, to: `/agreements/${agreement.id}/stages/${stage.id}` },
          { label: "Evidence" },
        ]}
        eyebrow="Contractor workbench"
        title="Attach sealed evidence"
        description="The file is encrypted in your browser with a Seal policy, uploaded to Walrus as ciphertext, and anchored on Arc as a commitment. No one — including this console — sees the plaintext."
        actions={
          <Button variant="ghost" size="sm" asChild>
            <Link to={`/agreements/${agreement.id}/stages/${stage.id}`}>
              <ArrowLeft className="size-3.5" aria-hidden />
              Stage
            </Link>
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--bg-elevated)] px-4 py-3">
        <span className="text-[11px] text-muted-foreground">Stage</span>
        <span className="text-[12.5px] font-medium text-foreground">{stage.title}</span>
        <Badge variant={stage.state === "OPEN" ? "gold" : "muted"}>{stage.state === "OPEN" ? "Open for evidence" : stage.state.toLowerCase()}</Badge>
        <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
          <RoleChip role="CONTRACTOR" />
          {agreement.contractor.name}
        </span>
      </div>

      {!canUpload ? (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-[rgba(240,180,76,0.25)] bg-[rgba(240,180,76,0.06)] p-3.5">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-[var(--gold)]" aria-hidden />
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {stage.state !== "OPEN"
              ? `This stage is ${stage.state.toLowerCase()}; evidence can only be attached while it is open.`
              : "Switch the demo lens to Contractor to attach evidence. The upload path is unchanged."}
          </p>
        </div>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>1 · Choose the deliverable</CardTitle>
              <p className="text-[11px] text-muted-foreground">PDF, ZIP, CSV or design exports. 25 MB per envelope.</p>
            </CardHeader>
            <CardContent>
              <div
                role="button"
                tabIndex={0}
                aria-label="Drop a file here or browse"
                onClick={() => inputRef.current?.click()}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  pick(event.dataTransfer.files[0] ?? null);
                }}
                className={cn(
                  "flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-10 text-center transition-colors",
                  dragging
                    ? "border-[rgba(240,180,76,0.6)] bg-[rgba(240,180,76,0.06)]"
                    : "border-[var(--line-strong)] bg-[var(--panel-inset)] hover:border-white/25 hover:bg-[rgba(8,18,14,0.03)]",
                )}
              >
                <div className="flex size-10 items-center justify-center rounded-full border border-[var(--line)] bg-[rgba(8,18,14,0.04)]">
                  <CloudUpload className="size-4 text-muted-foreground" aria-hidden />
                </div>
                <p className="mt-3 text-[12.5px] text-foreground">
                  {dragging ? "Release to seal" : "Drop the deliverable, or click to browse"}
                </p>
                <p className="mt-1 text-[10.5px] text-[var(--muted-2)]">Encrypted before it leaves this tab</p>
                <input
                  ref={inputRef}
                  type="file"
                  className="sr-only"
                  onChange={(event) => pick(event.target.files?.[0] ?? null)}
                  accept=".pdf,.zip,.csv,.fig,.png,.jpg,.jpeg,.md,.txt,.json"
                />
              </div>

              {file ? (
                <div className="mt-3 flex items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <div className="flex size-8 items-center justify-center rounded-md border border-[var(--line)] bg-[rgba(8,18,14,0.04)]">
                    <FileText className="size-3.5 text-muted-foreground" aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] text-foreground">{file.name}</p>
                    <p className="text-[10.5px] text-[var(--muted-2)]">
                      {formatBytes(file.size)} · {file.type || "binary"}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon-sm" aria-label="Remove file" onClick={() => setFile(null)}>
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </div>
              ) : null}

              {error ? (
                <div className="mt-3 flex items-start gap-2 rounded-lg border border-[rgba(255,112,112,0.25)] bg-[rgba(255,112,112,0.06)] p-3">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[#ff9494]" aria-hidden />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">{error}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between">
                <span>2 · Buy retention</span>
                <span className="font-mono text-[10px] font-normal text-[var(--muted-2)]">
                  {WALRUS.minEpochs}–{WALRUS.maxEpochs} epochs
                </span>
              </CardTitle>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                The Arc receipt does not expire. The ciphertext does. Retention is bought once, for the whole term.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {[7, 14, 30, 53].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setEpochs(preset)}
                    className={cn(
                      "cursor-pointer rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors",
                      epochs === preset
                        ? "border-[rgba(240,180,76,0.4)] bg-[rgba(240,180,76,0.1)] text-[#f0c37c]"
                        : "border-[var(--line-strong)] text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {preset === 53 ? "53 · max" : `${preset} epochs`}
                  </button>
                ))}
                <div className="ml-auto flex items-center gap-2">
                  <Input
                    type="number"
                    min={WALRUS.minEpochs}
                    max={WALRUS.maxEpochs}
                    value={epochs}
                    aria-label="Retention epochs"
                    onChange={(event) =>
                      setEpochs(Math.min(WALRUS.maxEpochs, Math.max(WALRUS.minEpochs, Number(event.target.value) || WALRUS.minEpochs)))
                    }
                    className="num h-8 w-20 text-right"
                  />
                  <span className="text-[10.5px] text-[var(--muted-2)]">epochs</span>
                </div>
              </div>
              <input
                type="range"
                min={WALRUS.minEpochs}
                max={WALRUS.maxEpochs}
                value={epochs}
                onChange={(event) => setEpochs(Number(event.target.value))}
                aria-label="Retention length in epochs"
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/10 accent-[var(--gold)]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] px-3 py-2.5">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Evidence survives until</p>
                  <p className="mt-0.5 text-[12.5px] text-foreground">{formatDate(expiry.expiresAt.toISOString())}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-[11px] text-foreground">epoch {currentEpoch + epochs}</p>
                  <p className="text-[10px] text-[var(--muted-2)]">now epoch {currentEpoch} · {WALRUS.epochLabel} epochs</p>
                </div>
              </div>
              {tooShort ? (
                <div className="flex items-start gap-2 rounded-lg border border-[rgba(255,112,112,0.25)] bg-[rgba(255,112,112,0.06)] p-3">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-[#ff9494]" aria-hidden />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Under ten epochs the blob can lapse before a dispute resolves. The on-chain receipt will still exist,
                    pointing at bytes nobody can fetch.
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>3 · Seal and publish</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                Uploading encrypts, publishes and returns the commitment the registry anchors.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {uploading ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1.5 text-muted-foreground">
                      <Loader2 className="size-3 animate-spin text-[var(--gold)]" aria-hidden />
                      {progress < 0.35 ? "Encrypting with the Seal policy…" : progress < 0.9 ? "Publishing ciphertext to Walrus…" : "Anchoring the commitment…"}
                    </span>
                    <span className="font-mono text-foreground">{Math.round(progress * 100)}%</span>
                  </div>
                  <Progress value={progress * 100} />
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={!file || uploading || !canUpload} onClick={() => void upload()}>
                  <Upload className="size-3.5" aria-hidden />
                  Upload sealed evidence
                </Button>
                <span className="text-[10.5px] text-[var(--muted-2)]">
                  {file ? `${formatBytes(file.size)} · ${epochs} epochs` : "Choose a file first"}
                </span>
              </div>

              {uploaded ? (
                <div className="space-y-3 rounded-lg border border-[rgba(69,214,160,0.25)] bg-[rgba(69,214,160,0.05)] p-3">
                  <div className="flex items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-[rgba(69,214,160,0.16)]">
                      <Check className="size-3 text-[var(--teal)]" aria-hidden />
                    </span>
                    <p className="text-[12px] text-foreground">Sealed, published and committed</p>
                  </div>
                  <EvidenceRow evidence={uploaded} currentEpoch={currentEpoch} now={now} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" asChild>
                      <Link to={`/agreements/${agreement.id}/stages/${stage.id}`}>
                        <FileCheck2 className="size-3.5" aria-hidden />
                        Go submit for review
                        <ArrowRight className="size-3" aria-hidden />
                      </Link>
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setUploaded(null)}>
                      Upload another
                    </Button>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2">
                <Lock className="size-3.5 text-[var(--violet)]" aria-hidden />
                What the chain sees
              </CardTitle>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                No filename, no plaintext, no key. Just a commitment and a deadline.
              </p>
            </CardHeader>
            <CardContent className="space-y-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Commitment</span>
                <span className="font-mono text-foreground">{uploaded ? `${uploaded.evidenceCommitment.slice(0, 8)}…` : "computed after sealing"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Expiry epoch</span>
                <span className="font-mono text-foreground">{currentEpoch + epochs}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Policy</span>
                <span className="font-mono text-foreground">{agreement.policy.version}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Blob owner</span>
                <span className="font-mono text-foreground">{agreement.contractor.name}</span>
              </div>
              <Separator />
              <div className="space-y-2">
                <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Pipeline</p>
                {[
                  { icon: KeyRound, title: "Seal", detail: "Client-side threshold encryption; the verifier's session key is the only way back in." },
                  { icon: Fingerprint, title: "Walrus", detail: `Ciphertext blob bought for ${epochs} epochs.` },
                  { icon: ShieldCheck, title: "Arc", detail: "Commitment and expiry recorded in the registry." },
                ].map((step) => (
                  <div key={step.title} className="flex items-start gap-2">
                    <step.icon className="mt-0.5 size-3 shrink-0 text-[var(--muted-2)]" aria-hidden />
                    <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                      <span className="text-foreground">{step.title}</span> · {step.detail}
                    </p>
                  </div>
                ))}
              </div>
              <Separator />
              <a
                href={uploaded ? walrusBlob(uploaded.blobId) : WALRUS.aggregatorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {WALRUS.aggregatorUrl.replace("https://", "")}
                <ExternalLink className="size-2.5" aria-hidden />
              </a>
            </CardContent>
          </Card>

          {attachedEvidence.length ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle>Already attached</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {attachedEvidence.map((item) => (
                  <div key={item.blobId} className="rounded-md border border-[var(--line)] bg-[var(--panel-inset)] p-2.5">
                    <p className="truncate text-[11px] text-foreground">{item.fileName}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-[var(--muted-2)]">epoch {item.expiryEpoch} · {formatBytes(item.sizeBytes)}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>
    </>
  );
}
