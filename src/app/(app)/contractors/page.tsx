import type { Metadata } from "next";
import { Suspense } from "react";
import { ContractorDirectory } from "@/components/contractors/contractor-directory";
import { ContractorLoadingRows } from "@/components/contractors/contractor-loading-rows";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getContractors } from "@/data/queries/contractors";
import { getTranslations } from "next-intl/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Contractors");
  return { title: t("metadata") };
}

export default async function ContractorsPage() {
  const t = await getTranslations("Contractors");
  return <div data-contractor-page className="w-full min-w-0 space-y-5">
    <PageHeader title={t("title")} />
    <Suspense fallback={<ContractorLoadingRows directory rows={8} />}>
      <ContractorDirectoryContent />
    </Suspense>
  </div>;
}

async function ContractorDirectoryContent() {
  const [{ categories, contractors, projects, error }, membership, adminMembership, t] = await Promise.all([getContractors(), getActiveStudioMembership(), getActiveStudioAdmin(), getTranslations("Contractors")]);
  return error ? <EmptyState title={t("errors.loadTitle")} description={t("errors.loadDescription")} />
    : <ContractorDirectory categories={categories} contractors={contractors} projects={projects} canEdit={Boolean(membership)} isAdmin={Boolean(adminMembership)} />;
}
