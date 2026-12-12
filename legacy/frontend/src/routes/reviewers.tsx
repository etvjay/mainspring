import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, FileKey, Radio, ShieldCheck } from "lucide-react";
import { BRAND } from "@/lib/brand";
import { ARC, REGISTRY_ADDRESS } from "@/config";
import { useAgreements, useEventFeed } from "@/hooks/use-api";
import { useRegistryMeta } from "@/hooks/use-onchain";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import { shortAddress } from "@/lib/format";

const PRIMITIVES = [
  {
    icon: FileKey,
    title: "Private agreements",
    body: "A payer and a contractor register terms on Arc: stages, amounts, an end date and a policy hash. Nothing about the work itself is public — only the commitment.",
  },
  {
    icon: ShieldCheck,
    title: "Sealed evidence",
    body: "Deliverables are encrypted with Seal and written to Walrus. Arc carries the commitment and the expiry; the blob id is recorded by the indexer beside them, so the receipt and the ciphertext can be matched without the payload ever touching the chain.",
  },
  {
    icon: Radio,
    title: "Attested events",
    body: "The verifier signs one EIP-712 attestation per stage. The registry checks the signature against the verifier it stored at registration, then pays from escrow in the same transaction.",
  },
];

export default function ReviewersRoute() {
  const agreements = useAgreements();
  const meta = useRegistryMeta();
  const feed = useEventFeed();

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="For reviewers"
        title={`${BRAND.name} settles work on Arc and keeps it private on Walrus`}
        description="Three primitives, one flow: register terms, seal the work, attest the stage. Every payment below is an on-chain event you can open in the explorer."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/app/chain">
                Live registry state <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </Button>
            <Button asChild>
              <Link to="/app/agreements/new">
                Draft an agreement <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        {PRIMITIVES.map((item) => (
          <Card key={item.title}>
            <CardHeader className="flex-row items-center gap-3 space-y-0">
              <span className="flex size-8 items-center justify-center rounded-lg border border-[var(--line)] bg-[rgba(8,18,14,0.04)]">
                <item.icon className="size-4 text-[var(--gold)]" aria-hidden />
              </span>
              <CardTitle>{item.title}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">{item.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>What is on chain right now</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <dl className="grid grid-cols-2 gap-3 text-[12px]">
              <div>
                <dt className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Agreements</dt>
                <dd className="mt-1 font-mono text-foreground">{agreements.data?.length ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Receipts</dt>
                <dd className="mt-1 font-mono text-foreground">{feed.events.length}</dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Attestation typehash</dt>
                <dd className="mt-1 font-mono text-[11px] break-all text-foreground">
                  {meta.data ? shortAddress(meta.data.attestationTypehash, 8) : "—"}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)]">Dispute tail</dt>
                <dd className="mt-1 font-mono text-foreground">{meta.data ? `${meta.data.disputeTail}s` : "—"}</dd>
              </div>
            </dl>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3">
              <p className="text-[10px] uppercase tracking-[0.16em] text-[var(--muted-2)]">Registry</p>
              <a
                href={`${ARC.explorerUrl}/address/${REGISTRY_ADDRESS}`}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1.5 break-all font-mono text-[11.5px] text-foreground hover:text-[var(--gold)]"
              >
                {REGISTRY_ADDRESS}
                <ArrowUpRight className="size-3" aria-hidden />
              </a>
              <p className="mt-1.5 text-[10.5px] text-muted-foreground">
                Arc testnet · chain {ARC.id} · USDC escrow · source-verified
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>How a stage moves</CardTitle>
            <span className="rounded-full border border-[var(--line)] px-2 py-0.5 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">4 states</span>
          </CardHeader>
          <CardContent className="space-y-3">
            <ol className="space-y-2.5 text-[12.5px] leading-relaxed text-muted-foreground">
              <li>
                <span className="font-mono text-[11px] text-foreground">1 · LOCKED</span> — registered and funded, not yet
                workable.
              </li>
              <li>
                <span className="font-mono text-[11px] text-foreground">2 · OPEN</span> — the contractor opened it; evidence
                can be submitted.
              </li>
              <li>
                <span className="font-mono text-[11px] text-foreground">3 · SUBMITTED</span> — the sealed manifest is
                committed; the verifier evaluates the policy against it.
              </li>
              <li>
                <span className="font-mono text-[11px] text-foreground">4 · PAID</span> — the verifier's signed attestation
                released escrow to the contractor.
              </li>
            </ol>
            <p className="rounded-lg border border-[var(--line)] bg-[rgba(8,18,14,0.03)] p-3 text-[11.5px] leading-relaxed text-muted-foreground">
              The verifier key is the only key that can move a stage from SUBMITTED to PAID. A party signing that
              attestation reverts on chain — that separation is the point of the protocol, not an implementation detail.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Source and deployment</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-[12.5px] text-foreground">Console</p>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              React + TypeScript + Vite on the wagmi/viem Arc stack. Non-custodial — the browser signs with the party's own
              key. This public build drafts agreements and reads the registry; every step that moves money needs a
              party's own signature, which the service never holds.
            </p>
          </div>
          <div className="space-y-1.5">
            <p className="text-[12.5px] text-foreground">Evidence durability</p>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              Every submission commits to an evidence hash and an expiry epoch on chain, so the receipt outlives the
              ciphertext: a lapsed blob is a visible, attributable gap rather than a silent one. The blob id itself is
              recorded by the indexer against that commitment — the registry never sees it, any more than it sees a
              filename or the bytes.
            </p>
            <p className="pt-2 text-[12.5px] text-foreground">Protocol repository</p>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              Contracts, the attestation service and the integration tests are published separately by the protocol crew;
              the registry address above is the deployed, source-verified build this console talks to.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
