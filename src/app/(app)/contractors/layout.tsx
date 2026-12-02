import { ContractorDirectoryProvider } from "@/components/contractors/contractor-directory-controls";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { DomainMessages } from "@/i18n/domain-messages";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const member = await getActiveStudioMembership();
  return <DomainMessages scope="contractors">
    <ContractorDirectoryProvider key={member && `${member.studio_id}/${member.authenticatedUserId}`}>
      {children}
    </ContractorDirectoryProvider>
  </DomainMessages>;
}
