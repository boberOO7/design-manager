"use client";

import dynamic from "next/dynamic";

export const LazyContractorFormDialog = dynamic(() => import("./contractor-form").then(module => module.ContractorFormDialog));
