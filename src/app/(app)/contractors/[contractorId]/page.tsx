import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ArrowLeft, CircleCheck, Clock, Mail, MapPin, Phone, FolderClosed, Star } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { ContractorAdminActions, ContractorBlacklistBadge, ContractorRatingForm, ContractorReviews } from "@/components/contractors/contractor-feedback";
import { contractorRatingColor } from "@/components/contractors/contractor-rating-color";
import { ContractorProjectLinks } from "@/components/contractors/contractor-project-links";
import { ContractorPrivateTerms, EditContractorProfile } from "@/components/contractors/contractor-profile-actions";
import { Button } from "@/components/ui/button";
import { getActiveStudioMembership, type ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getContractorRatingSummaries, getContractorRecord, getContractorReviews, getOwnContractorRating, getPrivateContractorTerms, getProjectsForContractor, type Contractor } from "@/data/queries/contractors";
import { ContractorDesignerResources } from "@/components/contractors/contractor-designer-resources";
import { ContractorWebLinks } from "@/components/contractors/contractor-web-links";
import { getContractorWebLinks } from "@/lib/contractor-web-links";
import { ContractorDescription } from "@/components/contractors/contractor-description";
import { getContractorCategoryBadgeClassName } from "@/lib/contractor-category-colors";
import { contractorSegments, contractorSources, contractorStoredOptionLabel } from "@/lib/contractor-options";
import { getCountryName } from "@/lib/countries";
import { CONTRACTOR_RATING_CRITERIA, displayContractorPhone, normalizeContractorPhone } from "@/lib/contractor-profile";
import { ContractorLoadingRows } from "@/components/contractors/contractor-loading-rows";

export default async function ContractorPage({ params }: { params: Promise<{ contractorId: string }> }) {
  const [{ contractorId }, membership, locale, t] = await Promise.all([params, getActiveStudioMembership(), getLocale(), getTranslations("Contractors")]);
  if (!membership || !z.uuid().safeParse(contractorId).success) notFound();
  const contractor = await getContractorRecord(contractorId, membership.studio_id);
  if (!contractor) notFound();
  const location = [contractor.city, contractor.country_code ? getCountryName(contractor.country_code, locale) : null].filter(Boolean).join(", ");
  const webLinks = getContractorWebLinks(contractor.website_url, contractor.external_links);
  const contactChannels = Boolean(contractor.phone || contractor.emails.length || webLinks.website || webLinks.socials.length);

  return <div data-contractor-profile className="@container mx-auto w-full max-w-6xl space-y-4">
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
        <EditContractorProfile contractor={contractor} isAdmin={membership.system_role === "admin"} />
      </div>
      {contractor.blacklist_reason ? <p className="mt-3 whitespace-pre-wrap rounded-[var(--ui-radius-control)] border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] p-3 text-sm text-[var(--ui-danger-text)] [overflow-wrap:anywhere]">
        <span className="mr-1 font-semibold">{t("profile.blacklistReason")}</span>{" "}{contractor.blacklist_reason}
      </p> : null}
      {contactChannels ? <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {contractor.phone ? <ContactPhone phone={contractor.phone} /> : null}
        {contractor.emails.map((email) => <a key={email} href={`mailto:${email}`} className={contactClass}><Mail aria-hidden="true" className="size-4 shrink-0" /><span className="[overflow-wrap:anywhere]">{email}</span></a>)}
        <ContractorWebLinks name={contractor.name} links={webLinks} variant="profile" />
      </div> : null}
    </header>

    <Suspense fallback={<ContractorLoadingRows rows={4} />}>
      <ContractorProfileDetails contractor={contractor} membership={membership} locale={locale} />
    </Suspense>
  </div>;
}

