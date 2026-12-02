import { contractorContactSchema, contractorEmail, normalizeCompleteContractorPhone, type ContractorContact } from "./contractor-profile";

export type ContractorBackfillRow = {
  phone: string | null;
  emails: string[];
  contacts: unknown;
  description: string | null;
};

const companyPhone = /^(?:тел(?:ефон)?\.?|phone|telefon)\s*:\s*(.+)$/iu;
const companyEmail = /^(?:e-?mail|електронна пошта|пошта)\s*:\s*(.+)$/iu;
const person = /^(?:контактна особа|contact person|osoba kontaktowa)\s*:\s*(.+)$/iu;
const position = /^(?:посада|position|stanowisko)\s*:\s*(.+)$/iu;

function parsePerson(value: string): ContractorContact | null {
  const [name, ...fields] = value.split(";").map((segment) => segment.trim());
  if (!/^[\p{L}\p{M}][\p{L}\p{M}'’ .-]*[\p{L}\p{M}.]$/u.test(name)) return null;
  const candidate: ContractorContact = { name };
  for (const field of fields) {
    const phone = normalizeCompleteContractorPhone(field.match(companyPhone)?.[1] ?? "");
    const email = field.match(companyEmail)?.[1];
    const role = field.match(position)?.[1];
    if (phone && !candidate.phone) candidate.phone = phone;
    else if (email && !candidate.email && contractorEmail.safeParse(email).success) candidate.email = email;
    else if (role && !candidate.position) candidate.position = role;
    else return null;
  }
  const parsed = contractorContactSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function previewContractorBackfill(row: ContractorBackfillRow) {
  const result: { phone?: string; emails?: string[]; contacts?: ContractorContact[] } = {};
  const lines = (row.description ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const phoneLines = lines.filter((line) => companyPhone.test(line));
  const emailLines = lines.filter((line) => companyEmail.test(line));
  const personLines = lines.filter((line) => person.test(line));
  const skipped: string[] = [];
  // A standalone contact heading can change the meaning of subsequent lines.
  // When a description names people, only self-contained contact lines qualify.
  if (phoneLines.length) {
    const phones = phoneLines.map((line) => normalizeCompleteContractorPhone(line.match(companyPhone)?.[1] ?? ""));
    if (row.phone?.trim()) skipped.push("phone_already_set");
    else if (personLines.length || phones.some((phone) => !phone) || new Set(phones).size !== 1) skipped.push("phone_ambiguous");
    else if (phones[0]) result.phone = phones[0];
  }
  if (emailLines.length) {
    const emails = emailLines.flatMap((line) => (line.match(companyEmail)?.[1] ?? "").split(/[;,]/u).map((email) => email.trim()));
    if (row.emails.length) skipped.push("emails_already_set");
    else if (personLines.length || emails.some((email) => !contractorEmail.safeParse(email).success)) skipped.push("emails_ambiguous");
    else result.emails = [...new Map(emails.map((email) => [email.toLowerCase(), email])).values()];
  }
  if (personLines.length) {
    const contacts = personLines.map((line) => parsePerson(line.match(person)?.[1] ?? ""));
    if (!Array.isArray(row.contacts) || row.contacts.length) skipped.push("contacts_already_set");
    else if (contacts.some((contact) => !contact) || new Set(contacts.map((contact) => contact?.name.toLowerCase())).size !== contacts.length) skipped.push("contacts_ambiguous");
    else result.contacts = contacts.flatMap((contact) => contact ?? []);
  }
  const excerpts = lines.filter((line) => companyPhone.test(line) || companyEmail.test(line) || person.test(line));
  if (!excerpts.length && lines.length) skipped.push("no_supported_labels");
  return { fields: result, excerpts, skipped };
}
