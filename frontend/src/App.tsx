import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { wagmiConfig } from "@/lib/chain/arc";
import { BRAND } from "@/lib/brand";
import { PersonaProvider } from "@/hooks/persona";
import { TooltipProvider } from "@/components/ui/misc";
import { AppShell } from "@/components/app-shell";
import { EventBridge } from "@/components/event-bridge";
const DashboardRoute = lazy(() => import("@/routes/dashboard"));
const AgreementRoute = lazy(() => import("@/routes/agreement"));
const StageRoute = lazy(() => import("@/routes/stage"));
const EvidenceUploadRoute = lazy(() => import("@/routes/evidence-upload"));
const VerifyRoute = lazy(() => import("@/routes/verify"));
const ChainStateRoute = lazy(() => import("@/routes/chain-state"));
const NewAgreementRoute = lazy(() => import("@/routes/new-agreement"));
const NotFoundRoute = lazy(() => import("@/routes/not-found"));

function RouteFallback() {
  return (
    <div className="flex items-center gap-2 py-24 text-[12px] text-muted-foreground">
      <span className="size-1.5 rounded-full bg-[var(--gold)] animate-dot" aria-hidden />
      Loading the console…
    </div>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 3_000 },
  },
});

export default function App() {
  useEffect(() => {
    document.title = `${BRAND.name} — ${BRAND.caption}`;
  }, []);

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PersonaProvider>
          <TooltipProvider>
            <BrowserRouter>
              <EventBridge />
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route element={<AppShell />}>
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
                    <Route path="*" element={<NotFoundRoute />} />
                  </Route>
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