async function ContractorProfileDetails({ contractor, membership, locale }: { contractor: Contractor; membership: ActiveStudioMembership; locale: string }) {
  const contractorId = contractor.id;
  const isAdmin = membership.system_role === "admin";
  const [connections, privateTerms, ratings, ownRating, reviews, t] = await Promise.all([
    getProjectsForContractor(contractorId, membership.studio_id),
    isAdmin ? getPrivateContractorTerms(contractorId) : null,
    getContractorRatingSummaries(membership.studio_id, contractorId),
    isAdmin ? getOwnContractorRating(contractorId, membership.authenticatedUserId) : null,
    getContractorReviews(contractorId),
    getTranslations("Contractors"),
  ]);
  const rating = ratings.summaries.get(contractorId);
  const formatRating = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const overallScore = rating ? formatRating.format(rating.average_score) : null;
  const ratingCount = rating ? t("profile.ratingCount", { count: rating.rating_count }) : null;
  const formatReviewDate = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Kyiv" });
  const reviewProjects = [...new Map([...connections.options, ...connections.linked].map(({ id, name }) => [id, { id, name }])).values()];
  const hasAbout = Boolean(contractor.description || contractor.contact_source || contractor.price_segment || contractor.brands.length || contractor.tags.length);
  const showProjects = Boolean(connections.linked.length || connections.error);

  return <div className="grid items-start gap-4 @min-[56rem]:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] @min-[56rem]:gap-5">
      <div className="min-w-0 divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {contractor.contacts.length ? <ProfileSection title={t("profile.people")}>
          <ul className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
            {contractor.contacts.map((contact, index) => <li className="min-w-0" key={`${contact.name}-${index}`}>
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm [overflow-wrap:anywhere]">
                <span className="font-semibold">{contact.name}</span>
                {contact.position ? <span className="text-[var(--ui-text-muted)]">{contact.position}</span> : null}
              </div>
              <div className="-ml-1.5 flex flex-wrap items-center gap-x-2 text-sm">
                {contact.phone ? <ContactPhone phone={contact.phone} /> : null}
                {contact.email ? <a href={`mailto:${contact.email}`} className={contactClass}><Mail aria-hidden="true" className="size-3.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{contact.email}</span></a> : null}
              </div>
            </li>)}
          </ul>
        </ProfileSection> : null}
        {hasAbout ? <ProfileSection title={t("profile.about")}>
          {contractor.description ? <ContractorDescription text={contractor.description} /> : null}
          {contractor.contact_source || contractor.price_segment || contractor.brands.length || contractor.tags.length ? <dl className="mt-2 space-y-2 text-sm">
            {contractor.contact_source ? <ProfileFact label={t("profile.source")}>{contractorStoredOptionLabel(contractorSources, contractor.contact_source, locale)}</ProfileFact> : null}
            {contractor.price_segment ? <ProfileFact label={t("profile.segment")}>{contractorStoredOptionLabel(contractorSegments, contractor.price_segment, locale)}</ProfileFact> : null}
            {contractor.brands.length ? <ProfileFact label={t("profile.brands")}>{contractor.brands.join(", ")}</ProfileFact> : null}
            {contractor.tags.length ? <ProfileFact label={t("profile.tags")}>{contractor.tags.join(", ")}</ProfileFact> : null}
          </dl> : null}
        </ProfileSection> : null}
        <ContractorDesignerResources contractorId={contractorId} resources={contractor.designer_resources} />
        {showProjects ? <ProfileSection title={t("profile.projectTitle")}>
          <ContractorProjectLinks linked={connections.linked} error={connections.error} />
        </ProfileSection> : null}
      </div>
      <div className="min-w-0 divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
        <ProfileSection title={t("profile.rating")} action={rating ? <div role="img" aria-label={`${t("profile.averageRating")} ${overallScore} / 5 · ${ratingCount}`}
          className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap">
          <span className="inline-flex items-center gap-1.5">
            <Star aria-hidden="true" className="size-4 shrink-0 fill-current" style={{ color: contractorRatingColor(rating.average_score) }} />
            <strong className="ui-numeric text-base font-semibold leading-none">{overallScore}{" "}<span className="text-xs font-medium text-[var(--ui-text-muted)]">/ 5</span></strong>
          </span>
          <span className="border-s border-[var(--ui-border-subtle)] ps-2.5 text-xs text-[var(--ui-text-muted)]">{ratingCount}</span>
        </div> : null}>
          {ownRating && !ownRating.error ? <ContractorRatingForm contractorId={contractorId} ownScores={ownRating.data} studioAverages={rating ?? null} />
            : rating ? <dl aria-label={t("profile.ratingBreakdown")} className="max-w-lg divide-y divide-[var(--ui-border-subtle)] text-sm">
              {CONTRACTOR_RATING_CRITERIA.map(criterion => {
                const average = rating[criterion];
                return average === null ? null : <div key={criterion} className="flex items-baseline justify-between gap-4 py-2">
                  <dt className="min-w-0 text-[var(--ui-text-secondary)]">{t(`profile.criteria.${criterion}`)}</dt>
                  <dd className="ui-numeric shrink-0 font-medium">{formatRating.format(average)}</dd>
                </div>;
              })}
            </dl> : !ratings.error && !ownRating ? <p className="text-sm text-[var(--ui-text-muted)]">{t("profile.noRatings")}</p> : null}
          {ratings.error || ownRating?.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p> : null}
        </ProfileSection>
        <ContractorReviews contractorId={contractorId} projects={reviewProjects} count={reviews.reviews.length}>
          {reviews.reviews.length ? <ul className="mt-3 divide-y divide-[var(--ui-border-subtle)]">
            {reviews.reviews.map(({ id, author, project, created_at, body }) => <li key={id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-[var(--ui-text-muted)]">
                <span className="min-w-0 text-sm font-medium text-[var(--ui-text)] [overflow-wrap:anywhere]">{author?.full_name ?? t("profile.authorUnavailable")}</span>
                <time dateTime={created_at}>{formatReviewDate.format(new Date(created_at))}</time>
                {project ? <Link href={`/projects/${project.id}?view=overview`} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"><FolderClosed aria-hidden="true" className="size-3.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{project.name}</span></Link> : null}
              </div>
              <ContractorDescription text={body} />
            </li>)}
          </ul> : null}
          {reviews.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p> : null}
        </ContractorReviews>
        {isAdmin ? <div className="space-y-1 p-2">
          {privateTerms ? privateTerms.error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{t("profile.profileLoadError")}</p>
            : <ContractorPrivateTerms contractorId={contractorId} terms={privateTerms.data} /> : null}
          <ContractorAdminActions contractorId={contractorId} name={contractor.name} reason={contractor.blacklist_reason}
            recommended={contractor.is_recommended} canRecommend={contractor.cooperation_status === "verified"} />
        </div> : null}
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

function ProfileSection({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="min-w-0 p-4 sm:p-5">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <h2 className="text-base font-semibold">{title}</h2>{action}
    </div>
    {children}
  </section>;
}
