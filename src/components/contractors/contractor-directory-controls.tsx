"use client";

import { createContext, useContext, useReducer, type ReactNode } from "react";
import type { ContractorDirectoryFilters, ContractorDirectorySort } from "@/lib/contractor-subcategory-presentation";

type DirectoryView = Required<Omit<ContractorDirectoryFilters, "locale">> & { sort: ContractorDirectorySort };

export const defaultContractorView: DirectoryView = {
  query: "", country: "", kind: "", city: "", segment: "", tag: "", blacklist: "",
  categoryId: "", subcategoryId: "", status: "", recommendedOnly: false,
  source: "", resource: "", project: "", rating: "",
  sort: { column: "name", direction: "asc" },
};

export const contractorDirectoryPageSizes = [25, 50, 100] as const;
type PageSize = typeof contractorDirectoryPageSizes[number];
type Pagination = { page: number; pageSize: PageSize };
type DirectoryState = { view: DirectoryView; pagination: Pagination };
type DirectoryChange = Partial<DirectoryView> | { page: number } | { pageSize: PageSize };

// Preserve the catalogue view while moving between its list and profiles.
const DirectoryContext = createContext<readonly [DirectoryView, (change: DirectoryChange) => void, Pagination] | null>(null);

export function ContractorDirectoryProvider({ children }: { children: ReactNode }) {
  const [{ view, pagination }, changeView] = useReducer((state: DirectoryState, change: DirectoryChange): DirectoryState => {
    if ("page" in change) return { ...state, pagination: { ...state.pagination, page: change.page } };
    if ("pageSize" in change) return { ...state, pagination: { page: 1, pageSize: change.pageSize } };
    return { view: { ...state.view, ...change }, pagination: { ...state.pagination, page: 1 } };
  }, { view: defaultContractorView, pagination: { page: 1, pageSize: contractorDirectoryPageSizes[0] } });
  return <DirectoryContext.Provider value={[view, changeView, pagination]}>{children}</DirectoryContext.Provider>;
}

export function useContractorDirectoryControls() {
  const controls = useContext(DirectoryContext);
  if (!controls) throw new Error("Missing contractor directory provider");
  return controls;
}
