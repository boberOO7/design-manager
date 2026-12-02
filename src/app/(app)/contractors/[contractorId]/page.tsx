import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ArrowLeft, CircleCheck, Clock, ExternalLink, Mail, MapPin, Phone, FolderClosed, Star } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { ContractorAdminActions, ContractorBlacklistBadge, ContractorRatingForm, ContractorReviewForm } from "@/components/contractors/contractor-feedback";
import { ContractorProjectLinks } from "@/components/contractors/contractor-project-links";
import { ContractorPrivateTerms, EditContractorProfile } from "@/components/contractors/contractor-profile-actions";
import { Button } from "@/components/ui/button";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getContractorCategories, getContractorRatingSummaries, getContractorRecord, getContractorReviews, getOwnContractorRating, getPrivateContractorTerms, getProjectsForContractor } from "@/data/queries/contractors";
import { ContractorDisclosure } from "@/components/contractors/contractor-disclosure";
import { ContractorDescription } from "@/components/contractors/contractor-description";
import { getContractorCategoryBadgeClassName } from "@/lib/contractor-category-colors";
import { getCountryName } from "@/lib/countries";
import { CONTRACTOR_RATING_CRITERIA, contractorUrl, displayContractorPhone, normalizeContractorPhone } from "@/lib/contractor-profile";

