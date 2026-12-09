import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Role } from "@/lib/api/types";

const STORAGE_KEY = "reactive.persona";

const PersonaContext = createContext<{
  role: Role;
  setRole: (role: Role) => void;
} | null>(null);

export function PersonaProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<Role>(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "CLIENT" || stored === "CONTRACTOR" || stored === "VERIFIER" ? stored : "CLIENT";
  });
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, role);
  }, [role]);
  const value = useMemo(() => ({ role, setRole }), [role]);
  return <PersonaContext.Provider value={value}>{children}</PersonaContext.Provider>;
}

export function usePersona() {
  const context = useContext(PersonaContext);
  if (!context) throw new Error("usePersona must be used inside PersonaProvider");
  return context;
}
