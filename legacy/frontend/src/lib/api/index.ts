/**
 * The one file to swap. Components never import a mock directly: they use `api`
 * and the typed `ApiClient` surface. Set VITE_API_MODE=http in .env.local to run
 * against the protocol backend; the stub keeps the same shapes and states.
 */
import { API } from "@/config";
import { httpApi } from "./http";
import { mockApi } from "./mock/client";
import type { ApiClient } from "./types";

export const api: ApiClient = API.mode === "http" ? httpApi : mockApi;
export * from "./types";
