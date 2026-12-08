"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Check, Copy, Mail, Phone, Star } from "lucide-react";
import { ContractorCooperationIcon } from "./contractor-cooperation-icon";
import { contractorRatingColor } from "./contractor-rating-color";
import { ContractorBlacklistBadge } from "@/components/contractors/contractor-feedback";
import type { Contractor } from "@/data/queries/contractors";
import { ContractorWebLinks } from "./contractor-web-links";
import { getContractorWebLinks } from "@/lib/contractor-web-links";
import { displayContractorPhone, normalizeContractorPhone } from "@/lib/contractor-profile";
import { getCountryName } from "@/lib/countries";

type ContactChoice = {
  person: Contractor["contacts"][number] | null;
  phone: string | null;
  email: string | null;
  isCompany: boolean;
};

function chooseContact(contractor: Contractor, query: string): ContactChoice {
  const term = query.trim().toLocaleLowerCase();
  const words = term.split(/\s+/u);
  const digits = /^[+\d().\s-]+$/u.test(term) ? term.replace(/\D/gu, "") : "";
  const phoneMatches = (phone?: string | null) => Boolean(digits && phone?.replace(/\D/gu, "").includes(digits));
  const matchedPerson = term ? contractor.contacts.find(contact => {
    const fields = [contact.name, contact.position, contact.email, contact.phone].filter(Boolean).join(" ").toLocaleLowerCase();
    return words.every(word => fields.includes(word)) || phoneMatches(contact.phone);
  }) : null;
  if (term && !matchedPerson) {
    const email = contractor.emails.find(address => address.toLocaleLowerCase().includes(term));
    if (email || phoneMatches(contractor.phone)) {
      return { person: null, phone: contractor.phone, email: email ?? contractor.emails[0] ?? null, isCompany: true };
    }
  }
  const person = matchedPerson ?? contractor.contacts.find(contact => contact.phone || contact.email) ?? contractor.contacts[0] ?? null;

  if (person?.phone || person?.email) {
    return { person, phone: person.phone || null, email: person.email || null, isCompany: false };
  }

  return {
    person,
    phone: contractor.phone,
    email: contractor.emails[0] ?? null,
    isCompany: true,
  };
}

export function ContractorRatingLabel({ rating, showEmpty = false }: { rating: Contractor["rating"]; showEmpty?: boolean }) {
  const locale = useLocale();
  const t = useTranslations("Contractors.profile");
  if (!rating) return showEmpty ? <span className="text-xs text-[var(--ui-text-muted)]">
    <span aria-hidden="true">—</span><span className="sr-only">{t("noRatings")}</span>
  </span> : null;

  const score = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(rating.average_score);
  const description = `${t("averageRating")} ${score} / 5 · ${t("ratingCount", { count: rating.rating_count })}`;
  return <span role="img" aria-label={description} title={description} className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-[var(--ui-text-secondary)]">
    <Star aria-hidden="true" className="size-3 shrink-0 fill-current" style={{ color: contractorRatingColor(rating.average_score) }} />
    <span aria-hidden="true" className="ui-numeric font-semibold text-[var(--ui-text)]">{score}</span>
    <span aria-hidden="true" className="ui-numeric text-[var(--ui-text-muted)]">({rating.rating_count})</span>
  </span>;
}

/** Dense, two-line contact preview sized for the desktop directory's 44px row. */
export function ContractorDirectoryContact({ contractor, query, copiedPhone, onCopy }: {
  contractor: Contractor;
  query: string;
  copiedPhone?: string | null;
  onCopy?: (phone: string) => void;
}) {
  const t = useTranslations("Contractors");
  const { person, phone, email, isCompany } = chooseContact(contractor, query);
  const remaining = Math.max(0, contractor.contacts.length - (person ? 1 : 0));
  const normalizedPhone = phone ? normalizeContractorPhone(phone) : null;
  const moreLabel = remaining ? t("directoryContactMore", { count: remaining }) : null;

  if (!person && !phone && !email) return <div className="flex h-9 items-center text-xs text-[var(--ui-text-muted)]">—</div>;

  return <div className="@container/contact flex h-9 max-h-9 min-w-0 flex-col justify-center overflow-hidden leading-4">
    {person ? <div className="flex min-w-0 items-baseline gap-1 whitespace-nowrap text-xs">
      <span className="min-w-0 truncate font-medium text-[var(--ui-text)]" title={person.name}>{person.name}</span>
      {person?.position ? <span className="min-w-0 truncate text-[11px] text-[var(--ui-text-muted)]" title={person.position}>{person.position}</span> : null}
      {moreLabel ? <span className="shrink-0 text-[11px] text-[var(--ui-text-muted)]">{moreLabel}</span> : null}
    </div> : null}
    <div className="flex min-w-0 items-center gap-x-2 overflow-hidden whitespace-nowrap text-xs">
      {phone ? <PhoneChannel phone={phone} normalized={normalizedPhone} company={isCompany} copied={copiedPhone === phone} onCopy={onCopy} /> : null}
      {email ? <EmailChannel email={email} company={isCompany} alongsidePhone={Boolean(phone)} /> : null}
    </div>
  </div>;
}

