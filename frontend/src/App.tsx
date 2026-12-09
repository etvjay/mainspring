import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { wagmiConfig } from "@/lib/chain/arc";
import { PersonaProvider } from "@/hooks/persona";
import { TooltipProvider } from "@/components/ui/misc";
import { AppShell } from "@/components/app-shell";
import { EventBridge } from "@/components/event-bridge";
import DashboardRoute from "@/routes/dashboard";
import AgreementRoute from "@/routes/agreement";
import MilestoneRoute from "@/routes/milestone";
import EvidenceUploadRoute from "@/routes/evidence-upload";
import VerifyRoute from "@/routes/verify";
import ChainStateRoute from "@/routes/chain-state";
import NewAgreementRoute from "@/routes/new-agreement";
import NotFoundRoute from "@/routes/not-found";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 3_000 },
  },
});

export default function App() {
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PersonaProvider>
          <TooltipProvider>
            <BrowserRouter>
              <EventBridge />
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<DashboardRoute />} />
                  <Route path="agreements/new" element={<NewAgreementRoute />} />
                  <Route path="agreements/:agreementId" element={<AgreementRoute />} />
                  <Route path="agreements/:agreementId/milestones/:milestoneId" element={<MilestoneRoute />} />
                  <Route
                    path="agreements/:agreementId/milestones/:milestoneId/evidence"
                    element={<EvidenceUploadRoute />}
                  />
                  <Route
                    path="agreements/:agreementId/milestones/:milestoneId/verify"
                    element={<VerifyRoute />}
                  />
                  <Route path="chain" element={<ChainStateRoute />} />
                  <Route path="*" element={<NotFoundRoute />} />
                </Route>
              </Routes>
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
