import { Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { wagmiConfig } from "@/lib/chain/arc";
import { BRAND } from "@/lib/brand";
import { PersonaProvider } from "@/hooks/persona";
import { TooltipProvider } from "@/components/ui/misc";
import { AppShell } from "@/components/app-shell";
import LandingRoute from "@/routes/landing";
import { EventBridge } from "@/components/event-bridge";
import DashboardRoute from "@/routes/dashboard";
import AgreementRoute from "@/routes/agreement";
import StageRoute from "@/routes/stage";
import EvidenceUploadRoute from "@/routes/evidence-upload";
import VerifyRoute from "@/routes/verify";
import ChainStateRoute from "@/routes/chain-state";
import NewAgreementRoute from "@/routes/new-agreement";
import ReviewersRoute from "@/routes/reviewers";
import NotFoundRoute from "@/routes/not-found";

function RouteFallback() {
  return (
    <div className="flex items-center gap-2 py-24 text-[12px] text-muted-foreground">
      <span className="size-1.5 rounded-full bg-[var(--gold)] animate-dot" aria-hidden />
      Loading the console…
    </div>
  );
}

/**
 * Where the app is mounted. The build knows its base; when a subpath deployment
 * ships without VITE_BASE (assets then break, but routing should not), fall back
 * to the directory the document was loaded from.
 */
const APP_ROOTS = new Set(["app", "agreements", "chain", "reviewers"]);

function routerBasename() {
  const configured = import.meta.env.BASE_URL;
  if (configured && configured !== "/") return configured.replace(/\/$/, "");
  const [first = ""] = window.location.pathname.split("/").filter(Boolean);
  // A subpath deployment (project site) with no VITE_BASE: the first segment is
  // the mount point, unless it is one of the app's own routes.
  return first && !APP_ROOTS.has(first) ? `/${first}` : "/";
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 3_000 },
  },
});

/** Old console URLs keep their tail, so a shared stage link still opens that stage. */
function LegacyRedirect({ prefix }: { prefix: string }) {
  const { pathname, search } = useLocation();
  const tail = pathname.replace(new RegExp(`^/${prefix}`), "");
  return <Navigate to={`/app/${prefix}${tail}${search}`} replace />;
}

export default function App() {
  useEffect(() => {
    document.title = `${BRAND.name} — ${BRAND.caption}`;
  }, []);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PersonaProvider>
          <TooltipProvider>
            <BrowserRouter basename={routerBasename()}>
              <EventBridge />
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/" element={<LandingRoute />} />
                  <Route path="/app" element={<AppShell />}>
                    <Route index element={<DashboardRoute />} />
                    <Route path="agreements/new" element={<NewAgreementRoute />} />
                    <Route path="agreements/:agreementId" element={<AgreementRoute />} />
                    <Route path="agreements/:agreementId/stages/:stageId" element={<StageRoute />} />
                    <Route
                      path="agreements/:agreementId/stages/:stageId/evidence"
                      element={<EvidenceUploadRoute />}
                    />
                    <Route
                      path="agreements/:agreementId/stages/:stageId/verify"
                      element={<VerifyRoute />}
                    />
                    <Route path="chain" element={<ChainStateRoute />} />
                    <Route path="reviewers" element={<ReviewersRoute />} />
                    <Route path="*" element={<NotFoundRoute />} />
                  </Route>
                  {/* Legacy paths from the console-only build keep working. */}
                  <Route path="/agreements/*" element={<LegacyRedirect prefix="agreements" />} />
                  <Route path="/chain" element={<Navigate to="/app/chain" replace />} />
                  <Route path="/reviewers" element={<Navigate to="/app/reviewers" replace />} />
                  <Route path="*" element={<Navigate to="/app" replace />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
            <Toaster
              theme="dark"
              position="bottom-right"
              toastOptions={{
                style: {
                  background: "#14171f",
                  border: "1px solid rgba(255,255,255,0.12)",
                  color: "#eef1f7",
                  fontSize: "12.5px",
                },
              }}
            />
          </TooltipProvider>
        </PersonaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
