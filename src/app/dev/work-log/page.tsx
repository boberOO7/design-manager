import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { previewGroups } from "./previews";

export default async function WorkLogPreviewsPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  const t = await getTranslations("WorkLog");

  return <main className="mx-auto max-w-2xl px-5 py-10 text-[var(--ui-text)]">
    <h1 className="mb-4 text-2xl font-semibold">{t("title")} · {t("designPreviews")}</h1>
    {previewGroups.map(group => <section key={group.label} lang="uk" className="mt-6">
      <h2 className="mb-1 text-sm font-medium text-[var(--ui-text-secondary)]">{group.label}</h2>
      <ul className="divide-y divide-[var(--ui-border)]">
        {group.items.map(({ file, label }) => <li key={file}>
          <a href={`/dev/work-log/${file}`} className="block rounded-sm py-3 underline-offset-4 hover:underline focus-visible:underline">{label}</a>
        </li>)}
      </ul>
    </section>)}
  </main>;
}