export default async function ContractorPage({ params }: { params: Promise<{ contractorId: string }> }) {
  const [{ contractorId }, membership, locale, t] = await Promise.all([params, getActiveStudioMembership(), getLocale(), getTranslations("Contractors")]);
  if (!membership || !z.uuid().safeParse(contractorId).success) notFound();
  const contractor = await getContractorRecord(contractorId, membership.studio_id);
  if (!contractor) notFound();
  const isAdmin = membership.system_role === "admin";
  const [classification, connections, privateTerms, ratings, ownRating, reviews] = await Promise.all([
    getContractorCategories(membership.studio_id),
    getProjectsForContractor(contractorId, membership.studio_id),
    isAdmin ? getPrivateContractorTerms(contractorId) : null,
    getContractorRatingSummaries(membership.studio_id, contractorId),
    isAdmin ? getOwnContractorRating(contractorId, membership.authenticatedUserId) : null,
    getContractorReviews(contractorId),
  ]);
  const rating = ratings.summaries.get(contractorId);
  const formatRating = (score: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score);
  const formatReviewDate = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Kyiv" });
  const reviewProjects = [...new Map([...connections.options, ...connections.linked].map(({ id, name }) => [id, { id, name }])).values()];
  const location = [contractor.city, contractor.country_code ? getCountryName(contractor.country_code, locale) : null].filter(Boolean).join(", ");
  const website = contractorUrl.safeParse(contractor.website_url);
  const contactChannels = Boolean(contractor.phone || contractor.emails.length || website.success);
  const hasAbout = Boolean(contractor.description || contractor.contact_source || contractor.price_segment || contractor.brands.length || contractor.tags.length);

  return <div className="mx-auto w-full max-w-6xl space-y-4">
    <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-10 gap-2 text-[var(--ui-text-secondary)]">
      <Link href="/contractors"><ArrowLeft aria-hidden="true" className="size-4" />{t("title")}</Link>
    </Button>
    <header className="pb-2 sm:pb-3">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{contractor.name}</h1>
            {contractor.blacklist_reason ? <ContractorBlacklistBadge>{t("profile.blacklisted")}</ContractorBlacklistBadge> : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-[var(--ui-text-secondary)]">
            <span className={`rounded-md px-2 py-0.5 text-xs font-medium [overflow-wrap:anywhere] ${getContractorCategoryBadgeClassName(contractor.category.colorKey)}`}>{contractor.category.name}</span>
            {contractor.subcategory ? <span className="[overflow-wrap:anywhere]">{contractor.subcategory.name}</span> : null}
            {contractor.kind ? <span>{t(`profile.kindLabels.${contractor.kind}`)}</span> : null}
            {location ? <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]"><MapPin aria-hidden="true" className="size-3.5 shrink-0" />{location}</span> : null}
            <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ui-text-muted)]"><span className="sr-only">{t("cooperation.label")} </span>
              {contractor.cooperation_status === "verified" ? <CircleCheck aria-hidden="true" className="size-3.5 text-[var(--ui-success-text)]" /> : <Clock aria-hidden="true" className="size-3.5" />}
              {t(`cooperation.${contractor.cooperation_status}`)}
            </span>
            {contractor.is_recommended ? <span>{t("recommendation.yes")}</span> : null}
          </div>
        </div>
        {classification.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p>
          : <EditContractorProfile contractor={contractor} categories={classification.categories} isAdmin={isAdmin} />}
      </div>
      {contractor.blacklist_reason ? <p className="mt-3 whitespace-pre-wrap rounded-[var(--ui-radius-control)] border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] p-3 text-sm text-[var(--ui-danger-text)] [overflow-wrap:anywhere]">
        <span className="mr-1 font-semibold">{t("profile.blacklistReason")}</span>{" "}{contractor.blacklist_reason}
      </p> : null}
      {contactChannels ? <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {contractor.phone ? <ContactPhone phone={contractor.phone} /> : null}
        {contractor.emails.map((email) => <a key={email} href={`mailto:${email}`} className={contactClass}><Mail aria-hidden="true" className="size-4 shrink-0" /><span className="[overflow-wrap:anywhere]">{email}</span></a>)}
        {website.success ? <a href={website.data} target="_blank" rel="noopener noreferrer" className={contactClass}><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{new URL(website.data).hostname}</a> : null}
      </div> : null}
    </header>

    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(19rem,1fr)] lg:gap-5">
      <div className="min-w-0 divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {hasAbout ? <ProfileSection title={t("profile.about")}>
          {contractor.description ? <ContractorDescription text={contractor.description} /> : null}
          {contractor.contact_source || contractor.price_segment || contractor.brands.length || contractor.tags.length ? <dl className="mt-2 space-y-2 text-sm">
            {contractor.contact_source ? <ProfileFact label={t("profile.source")}>{contractor.contact_source}</ProfileFact> : null}
            {contractor.price_segment ? <ProfileFact label={t("profile.segment")}>{contractor.price_segment}</ProfileFact> : null}
            {contractor.brands.length ? <ProfileFact label={t("profile.brands")}>{contractor.brands.join(", ")}</ProfileFact> : null}
            {contractor.tags.length ? <ProfileFact label={t("profile.tags")}>{contractor.tags.join(", ")}</ProfileFact> : null}
          </dl> : null}
        </ProfileSection> : null}
        <ProfileSection title={t("profile.rating")}>
          {rating ? <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Star aria-hidden="true" className="size-5 fill-current text-[var(--ui-warning-text)]" />
              <strong className="ui-numeric text-xl">{formatRating(rating.average_score)} / 5</strong>
              <span className="text-sm text-[var(--ui-text-muted)]">{t("profile.ratingCount", { count: rating.rating_count })}</span>
            </div>
            <ContractorDisclosure className="mt-2" title={t("profile.ratingBreakdown")}>
              <dl className="divide-y divide-[var(--ui-border-subtle)] px-3 text-sm">
                {CONTRACTOR_RATING_CRITERIA.map((criterion) => <div className="flex items-baseline justify-between gap-3 py-2" key={criterion}>
                  <dt className="text-[var(--ui-text-secondary)]">{t(`profile.criteria.${criterion}`)}</dt>
                  <dd className="ui-numeric shrink-0 font-medium">{rating[criterion] == null ? t("profile.unscored") : formatRating(rating[criterion])}</dd>
                </div>)}
              </dl>
            </ContractorDisclosure>
          </> : !ratings.error ? <p className="text-sm text-[var(--ui-text-muted)]">{t("profile.noRatings")}</p> : null}
          {ratings.error || ownRating?.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p> : null}
          {ownRating && !ownRating.error ? <ContractorRatingForm contractorId={contractorId} ownScores={ownRating.data} /> : null}
        </ProfileSection>
        <ProfileSection title={t("profile.reviews")}>
          {reviews.reviews.length ? <ul className="divide-y divide-[var(--ui-border-subtle)]">
            {reviews.reviews.map(({ id, author, project, created_at, body }) => <li key={id} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-[var(--ui-text-muted)]">
                <span className="text-sm font-medium text-[var(--ui-text)]">{author?.full_name ?? t("profile.authorUnavailable")}</span>
                <time dateTime={created_at}>{formatReviewDate.format(new Date(created_at))}</time>
                {project ? <Link href={`/projects/${project.id}?view=overview`} className={contactClass}><FolderClosed aria-hidden="true" className="size-3.5 shrink-0" />{project.name}</Link> : null}
              </div>
              <p className="max-w-[70ch] whitespace-pre-wrap text-sm leading-6 text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{body}</p>
            </li>)}
          </ul> : !reviews.error ? <p className="text-sm text-[var(--ui-text-muted)]">{t("profile.noReviews")}</p> : null}
          {reviews.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p> : null}
          <ContractorReviewForm contractorId={contractorId} projects={reviewProjects} />
        </ProfileSection>
      </div>
      <div className="min-w-0 divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {contractor.contacts.length ? <ProfileSection title={t("profile.contacts")}>
          <ul className="divide-y divide-[var(--ui-border-subtle)]">
            {contractor.contacts.map((contact, index) => <li className="py-3 first:pt-0 last:pb-0" key={`${contact.name}-${index}`}>
              <p className="text-sm font-medium [overflow-wrap:anywhere]">{contact.name}</p>
              {contact.position ? <p className="mt-1 text-sm text-[var(--ui-text-muted)] [overflow-wrap:anywhere]">{contact.position}</p> : null}
              {contact.phone ? <div className="text-sm"><ContactPhone phone={contact.phone} /></div> : null}
              {contact.email ? <a href={`mailto:${contact.email}`} className={`${contactClass} text-sm`}>{contact.email}</a> : null}
            </li>)}
          </ul>
        </ProfileSection> : null}
        {contractor.external_links.length ? <ProfileSection title={t("profile.links")}>
          <ul className="divide-y divide-[var(--ui-border-subtle)]">
            {contractor.external_links.map(({ label, url, kind }, index) => <li key={`${url}-${index}`} className="py-2 first:pt-0 last:pb-0">
              <a href={url} target="_blank" rel="noopener noreferrer" className={`${contactClass} text-sm`}><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{label}</a>
              <p className="text-xs text-[var(--ui-text-muted)]">{t(`profile.linkKinds.${kind}`)}</p>
            </li>)}
          </ul>
        </ProfileSection> : null}
        <ProfileSection title={t("profile.projectTitle")}>
          <ContractorProjectLinks owner={{ contractorId }} {...connections} />
        </ProfileSection>
        {isAdmin ? <div className="space-y-1 p-2">
          {privateTerms ? privateTerms.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p>
            : <ContractorPrivateTerms contractorId={contractorId} terms={privateTerms.data} /> : null}
          <ContractorAdminActions contractorId={contractorId} name={contractor.name} reason={contractor.blacklist_reason}
            recommended={contractor.is_recommended} canRecommend={contractor.cooperation_status === "verified"} />
        </div> : null}
      </div>
    </div>
  </div>;
}

const contactClass = "inline-flex min-h-9 max-w-full items-center gap-2 rounded-md px-1.5 font-medium text-[var(--ui-text-secondary)] [overflow-wrap:anywhere] transition-colors hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]";

function ContactPhone({ phone }: { phone: string }) {
  const normalized = normalizeContractorPhone(phone);
  return normalized ? <a href={`tel:${normalized}`} className={contactClass}><Phone aria-hidden="true" className="size-4 shrink-0" />{displayContractorPhone(phone)}</a>
    : <span className="inline-flex items-center gap-2 text-sm"><Phone aria-hidden="true" className="size-4 shrink-0" />{phone}</span>;
}

function ProfileFact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-1 border-t border-[var(--ui-border-subtle)] pt-2 sm:grid-cols-[minmax(8rem,0.45fr)_minmax(0,1fr)]">
    <dt className="text-[var(--ui-text-muted)]">{label}</dt><dd className="[overflow-wrap:anywhere]">{children}</dd>
  </div>;
}

function ProfileSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0 p-4 sm:p-5">
    <h2 className="mb-3 text-base font-semibold">{title}</h2>
    {children}
  </section>;
}
