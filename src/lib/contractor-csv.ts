import type { Contractor, ContractorCategory } from "@/data/queries/contractors";
import { financeCsv } from "@/lib/finance-csv";
import {
  canSaveContactPhones, canSaveContractorPhone, contractorUrl, findPotentialContractorDuplicates,
  type ContractorContact,
} from "@/lib/contractor-profile";
import { createContractorSchema, type ContractorFormValues } from "@/lib/validation/contractor";

const columns = [
  "name", "category", "subcategory", "emails", "phone", "website_url", "country_code", "city", "kind",
  "cooperation_status", "contact_source", "price_segment", "brands", "tags", "description", "contacts",
  "external_links", "designer_resources",
] as const;
const required = ["name", "category", "emails"];
export const contractorCsvMaxBytes = 512 * 1024;
const contractorCsvMaxRows = 500;

export type ContractorCsvRow = {
  row: number;
  name: string;
  issue?: "columns" | "invalid" | "category" | "subcategory" | "status" | "duplicate";
  details?: string[];
};
export type ContractorCsvResult = {
  error?: "size" | "format" | "headers" | "empty" | "limit" | "permission" | "load" | "changed" | "save";
  rows?: ContractorCsvRow[];
  confirmation?: string;
  imported?: number;
};

type Candidate = {
  id: string;
  name: string;
  phone?: string | null;
  website_url?: string | null;
  emails?: string[];
  contacts?: ContractorContact[];
};

export function exportContractorCsv(contractors: readonly Contractor[]) {
  return financeCsv([
    columns,
    ...contractors.map(contractor => [
      contractor.name, contractor.category.name, contractor.subcategory?.name ?? null, JSON.stringify(contractor.emails),
      contractor.phone, contractor.website_url, contractor.country_code, contractor.city, contractor.kind,
      contractor.cooperation_status, contractor.contact_source, contractor.price_segment, JSON.stringify(contractor.brands),
      JSON.stringify(contractor.tags), contractor.description, JSON.stringify(contractor.contacts),
      JSON.stringify(contractor.external_links.filter(link => link.kind === "social")), JSON.stringify(contractor.designer_resources),
    ].map((value, index) => value && (value.startsWith("'") || (columns[index] === "phone" && /^\d/u.test(value))) ? `'${value}` : value)),
  ], ";");
}

function splitCsv(text: string) {
  const input = text.replace(/^\uFEFF/u, "");
  const separator = input.split(/\r?\n/u, 1)[0].includes(";") ? ";" : ",";
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let state: "field" | "quoted" | "closed" = "field";

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (state === "quoted") {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') state = "closed";
      else field += char;
    } else if (char === separator || char === "\n" || char === "\r") {
      row.push(field);
      field = "";
      state = "field";
      if (char === separator) continue;
      records.push(row);
      row = [];
      if (char === "\r" && input[i + 1] === "\n") i++;
    } else if (char === '"' && !field && state === "field") state = "quoted";
    else if (char === '"' || state === "closed") return null;
    else field += char;
  }
  if (state === "quoted") return null;
  if (row.length || field || state === "closed") records.push([...row, field]);
  return records;
}

export function parseContractorCsv(text: string) {
  if (typeof text !== "string" || text.length > contractorCsvMaxBytes || new TextEncoder().encode(text).length > contractorCsvMaxBytes) {
    return { error: "size" } as const;
  }
  if (text.includes("\0")) return { error: "format" } as const;
  const records = splitCsv(text);
  if (!records) return { error: "format" } as const;
  if (!records.length) return { error: "empty" } as const;
  const headers = records[0].map(header => header.trim().toLowerCase());
  const recognized = new Set<string>(columns);
  if (!required.every(header => headers.includes(header)) || headers.some(header => !recognized.has(header))
    || new Set(headers).size !== headers.length) {
    return { error: "headers" } as const;
  }
  const rows = records.slice(1).map((cells, index) => ({ cells, row: index + 2 })).filter(({ cells }) => cells.some(cell => cell.trim()));
  if (!rows.length) return { error: "empty" } as const;
  if (rows.length > contractorCsvMaxRows) return { error: "limit" } as const;
  return { headers, rows } as const;
}

