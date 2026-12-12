import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import {
  ArrowRight,
  CircleDollarSign,
  FilePlus2,
  Hourglass,
  ShieldCheck,
  Timer,
  Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Agreement, Milestone } from "@/lib/api/types";
import { awaitingValue, escrowHeld, settledValue } from "@/lib/portfolio";
import { useAgreements, useEventFeed, useWalrusClock, queryKeys } from "@/hooks/use-api";
import { useNow } from "@/hooks/use-countdown";
import { usePersona } from "@/hooks/persona";
import { evidenceAtRisk, nextAction, ROLE_LABEL } from "@/lib/domain";
import { usdc } from "@/lib/format";
import { retentionView } from "@/lib/retention";
import { PageHeader } from "@/components/page-header";
import { SystemStrip } from "@/components/system-strip";
import { KpiCard } from "@/components/kpi-card";
import { AgreementRow } from "@/components/agreement-row";
import { EventFeed } from "@/components/event-feed";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { CardSkeleton, EmptyState, ErrorState, RowSkeleton } from "@/components/states";
import { ExpiryCountdown } from "@/components/countdown";
import { CopyButton } from "@/components/copy-button";

type Filter = "all" | "active" | "review" | "draft";

export default function DashboardRoute() {
  const { role } = usePersona();
  const now = useNow(1000);
  const agreementsQuery = useAgreements();
  const clock = useWalrusClock();
  const feed = useEventFeed();
  const [filter, setFilter] = useState<Filter>("all");

  const details = useQueries({
    queries: (agreementsQuery.data ?? []).map((agreement) => ({
      queryKey: queryKeys.agreement(agreement.id),
      queryFn: () => api.getAgreement(agreement.id),
      staleTime: 5_000,
    })),
  });

  const rows = useMemo(() => {
    return (agreementsQuery.data ?? []).map((agreement: Agreement, index) => ({
      agreement,
      milestones: (details[index]?.data?.milestones ?? []) as Milestone[],
      detailLoading: details[index]?.isLoading ?? true,
    }));
  }, [agreementsQuery.data, details]);

  const allMilestones = rows.flatMap((row) => row.milestones);
  const held = escrowHeld(rows.map(({ agreement }) => agreement));
  const awaiting = allMilestones.filter((milestone) => milestone.state === "SUBMITTED");
  const awaitingTotal = awaitingValue(allMilestones);
  const settled = settledValue(rows.map(({ agreement }) => agreement));
  const currentEpoch = clock.data?.currentEpoch ?? 0;
  const atRisk = evidenceAtRisk(allMilestones, currentEpoch);
  const activeCount = rows.filter(({ agreement }) => agreement.state === "ACTIVE").length;

  const filtered = rows.filter(({ agreement, milestones }) => {
    if (filter === "active") return agreement.state === "ACTIVE";
    if (filter === "draft") return agreement.state === "DRAFT";
    if (filter === "review") return milestones.some((milestone) => milestone.state === "SUBMITTED");
    return true;
  });

  const myTurn = rows.find(
    ({ agreement, milestones }) => agreement.state === "ACTIVE" && nextAction(agreement, milestones).role === role,
  );
  const focus = myTurn ?? rows[0];
  const loading = agreementsQuery.isLoading;
  const errored = agreementsQuery.isError;

  return (
    <>
      <PageHeader
        eyebrow="First application · milestone agreements"
        title="Agreement book"
        description="Every stage, its sealed evidence and the value it releases — one book of record for a protocol that cannot see its own payloads."
        actions={
          <>
            <div className="hidden items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] px-3 py-1.5 lg:flex">
              <ShieldCheck className="size-3.5 text-[var(--violet)]" aria-hidden />
              <span className="text-[11px] text-muted-foreground">
                acting as <span className="text-foreground">{ROLE_LABEL[role].toLowerCase()}</span>
              </span>
            </div>
            <Button asChild size="sm" variant="secondary">
              <Link to="/app/agreements/new">
                <FilePlus2 className="size-3.5" aria-hidden />
                New agreement
              </Link>
            </Button>
          </>
        }
      />

      <SystemStrip status={feed.status} eventCount={feed.events.length} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {loading ? (
          Array.from({ length: 4 }).map((_, index) => <CardSkeleton key={index} />)
        ) : (
          <>
            <KpiCard
              emphasis
              label="Escrow held"
              value={usdc(held, { symbol: false })}
              sub={`${activeCount} active agreement${activeCount === 1 ? "" : "s"} · USDC on Arc`}
              icon={CircleDollarSign}
              tone="gold"
              footer={
                <div className="flex items-center justify-between text-[10px] text-[var(--muted-2)]">
                  <span>funded {usdc(rows.reduce((sum, { agreement }) => sum + Number(agreement.fundedUsdc), 0), { symbol: false })}</span>
                  <span className="font-mono">native gas token</span>
                </div>
              }
            />
            <KpiCard
              label="Stages in review"
              value={awaiting.length ? String(awaiting.length).padStart(2, "0") : "00"}
              sub={awaiting.length ? `${usdc(awaitingTotal)} held behind review` : "No stage is sitting with a verifier"}
              icon={Hourglass}
              tone="violet"
              footer={
                <div className="flex items-center justify-between text-[10px] text-[var(--muted-2)]">
                  <span>{awaiting.length ? "verifier signature pending" : "queue clear"}</span>
                  <span className="font-mono">EIP-712</span>
                </div>
              }
            />
            <KpiCard
              label="Evidence at risk"
              value={String(atRisk.length).padStart(2, "0")}
              sub="Sealed blobs within 7 epochs of expiry; the Arc receipt outlives the bytes."
              icon={Timer}
              tone={atRisk.length ? "danger" : "teal"}
              footer={
                <div className="flex items-center justify-between text-[10px] text-[var(--muted-2)]">
                  <span>current epoch {currentEpoch || "—"}</span>
                  <span className="font-mono">Walrus</span>
                </div>
              }
            />
            <KpiCard
              label="Released to date"
              value={usdc(settled, { symbol: false })}
              sub="Settled only after a verifier attestation — never on client approval."
              icon={Wallet}
              tone="teal"
              footer={
                <div className="flex items-center justify-between text-[10px] text-[var(--muted-2)]">
                  <span>{rows.reduce((sum, row) => sum + row.agreement.milestonesPaid, 0)} stages paid</span>
                  <span className="font-mono">USDC</span>
                </div>
              }
            />
          </>
        )}
      </div>

      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-labelledby="book-heading">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2 id="book-heading" className="text-[13px] font-semibold tracking-[-0.01em]">
                Book
              </h2>
              <span className="font-mono text-[10px] text-[var(--muted-2)]">{filtered.length}</span>
            </div>
            <div role="group" aria-label="Filter agreements" className="flex items-center gap-1">
              {(
                [
                  ["all", "All"],
                  ["active", "Active"],
                  ["review", "In review"],
                  ["draft", "Drafts"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value as Filter)}
                  className={
                    filter === value
                      ? "rounded-md bg-[var(--fg)] px-2.5 py-1 text-[11px] font-medium text-[var(--paper)]"
                      : "rounded-md px-2.5 py-1 text-[11px] text-muted-foreground hover:bg-[rgba(8,18,14,0.05)]"
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <RowSkeleton rows={4} />
          ) : errored ? (
            <ErrorState
              title="Could not load the agreement book"
              message={(agreementsQuery.error as Error)?.message}
              onRetry={() => agreementsQuery.refetch()}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              title={filter === "all" ? "No agreements yet" : "Nothing in this filter"}
              description={
                filter === "all"
                  ? "Draft the first agreement: stages, amounts, counterparties, then fund escrow in USDC."
                  : "Switch filters or draft a new agreement to fill this view."
              }
              action={
                <Button asChild size="sm">
                  <Link to="/app/agreements/new">
                    <FilePlus2 className="size-3.5" aria-hidden />
                    Draft an agreement
                  </Link>
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {filtered.map(({ agreement, milestones, detailLoading }) =>
                detailLoading ? (
                  <div key={agreement.id} className="rounded-xl border border-[var(--line)] p-4">
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-3 w-40" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                    <Skeleton className="mt-3 h-4 w-2/3" />
                    <Skeleton className="mt-3 h-1 w-full" />
                  </div>
                ) : (
                  <AgreementRow key={agreement.id} agreement={agreement} stages={milestones} role={role} now={now} />
                ),
              )}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-[var(--line)] px-4 py-3">
            <p className="text-[11px] text-muted-foreground">
              Next on your desk:{" "}
              <span className="text-foreground">
                {focus
                  ? `${nextAction(focus.agreement, focus.milestones).label} · ${focus.agreement.code}`
                  : "draft an agreement"}
              </span>
            </p>
            <Button asChild variant="ghost" size="sm">
              <Link to={focus ? `/app/agreements/${focus.agreement.id}` : "/app/agreements/new"}>
                Open
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </Button>
          </div>
        </section>

        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <EventFeed
              events={feed.events.slice(0, 7)}
              status={feed.status}
              isLoading={feed.isLoading}
              error={feed.error}
              onRetry={() => void feed.refetch()}
              now={now}
              signingParties={agreementsQuery.data?.flatMap((item) => [
                item.client.address,
                item.contractor.address,
                item.verifier.address,
              ])}
              className="max-h-[430px]"
            />
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span>Retention watch</span>
                <span className="font-mono text-[10px] font-normal text-[var(--muted-2)]">{atRisk.length} blobs</span>
              </CardTitle>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                Walrus keeps the ciphertext only until its end epoch. The registry still holds the commitment.
              </p>
            </CardHeader>
            <CardContent className="space-y-2">
              {clock.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : atRisk.length === 0 ? (
                <p className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-3 text-[11px] text-muted-foreground">
                  Every sealed blob has more than seven epochs of retention.
                </p>
              ) : (
                atRisk.slice(0, 4).map(({ stage, evidence }) => {
                  const retention = retentionView(evidence, currentEpoch, now);
                  return (
                    <div key={evidence.blobId} className="rounded-lg border border-[var(--line)] bg-[var(--panel-inset)] p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          to={`/app/agreements/${stage.agreementId}/stages/${stage.index}`}
                          className="truncate text-[11.5px] text-foreground transition-colors hover:text-[var(--gold)]"
                        >
                          {stage.title}
                        </Link>
                        {retention.expiresAt ? (
                          <ExpiryCountdown expiresAt={retention.expiresAt} now={now} showIcon={false} />
                        ) : (
                          <span className="font-mono text-[10px] text-[var(--muted-2)]">no registry expiry</span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1">
                        <span className="max-w-[200px] truncate font-mono text-[10px] text-[var(--muted-2)]">{evidence.blobId}</span>
                        <CopyButton value={evidence.blobId} label="Copy blobId" />
                        <span className="ml-auto font-mono text-[10px] text-[var(--muted-2)]">storage epoch {evidence.expiryEpoch}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}