function PhoneChannel({ phone, normalized, company, copied, onCopy }: {
  phone: string;
  normalized: string | null;
  company: boolean;
  copied: boolean;
  onCopy?: (phone: string) => void;
}) {
  const t = useTranslations("Contractors");
  const value = displayContractorPhone(phone);
  const companyPhoneLabel = t("directoryContactCompanyPhone", { phone: value });
  return <span className="inline-flex min-w-0 shrink-0 items-center gap-1">
    <Phone aria-hidden="true" className="size-3 shrink-0 text-[var(--ui-text-muted)]" />
    {normalized ? <a href={`tel:${normalized}`} aria-label={company ? companyPhoneLabel : value} title={company ? companyPhoneLabel : value}
      className="relative z-10 inline-block max-w-36 truncate text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">{value}</a>
      : <span className="max-w-36 truncate text-[var(--ui-text-secondary)]" title={company ? companyPhoneLabel : value}>{value}</span>}
    {onCopy ? <button type="button" aria-label={copied ? t("phoneCopied") : t("copyPhone", { phone: value })} onClick={() => onCopy(phone)}
      className="relative z-10 inline-flex h-5 w-6 shrink-0 items-center justify-center rounded text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
      {copied ? <Check aria-hidden="true" className="size-3.5 text-[var(--ui-success-text)]" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </button> : null}
  </span>;
}

function EmailChannel({ email, company, alongsidePhone }: { email: string; company: boolean; alongsidePhone: boolean }) {
  const t = useTranslations("Contractors");
  const label = company ? t("directoryContactCompanyEmail", { email }) : email;
  return <a href={`mailto:${email}`} aria-label={label} title={label}
    className="relative z-10 inline-flex h-5 min-w-5 items-center gap-1 rounded px-0.5 text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)]">
    <Mail aria-hidden="true" className="size-3 shrink-0 text-[var(--ui-text-muted)]" />
    <span className={`max-w-44 truncate ${alongsidePhone ? "hidden @min-[15rem]/contact:inline" : ""}`}>{email}</span>
  </a>;
}

/** Unboxed, two-line mobile row with independent contact actions above the profile link. */
export function ContractorCompactRow({ contractor, query }: { contractor: Contractor; query: string }) {
  const t = useTranslations("Contractors");
  const locale = useLocale();
  const { person, phone, email, isCompany } = chooseContact(contractor, query);
  const categorySummary = [contractor.category.name, contractor.city, contractor.country_code ? getCountryName(contractor.country_code, locale) : null]
    .filter(Boolean).join(" · ");
  const preview = person?.name ? person.name : categorySummary;
  const normalizedPhone = phone ? normalizeContractorPhone(phone) : null;

  const webLinks = getContractorWebLinks(contractor.website_url, contractor.external_links);
  const phoneLabel = phone ? displayContractorPhone(phone) : "";
  const actionClass = "relative z-10 inline-flex h-7 w-8 shrink-0 items-center justify-center rounded text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]";

  return <li data-contractor-row className="relative isolate flex h-14 min-w-0 flex-col justify-center px-3 transition-colors duration-150 hover:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none">
    <div className="flex min-w-0 items-center gap-1.5">
      <Link href={`/contractors/${contractor.id}`} title={contractor.name} prefetch={false}
        className="min-w-0 truncate text-sm font-semibold leading-[18px] text-[var(--ui-text)] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--ui-focus)]">{contractor.name}</Link>
      <ContractorCooperationIcon status={contractor.cooperation_status} label={t(`cooperation.${contractor.cooperation_status}`)} />
      {contractor.is_recommended ? <Star aria-label={t("recommendation.label")} className="size-3 shrink-0 text-[var(--ui-warning-text)]" fill="currentColor" /> : null}
      {contractor.blacklist_reason ? <span className="ml-auto shrink-0 whitespace-nowrap"><ContractorBlacklistBadge>{t("profile.blacklisted")}</ContractorBlacklistBadge></span> : null}
    </div>
    <div className="flex min-h-7 min-w-0 items-center gap-1 whitespace-nowrap text-xs leading-4 text-[var(--ui-text-muted)]">
      <span className="min-w-0 flex-1 truncate" title={preview}>{preview}</span>
      <ContractorRatingLabel rating={contractor.rating} />
      <div className="flex shrink-0 items-center">
        {normalizedPhone ? <a href={`tel:${normalizedPhone}`} aria-label={isCompany ? t("directoryContactCompanyPhone", { phone: phoneLabel }) : phoneLabel} title={phoneLabel} className={actionClass}>
          <Phone aria-hidden="true" className="size-3.5" />
        </a> : null}
        {email ? <a href={`mailto:${email}`} aria-label={isCompany ? t("directoryContactCompanyEmail", { email }) : email} title={email} className={actionClass}>
          <Mail aria-hidden="true" className="size-3.5" />
        </a> : null}
        <ContractorWebLinks name={contractor.name} links={webLinks} variant="mobile" />
      </div>
    </div>
  </li>;
}
