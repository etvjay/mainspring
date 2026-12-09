import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, FilePlus2, Loader2, Plus, Sparkles, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { isAddress } from "viem";
import { api } from "@/lib/api";
import type { Hex } from "@/lib/api/types";
import { WALRUS } from "@/config";
import { usePersona } from "@/hooks/persona";
import { usdc } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Avatar, RoleChip } from "@/components/role-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

type DraftStage = { key: string; title: string; description: string; amount: string };

const EXAMPLE = {
  title: "Halcyon — bridge adapter audit",
  description:
    "Two-phase review of the Halcyon bridge adapter: interface and threat model first, then a full audit with fix verification. Evidence is sealed to the verifier; escrow releases per verified stage.",
  contractor: { name: "Northwind Security", address: "0x71aB5C93f0D2e7B84A6c1E9d3F508cA2b7D46e21" },
  verifier: { name: "Signal Council", address: "0x8eF2d6B9a4C17e05F3b8D2a6E9c4017b5A3d8f62" },
  milestones: [
    { title: "Threat model & interface review", amount: "6500", description: "Signed scope, trust boundaries and a findings register." },
    { title: "Audit & fix verification", amount: "9000", description: "Full review with severity-ranked findings and re-review of fixes." },
  ],
};

export default function NewAgreementRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { role } = usePersona();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [contractorName, setContractorName] = useState("");
  // In live mode the protocol service assigns the demo actor set, so the form
  // starts with those addresses rather than asking for ones it would ignore.
  const [contractorAddress, setContractorAddress] = useState(
    api.mode === "http" ? ((import.meta.env.VITE_DEMO_CONTRACTOR_ADDRESS as string) ?? "") : "",
  );
  const [verifierName, setVerifierName] = useState("");
  const [verifierAddress, setVerifierAddress] = useState(
    api.mode === "http" ? ((import.meta.env.VITE_DEMO_VERIFIER_ADDRESS as string) ?? "") : "",
  );
  const [epochs, setEpochs] = useState(WALRUS.minEpochs + 9);
  const [stages, setStages] = useState<DraftStage[]>([
    { key: crypto.randomUUID(), title: "", description: "", amount: "" },
  ]);
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);

  const total = stages.reduce((sum, stage) => sum + Number(stage.amount || 0), 0);
  const errors = useMemo(() => {
    const next: Record<string, string> = {};
    if (title.trim().length < 4) next.title = "Give the agreement a name of at least four characters.";
    if (description.trim().length < 20) next.description = "Describe the work in a sentence or two.";
    if (!contractorName.trim()) next.contractorName = "Name the contractor.";
    if (!isAddress(contractorAddress)) next.contractorAddress = "Enter the contractor's 0x address.";
    if (!verifierName.trim()) next.verifierName = "Name the verifier.";
    if (!isAddress(verifierAddress)) next.verifierAddress = "Enter the verifier's 0x address.";
    stages.forEach((stage, index) => {
      if (!stage.title.trim()) next[`m${index}.title`] = "Every stage needs a title.";
      if (!(Number(stage.amount) > 0)) next[`m${index}.amount`] = "Set an amount above zero.";
    });
    if (total <= 0) next.total = "The agreement needs value.";
    return next;
  }, [title, description, contractorName, contractorAddress, verifierName, verifierAddress, stages, total]);
  const valid = Object.keys(errors).length === 0;

  function updateStage(key: string, patch: Partial<DraftStage>) {
    setStages((current) => current.map((stage) => (stage.key === key ? { ...stage, ...patch } : stage)));
  }

  async function create() {
    setSubmitted(true);
    if (!valid) {
      toast.error("Some fields still need attention");
      return;
    }
    setPending(true);
    try {
      const agreement = await api.createAgreement({
        title: title.trim(),
        description: description.trim(),
        contractor: { name: contractorName.trim(), address: contractorAddress as Hex },
        verifier: { name: verifierName.trim(), address: verifierAddress as Hex },
        milestones: stages.map((stage) => ({
          title: stage.title.trim(),
          description: stage.description.trim() || "Deliverable defined in the agreement scope.",
          amountUsdc: Number(stage.amount).toFixed(2),
        })),
        evidenceEpochs: epochs,
      });
      await queryClient.invalidateQueries({ queryKey: ["agreements"] });
      toast.success("Draft created", { description: "Counter-sign, then fund escrow in USDC." });
      navigate(`/app/agreements/${agreement.id}`);
    } catch (error) {
      toast.error("Could not create the draft", { description: (error as Error).message });
    } finally {
      setPending(false);
    }
  }

  function loadExample() {
    setTitle(EXAMPLE.title);
    setDescription(EXAMPLE.description);
    setContractorName(EXAMPLE.contractor.name);
    if (api.mode === "mock") setContractorAddress(EXAMPLE.contractor.address);
    setVerifierName(EXAMPLE.verifier.name);
    if (api.mode === "mock") setVerifierAddress(EXAMPLE.verifier.address);
    setStages(EXAMPLE.milestones.map((stage) => ({ ...stage, key: crypto.randomUUID() })));
    toast.success("Example scope loaded");
  }

  function fieldError(key: string) {
    return submitted ? errors[key] : undefined;
  }

  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "Agreements", to: "/" }, { label: "New" }]}
        eyebrow="Client workbench · milestone agreements"
        title="Draft an agreement"
        description="Define the stages and what each releases. The contractor countersigns, escrow is funded in USDC, and every release waits on a verifier attestation."
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={loadExample}>
              <Sparkles className="size-3.5" aria-hidden />
              Load example
            </Button>
            <Button variant="secondary" size="sm" asChild>
              <Link to="/">
                <ArrowLeft className="size-3.5" aria-hidden />
                Book
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Scope</CardTitle>
              <p className="text-[11px] text-muted-foreground">What is being delivered, in plain language.</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="title">Agreement title</Label>
                  <span className="text-[10px] text-[var(--muted-2)]">required</span>
                </div>
                <Input
                  id="title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Aurora DEX — pre-launch security audit"
                  className="mt-1.5"
                  aria-invalid={Boolean(fieldError("title"))}
                  aria-describedby={fieldError("title") ? "title-error" : undefined}
                />
                {fieldError("title") ? <p id="title-error" className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("title")}</p> : null}
              </div>
              <div>
                <Label htmlFor="description">Scope</Label>
                <Textarea
                  id="description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Phases, deliverables and what counts as done."
                  className="mt-1.5"
                  aria-invalid={Boolean(fieldError("description"))}
                  aria-describedby={fieldError("description") ? "desc-error" : undefined}
                />
                {fieldError("description") ? <p id="desc-error" className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("description")}</p> : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <Users className="size-3.5 text-muted-foreground" aria-hidden />
                Parties
              </CardTitle>
              <p className="text-[11px] text-muted-foreground">
                The verifier is the only identity that can decrypt evidence. One verifier per agreement.
              </p>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-3 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                <div className="flex items-center justify-between">
                  <RoleChip role="CONTRACTOR" />
                  <Avatar name={contractorName || "Contractor"} role="CONTRACTOR" />
                </div>
                <div>
                  <Label htmlFor="contractor-name">Contractor name</Label>
                  <Input id="contractor-name" value={contractorName} onChange={(event) => setContractorName(event.target.value)} placeholder="Northwind Security" className="mt-1.5" />
                  {fieldError("contractorName") ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("contractorName")}</p> : null}
                </div>
                <div>
                  <Label htmlFor="contractor-address">Arc address</Label>
                  <Input id="contractor-address" value={contractorAddress} onChange={(event) => setContractorAddress(event.target.value)} placeholder="0x…" className="mt-1.5 font-mono text-[11.5px]" />
                  {fieldError("contractorAddress") ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("contractorAddress")}</p> : null}
                </div>
              </div>
              <div className="space-y-3 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                <div className="flex items-center justify-between">
                  <RoleChip role="VERIFIER" />
                  <Avatar name={verifierName || "Verifier"} role="VERIFIER" />
                </div>
                <div>
                  <Label htmlFor="verifier-name">Verifier name</Label>
                  <Input id="verifier-name" value={verifierName} onChange={(event) => setVerifierName(event.target.value)} placeholder="Halcyon Attestations" className="mt-1.5" />
                  {fieldError("verifierName") ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("verifierName")}</p> : null}
                </div>
                <div>
                  <Label htmlFor="verifier-address">Arc address</Label>
                  <Input id="verifier-address" value={verifierAddress} onChange={(event) => setVerifierAddress(event.target.value)} placeholder="0x…" className="mt-1.5 font-mono text-[11.5px]" />
                  {fieldError("verifierAddress") ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError("verifierAddress")}</p> : null}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between pb-3">
              <div>
                <CardTitle>Stages</CardTitle>
                <p className="mt-0.5 text-[11px] text-muted-foreground">Whatever the agreement needs: one invoice stage, or many. Each releases its own USDC.</p>
              </div>
              <Badge variant="muted">{stages.length}</Badge>
            </CardHeader>
            <CardContent className="space-y-3">
              {stages.map((stage, index) => (
                <div key={stage.key} className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-[var(--muted-2)]">Stage {String(index + 1).padStart(2, "0")}</span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove stage ${index + 1}`}
                      disabled={stages.length === 1}
                      onClick={() => setStages((current) => current.filter((item) => item.key !== stage.key))}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                  <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
                    <div>
                      <Label htmlFor={`m-title-${stage.key}`}>Title</Label>
                      <Input
                        id={`m-title-${stage.key}`}
                        value={stage.title}
                        onChange={(event) => updateStage(stage.key, { title: event.target.value })}
                        placeholder="Threat model & scope lock"
                        className="mt-1.5"
                      />
                      {fieldError(`m${index}.title`) ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError(`m${index}.title`)}</p> : null}
                    </div>
                    <div>
                      <Label htmlFor={`m-amount-${stage.key}`}>Amount (USDC)</Label>
                      <Input
                        id={`m-amount-${stage.key}`}
                        type="number"
                        min="0"
                        step="0.01"
                        value={stage.amount}
                        onChange={(event) => updateStage(stage.key, { amount: event.target.value })}
                        placeholder="8000"
                        className="num mt-1.5"
                      />
                      {fieldError(`m${index}.amount`) ? <p className="mt-1 text-[10.5px] text-[#a02a22]">{fieldError(`m${index}.amount`)}</p> : null}
                    </div>
                  </div>
                  <Input
                    value={stage.description}
                    onChange={(event) => updateStage(stage.key, { description: event.target.value })}
                    placeholder="What evidence will prove this is done?"
                    className="mt-2 text-[12px]"
                    aria-label={`Stage ${index + 1} evidence definition`}
                  />
                </div>
              ))}
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  setStages((current) => [
                    ...current,
                    { key: crypto.randomUUID(), title: "", description: "", amount: "" },
                  ])
                }
              >
                <Plus className="size-3.5" aria-hidden />
                Add stage
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Evidence retention</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                Defaults for every upload under this agreement. The term is capped at {WALRUS.maxEpochs} epochs.
              </p>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Input
                type="number"
                min={WALRUS.minEpochs}
                max={WALRUS.maxEpochs}
                value={epochs}
                onChange={(event) => setEpochs(Math.min(WALRUS.maxEpochs, Math.max(WALRUS.minEpochs, Number(event.target.value) || WALRUS.minEpochs)))}
                className="num w-24"
                aria-label="Default retention epochs"
              />
              <span className="text-[11px] text-muted-foreground">
                epochs · roughly {Math.round((epochs * WALRUS.epochSeconds) / 86_400)} days on testnet
              </span>
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Draft summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Total escrow</p>
                <p className="num mt-1 text-[22px] text-foreground">{usdc(total, { symbol: false })}</p>
                <p className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">USDC</p>
              </div>
              <Separator />
              <ul className="space-y-1.5">
                {stages.map((stage, index) => (
                  <li key={stage.key} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="truncate text-muted-foreground">
                      <span className="font-mono text-[10px] text-[var(--muted-2)]">{String(index + 1).padStart(2, "0")}</span>{" "}
                      {stage.title || "Untitled stage"}
                    </span>
                    <span className="num text-foreground">{usdc(stage.amount || 0, { symbol: false })}</span>
                  </li>
                ))}
              </ul>
              <Separator />
              <div className="space-y-1.5 text-[11px]">
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">Contractor</span><span className="truncate text-foreground">{contractorName || "—"}</span></div>
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">Verifier</span><span className="truncate text-foreground">{verifierName || "—"}</span></div>
                <div className="flex justify-between gap-2"><span className="text-muted-foreground">Evidence</span><span className="text-foreground">{epochs} epochs</span></div>
              </div>
              <Button className="w-full" onClick={() => void create()} disabled={pending}>
                {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <FilePlus2 className="size-3.5" aria-hidden />}
                {pending ? "Creating draft…" : "Create draft"}
              </Button>
              {submitted && !valid ? (
                <p className="text-[10.5px] leading-relaxed text-[#a02a22]">{Object.values(errors)[0]}</p>
              ) : (
                <p className="text-[10px] leading-relaxed text-[var(--muted-2)]">
                  Creating a draft is offchain. Counter-signing and funding are registry transactions.
                </p>
              )}
            </CardContent>
          </Card>

          <Card className="border-[rgba(183,156,255,0.2)] bg-[rgba(183,156,255,0.04)]">
            <CardContent className="p-4">
              <p className="flex items-center gap-1.5 text-[11px] text-[var(--violet)]">
                <Check className="size-3" aria-hidden />
                Verifier gate
              </p>
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
                The Seal policy enumerates the verifier's Sui identity. Because the policy cannot read Arc state, the same
                verifier is mirrored on Sui when the draft is signed.
              </p>
            </CardContent>
          </Card>

          {role !== "CLIENT" ? (
            <p className="px-1 text-[10.5px] leading-relaxed text-[var(--muted-2)]">
              You are drafting with the {role.toLowerCase()} lens. Drafting is a client action; switch the lens to Client to
              match the signing key.
            </p>
          ) : null}
        </aside>
      </div>

      <div className={cn("mt-6 rounded-xl border border-[var(--line)] px-4 py-3", submitted && !valid ? "border-[rgba(255,112,112,0.25)]" : "")}>
        <p className="text-[10.5px] text-[var(--muted-2)]">
          Drafting does not move funds. Signatures and the first escrow deposit are separate registry transactions, both
          signed by the party's own wallet.
        </p>
      </div>
    </>
  );
}
