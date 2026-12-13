import { useTranslations } from "next-intl";
import { PageHeader } from "@/components/shared/page-header";
import { ProjectListToolbar } from "./project-list";
import { ProjectListBlueprint } from "./project-list-blueprint";

export { ProjectListBlueprint };

export function ProjectsBlueprint() {
  const t = useTranslations("Projects");
  return <div data-project-list-page="loading" className="space-y-6"><PageHeader title={t("title")} description={t("description")} /><ProjectListToolbar /><ProjectListBlueprint /></div>;
}
