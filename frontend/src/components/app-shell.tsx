import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { Activity, BookOpen, FilePlus2, LayoutDashboard, Link2, Menu, ShieldCheck } from "lucide-react";
import { useAgreements } from "@/hooks/use-api";
import { usePersona } from "@/hooks/persona";
import { ARC, REGISTRY_ADDRESS, registryConfigured } from "@/config";
import { shortAddress } from "@/lib/format";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { Brand } from "@/components/brand";
import { WalletButton } from "@/components/wallet-button";
import { ChainBanner } from "@/components/chain-banner";
import { api } from "@/lib/api";
import { isPublicSandbox } from "@/lib/runtime-config";
import { PersonaSwitcher } from "@/components/persona-switcher";
import { AgreementStateBadge } from "@/components/state-badge";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/misc";

const NAV = [
  { to: "/app", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/app/agreements/new", label: "New agreement", icon: FilePlus2, end: false },
  { to: "/app/chain", label: "Chain state", icon: Link2, end: false },
  { to: "/app/reviewers", label: "For reviewers", icon: BookOpen, end: false },
];

function SandboxNotice() {
  const [sandbox, setSandbox] = useState(false);
  useEffect(() => {
    let live = true;
    void isPublicSandbox().then((value) => {
      if (live) setSandbox(value);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!sandbox) return null;
  return (
    <div className="border-b border-[var(--line)] bg-[var(--panel-inset)]">
      <p className="mx-auto w-full max-w-[1440px] px-5 py-2 text-[11px] text-muted-foreground lg:px-8">
        <span className="font-medium text-foreground">Public sandbox.</span> Drafting and registering run on Arc
        testnet with test USDC. This build holds a draft-only token, so signing, attestation and withdrawal run
        from the parties&apos; own wallets.
      </p>
    </div>
  );
}

function sectionTitle(pathname: string) {
  if (pathname === "/app" || pathname === "/app/") return "Agreements";
  if (pathname === "/app/chain") return "Chain state";
  if (pathname === "/app/reviewers") return "For reviewers";
  if (pathname === "/app/agreements/new") return "New agreement";
  if (pathname.includes("/evidence")) return "Evidence upload";
  if (pathname.includes("/verify")) return "Verifier review";
  if (pathname.startsWith("/app/agreements/")) return "Agreement";
  return BRAND.name;
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { data: agreements, isLoading } = useAgreements();
  const { role } = usePersona();
  const recent = (agreements ?? []).slice(0, 4);
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-5 pt-5">
        <Link to="/app" onClick={onNavigate} className="inline-flex rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-gold">
          <Brand />
        </Link>
      </div>

      <div className="px-4">
        <div className="mb-1.5 flex items-center justify-between px-1">
          <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-[var(--muted-2)]">Viewing as</span>
          <ShieldCheck className="size-3 text-[var(--muted-2)]" aria-hidden />
        </div>
        <PersonaSwitcher />
        <p className="mt-2 px-1 text-[10px] leading-relaxed text-[var(--muted-2)]">
          Demo lens. Your wallet stays the signing identity.
        </p>
        {api.mode === "mock" ? (
          <p
            className="mt-2 rounded-md border border-[rgba(224,169,74,0.4)] bg-[rgba(224,169,74,0.08)] px-2 py-1.5 text-[10px] leading-relaxed text-[#7a5008]"
            role="status"
          >
            Sample data: no protocol connection in this build. Every amount below is invented.
          </p>
        ) : null}
      </div>

      <nav className="mt-5 space-y-0.5 px-3" aria-label="Primary">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[12.5px] font-medium transition-colors",
                isActive
                  ? "bg-[rgba(8,18,14,0.06)] text-foreground shadow-[inset_0_0_0_1px_rgba(255,255,255,0.05)]"
                  : "text-muted-foreground hover:bg-[rgba(8,18,14,0.04)] hover:text-foreground",
              )
            }
          >
            {({ isActive }) => (
              <>
                <item.icon className={cn("size-4", isActive ? "text-[var(--gold)]" : "text-[var(--muted-2)]")} aria-hidden />
                {item.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <div className="mt-6 flex-1 overflow-y-auto px-3">
        <div className="mb-2 flex items-center justify-between px-2">
          <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-[var(--muted-2)]">Agreements</span>
          <Activity className="size-3 text-[var(--muted-2)]" aria-hidden />
        </div>
        {isLoading ? (
          <div className="space-y-2 px-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : (
          <ul className="space-y-0.5">
            {recent.map((agreement) => (
              <li key={agreement.id}>
                <Link
                  to={`/app/agreements/${agreement.id}`}
                  onClick={onNavigate}
                  className="flex flex-col gap-1 rounded-lg px-2 py-2 transition-colors hover:bg-[rgba(8,18,14,0.05)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[12px] text-foreground/90">{agreement.title}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-[var(--muted-2)]">{agreement.code}</span>
                    <AgreementStateBadge state={agreement.state} />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-[var(--line)] px-4 py-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-[var(--teal)]" aria-hidden />
            {ARC.name}
          </span>
          <span className="font-mono text-[10px] text-[var(--muted-2)]">{ARC.id}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-[10px] text-[var(--muted-2)]">Registry</span>
          {registryConfigured ? (
            <span className="font-mono text-[10px] text-muted-foreground">{shortAddress(REGISTRY_ADDRESS)}</span>
          ) : (
            <span className="text-[10px] text-[#7a5008]">not configured</span>
          )}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted-2)]">
          Viewing as <span className="text-foreground/70">{role.toLowerCase()}</span> · evidence sealed by policy
        </p>
      </div>
    </div>
  );
}

export function AppShell() {
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { role } = usePersona();

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[248px] border-r border-[var(--line)] bg-[var(--bg-elevated)] lg:block">
        <SidebarContent />
      </aside>

      <div className="lg:pl-[248px]">
        <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[rgba(244,246,243,0.88)] backdrop-blur-md">
          <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 lg:px-8">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                aria-label="Open navigation"
                onClick={() => setMobileOpen(true)}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-[var(--line)] text-muted-foreground lg:hidden"
              >
                <Menu className="size-4" aria-hidden />
              </button>
              <span className="text-[12.5px] font-medium text-foreground">{sectionTitle(pathname)}</span>
              <span className="hidden h-3.5 w-px bg-[var(--line-strong)] sm:block" aria-hidden />
              <span className="hidden font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted-2)] sm:block">
                {role.toLowerCase()} view
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-md border border-[var(--line)] px-2 py-1 text-[10px] text-muted-foreground md:inline-flex">
                <span className="size-1.5 rounded-full bg-[var(--teal)] animate-dot" aria-hidden />
                Arc testnet
              </span>
              <WalletButton />
            </div>
          </div>
        </header>

        <SandboxNotice />
        <ChainBanner />

        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
      </div>

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent className="max-w-[300px] p-0 sm:left-4 sm:top-4 sm:max-h-[92vh] sm:translate-x-0 sm:translate-y-0">
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          <SidebarContent onNavigate={() => setMobileOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}
