import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ApiError, type AgreementEvent, type StreamStatus } from "@/lib/api/types";

export const queryKeys = {
  agreements: ["agreements"] as const,
  agreement: (id: string) => ["agreement", id] as const,
  events: (agreementId?: string) => ["events", agreementId ?? "all"] as const,
  clock: ["walrus-clock"] as const,
  attestation: (eventId: string) => ["attestation", eventId] as const,
};

export function useAgreements() {
  return useQuery({ queryKey: queryKeys.agreements, queryFn: () => api.listAgreements(), staleTime: 10_000 });
}

export function useAgreement(id?: string) {
  return useQuery({
    queryKey: queryKeys.agreement(id ?? ""),
    queryFn: () => api.getAgreement(id!),
    enabled: Boolean(id),
    staleTime: 5_000,
  });
}

export function useWalrusClock() {
  return useQuery({ queryKey: queryKeys.clock, queryFn: () => api.getWalrusClock(), staleTime: Infinity });
}

export function useAttestation(eventId?: string | null) {
  return useQuery({
    queryKey: queryKeys.attestation(eventId ?? ""),
    queryFn: () => api.getAttestation(eventId!),
    enabled: Boolean(eventId),
  });
}

export function useEventFeed(agreementId?: string) {
  const seeded = useQuery({
    queryKey: queryKeys.events(agreementId),
    queryFn: () => api.listEvents(agreementId),
    staleTime: 5_000,
  });
  const [live, setLive] = useState<AgreementEvent[]>([]);
  const [status, setStatus] = useState<StreamStatus>("connecting");

  useEffect(() => {
    const unsubscribe = api.streamEvents(
      (event) => {
        if (agreementId && event.agreementId !== agreementId) return;
        setLive((current) => (current.some((e) => e.id === event.id) ? current : [event, ...current]));
      },
      setStatus,
    );
    return unsubscribe;
  }, [agreementId]);

  const scopedLive = agreementId ? live.filter((event) => event.agreementId === agreementId) : live;
  const merged = [...scopedLive, ...(seeded.data ?? []).filter((e) => !scopedLive.some((l) => l.id === e.id))];
  merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    events: merged,
    status,
    isLoading: seeded.isLoading,
    error: seeded.error as ApiError | null,
    refetch: seeded.refetch,
  };
}

/** Invalidate cached agreement reads whenever the SSE stream delivers an event. */
export function useEventBridge() {
  const queryClient = useQueryClient();
  const unsub = useRef<(() => void) | null>(null);
  useEffect(() => {
    unsub.current = api.streamEvents(() => {
      void queryClient.invalidateQueries({ queryKey: ["agreements"] });
      void queryClient.invalidateQueries({ queryKey: ["agreement"] });
      void queryClient.invalidateQueries({ queryKey: ["events"] });
    });
    return () => unsub.current?.();
  }, [queryClient]);
}