function unescapeCell(value: string) {
  return /^(?:''|'[\u0000-\u0020]*[=+@-])/u.test(value) ? value.slice(1) : value;
}

function list(value: string | undefined, structured = false): unknown {
  if (!value?.trim()) return [];
  if (structured || value.trimStart().startsWith("[")) {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value.split(/[;\n,]+/u).map(item => item.trim()).filter(Boolean);
}

const validation = createContractorSchema({
  nameRequired: "name", nameTooLong: "name", categoryRequired: "category", categoryTooLong: "category",
  subcategoryTooLong: "subcategory", websiteTooLong: "website_url", websiteInvalid: "website_url",
  phoneTooLong: "phone", phoneInvalid: "phone",
});

export function planContractorCsv(
  parsed: Extract<ReturnType<typeof parseContractorCsv>, { headers: string[] }>,
  categories: readonly ContractorCategory[],
  candidates: readonly Candidate[],
  isAdmin: boolean,
) {
  const matches = [...candidates];
  const rows: ContractorCsvRow[] = [];
  const ready: { values: ContractorFormValues; categoryId: string; subcategoryId: string | null }[] = [];
  const normalized = (value?: string) => value?.trim().toLowerCase();

  for (const { cells, row } of parsed.rows) {
    const values = Object.fromEntries(parsed.headers.map((header, index) => {
      const cell = cells[index] ?? "";
      return [header, header === "phone" && /^'\d/u.test(cell) ? cell.slice(1) : unescapeCell(cell)];
    }));
    const report = { row, name: values.name || "" };
    if (cells.length !== parsed.headers.length) {
      rows.push({ ...report, issue: "columns" });
      continue;
    }

    const result = validation.safeParse({
      ...values,
      country_code: values.country_code?.trim().toUpperCase(),
      cooperation_status: values.cooperation_status?.trim() || "verified",
      emails: list(values.emails), brands: list(values.brands), tags: list(values.tags),
      contacts: list(values.contacts, true), external_links: list(values.external_links, true),
      designer_resources: list(values.designer_resources),
    });
    if (!result.success) {
      rows.push({ ...report, issue: "invalid", details: [...new Set(result.error.issues.map(issue => String(issue.path[0])))] });
      continue;
    }
    const data = result.data;
    const invalid = [
      ...(!data.emails?.length ? ["emails"] : []),
      ...(!canSaveContractorPhone(data.phone) ? ["phone"] : []),
      ...(!canSaveContactPhones(data.contacts) ? ["contacts"] : []),
      ...(data.website_url && !contractorUrl.safeParse(data.website_url).success ? ["website_url"] : []),
      ...(data.external_links?.some(link => link.kind !== "social") ? ["external_links"] : []),
    ];
    if (invalid.length) {
      rows.push({ ...report, issue: "invalid", details: invalid });
      continue;
    }
    if (data.cooperation_status === "prospective" && !isAdmin) {
      rows.push({ ...report, issue: "status" });
      continue;
    }

    const category = categories.find(item => normalized(item.name) === normalized(data.category));
    if (!category) {
      rows.push({ ...report, issue: "category", details: [data.category] });
      continue;
    }
    const subcategory = category.subcategories.find(item => normalized(item.name) === normalized(data.subcategory));
    if (data.subcategory && !subcategory) {
      rows.push({ ...report, issue: "subcategory", details: [data.subcategory] });
      continue;
    }
    const duplicates = findPotentialContractorDuplicates(data, matches);
    if (duplicates.length) {
      rows.push({ ...report, issue: "duplicate", details: [...new Set(duplicates.map(match => match.name))] });
      continue;
    }

    rows.push(report);
    ready.push({ values: data, categoryId: category.id, subcategoryId: subcategory?.id ?? null });
    matches.push({ ...data, id: `csv:${row}` });
  }

  return { rows, ready };
}
