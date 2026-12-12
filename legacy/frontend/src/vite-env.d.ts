/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_MODE?: "mock" | "http";
  readonly VITE_API_BASE?: string;
  readonly VITE_API_TOKEN?: string;
  readonly VITE_DEMO_CLIENT_KEY?: string;
  readonly VITE_DEMO_CLIENT_ADDRESS?: string;
  readonly VITE_DEMO_CONTRACTOR_KEY?: string;
  readonly VITE_DEMO_CONTRACTOR_ADDRESS?: string;
  readonly VITE_DEMO_VERIFIER_KEY?: string;
  readonly VITE_DEMO_VERIFIER_ADDRESS?: string;
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_ARC_REGISTRY_ADDRESS?: string;
  readonly VITE_SIMULATE_TX?: string;
}
