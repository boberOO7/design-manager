import { z } from "zod";
import { formatContractorPhoneInput, phoneInputDisplay } from "@/lib/ukrainian-phone";

export const CONTRACTOR_KINDS = ["contractor", "showroom", "manufacturer", "supplier"] as const;
export const CONTRACTOR_DESIGNER_RESOURCES = ["models_3d", "textures", "bim_libraries"] as const;
export const contractorDesignerResourcesSchema = z.array(z.enum(CONTRACTOR_DESIGNER_RESOURCES))
  .transform(resources => [...new Set(resources)]);

export const CONTRACTOR_LINK_KINDS = ["social", "resource"] as const;

export function normalizeContractorPhone(value: string) {
  const clean = value.trim();
  if (!/^(?:\+|00)?[\d().\s-]+$/u.test(clean)) return null;
  const compact = clean.replace(/[().\s-]/gu, "").replace(/^00/u, "+");
  if (compact.startsWith("+")) return z.e164().safeParse(compact).success ? compact : null;
  // Local numbers without an explicit calling code keep their own digits.
  return /^\d{7,15}$/u.test(compact) ? compact : null;
}

/** For new input, the Ukrainian and Polish masks both need nine national digits. */
export function normalizeCompleteContractorPhone(value: string) {
  const normalized = normalizeContractorPhone(value);
  if (normalized?.startsWith("+380") && normalized.length !== 13) return null;
  if (normalized?.startsWith("+48") && normalized.length !== 12) return null;
  return normalized;
}

export function canSaveContractorPhone(value?: string | null, previous?: string | null) {
  if (!value || normalizeCompleteContractorPhone(value)) return true;
  if (!previous) return false;
  const normalized = normalizeContractorPhone(value);
  return value.trim() === previous.trim() || (normalized !== null && normalized === normalizeContractorPhone(previous));
}

export function displayContractorPhone(value: string) {
  const normalized = normalizeContractorPhone(value);
  if (normalized?.startsWith("+380")) return phoneInputDisplay(normalized);
  if (normalized?.startsWith("+48")) return formatContractorPhoneInput(normalized);
  return value;
}

export const contractorEmail = z.email().max(200);
export const contractorUrl = z.url({ protocol: /^https?$/ }).max(500);
export const contractorContactSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  position: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(32).refine((value) => !value || Boolean(normalizeContractorPhone(value))).optional(),
  email: z.union([contractorEmail, z.literal("")]).optional(),
});
export const contractorLinkSchema = z.strictObject({
  label: z.string().trim().min(1).max(200),
  url: contractorUrl,
  kind: z.enum(CONTRACTOR_LINK_KINDS),
});
export type ContractorContact = z.infer<typeof contractorContactSchema>;
export type ContractorLink = z.infer<typeof contractorLinkSchema>;

export function canSaveContactPhones(contacts?: ContractorContact[], previous: ContractorContact[] = []) {
  return contacts?.every(({ phone }) => canSaveContractorPhone(phone)
    || previous.some(contact => canSaveContractorPhone(phone, contact.phone))) ?? true;
}

export function readContractorContacts(value: unknown): ContractorContact[] {
  return Array.isArray(value) ? value.flatMap((item) => {
    const result = contractorContactSchema.safeParse(item);
    return result.success ? [result.data] : [];
  }) : [];
}

export function readContractorLinks(value: unknown): ContractorLink[] {
  return Array.isArray(value) ? value.flatMap((item) => {
    const result = contractorLinkSchema.safeParse(item);
    return result.success ? [result.data] : [];
  }) : [];
}

function nameKey(name: string) {
  return name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function similarContractorName(first: string, second: string) {
  if (!first || !second) return false;
  if (first === second) return true;
  if (Math.min(first.length, second.length) < 4) return false;
  const pairs = (value: string) => new Set(Array.from({ length: value.length - 1 }, (_, index) => value.slice(index, index + 2)));
  const firstPairs = pairs(first);
  const secondPairs = pairs(second);
  const shared = [...firstPairs].filter((pair) => secondPairs.has(pair)).length;
  return 2 * shared / (firstPairs.size + secondPairs.size) >= 0.75;
}

function websiteKey(value: string | null | undefined) {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./u, "").replace(/\.$/u, "");
  } catch {
    return null;
  }
}

type DuplicateFields = {
  name: string;
  phone?: string | null;
  emails?: string[];
  website_url?: string | null;
  contacts?: ContractorContact[];
};

function contactKeys(profile: DuplicateFields) {
  return {
    name: nameKey(profile.name),
    website: websiteKey(profile.website_url),
    phones: [profile.phone, ...(profile.contacts ?? []).map((contact) => contact.phone)]
      .flatMap((value) => value ? normalizeContractorPhone(value) ?? [] : []),
    emails: [...(profile.emails ?? []), ...(profile.contacts ?? []).flatMap((contact) => contact.email || [])]
      .map((email) => email.trim().toLowerCase()).filter(Boolean),
  };
}

export function findPotentialContractorDuplicates(input: DuplicateFields, candidates: (DuplicateFields & { id: string })[], editingId?: string) {
  const keys = contactKeys(input);
  return candidates.flatMap((candidate) => {
    if (candidate.id === editingId) return [];
    const other = contactKeys(candidate);
    const reasons = [
      ...(similarContractorName(keys.name, other.name) ? ["name" as const] : []),
      ...(keys.phones.some((number) => other.phones.includes(number)) ? ["phone" as const] : []),
      ...(keys.emails.some((email) => other.emails.includes(email)) ? ["email" as const] : []),
      ...(keys.website && keys.website === other.website ? ["website" as const] : []),
    ];
    return reasons.length ? [{ id: candidate.id, name: candidate.name, reasons }] : [];
  });
}

export const CONTRACTOR_RATING_CRITERIA = ["quality", "timeliness", "value_score", "communication", "service", "cooperation"] as const;
export type ContractorRatingCriterion = (typeof CONTRACTOR_RATING_CRITERIA)[number];
export type ContractorScores = Record<ContractorRatingCriterion, number | null>;
export type ContractorRatingSummary = ContractorScores & { average_score: number; rating_count: number };
