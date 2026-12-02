"use client";

import { createContext, useContext, useReducer, type ReactNode } from "react";
import type { ContractorDirectoryFilters, ContractorDirectorySort } from "@/lib/contractor-subcategory-presentation";

type DirectoryView = Required<Omit<ContractorDirectoryFilters, "locale">> & { sort: ContractorDirectorySort };

export const defaultContractorView: DirectoryView = {
  query: "", country: "", kind: "", city: "", segment: "", tag: "", blacklist: "",
  categoryId: "", subcategoryId: "", status: "", recommendedOnly: false,
  sort: { column: "name", direction: "asc" },
};

// Preserve the catalogue view while moving between its list and profiles.
const DirectoryContext = createContext<readonly [DirectoryView, (patch: Partial<DirectoryView>) => void] | null>(null);

export function ContractorDirectoryProvider({ children }: { children: ReactNode }) {
  const controls = useReducer((view: DirectoryView, patch: Partial<DirectoryView>) => ({ ...view, ...patch }), defaultContractorView);
  return <DirectoryContext.Provider value={controls}>{children}</DirectoryContext.Provider>;
}

export function useContractorDirectoryControls() {
  const controls = useContext(DirectoryContext);
  if (!controls) throw new Error("Missing contractor directory provider");
  return controls;
}
