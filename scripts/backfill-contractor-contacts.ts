import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { z } from "zod";
import { previewContractorBackfill } from "../src/lib/contractor-backfill";

const [mode, rawStudioId, manifestPath] = process.argv.slice(2);
const studioId = z.uuid().parse(rawStudioId);
if (!manifestPath || (mode !== "preview" && mode !== "apply")) {
  throw new Error("Usage: backfill-contractor-contacts.ts <preview|apply> <studio UUID> <manifest.json>");
}

const status = z.object({ API_URL: z.url(), DB_URL: z.url() })
  .parse(JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  })));
const api = new URL(status.API_URL);
const database = new URL(status.DB_URL);
const loopback = ["localhost", "127.0.0.1", "[::1]"];
if (api.protocol !== "http:" || database.protocol !== "postgresql:" || !loopback.includes(api.hostname) || !loopback.includes(database.hostname)) {
  throw new Error("Contractor contact backfill requires the local Supabase CLI stack");
}

const env = {
  PATH: process.env.PATH,
  NODE_ENV: process.env.NODE_ENV ?? "development",
  PGHOST: database.hostname.replace(/^\[|\]$/gu, ""),
  PGPORT: database.port,
  PGUSER: decodeURIComponent(database.username),
  PGPASSWORD: decodeURIComponent(database.password),
  PGDATABASE: decodeURIComponent(database.pathname.slice(1)),
  PGCONNECT_TIMEOUT: "5",
};

function query(sql: string) {
  return execFileSync("psql", ["--no-psqlrc", "--quiet", "--tuples-only", "--no-align", "--set", "ON_ERROR_STOP=1"], {
    env, input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

function sqlText(value: string) {
  return `convert_from(decode('${Buffer.from(value).toString("base64")}', 'base64'), 'UTF8')`;
}

const rowSchema = z.object({
  id: z.uuid(), name: z.string(), description: z.string().nullable(), phone: z.string().nullable(),
  emails: z.array(z.string()), contacts: z.unknown(), updated_at: z.string(),
});
const digest = (source: string | null) => createHash("sha256").update(source ?? "").digest("hex");

function loadRows(contractorId?: string) {
  const predicate = contractorId ? `and c.id = '${z.uuid().parse(contractorId)}'` : "and c.description is not null";
  return z.array(rowSchema).parse(JSON.parse(query(`
    select coalesce(jsonb_agg(to_jsonb(entry) order by entry.id), '[]'::jsonb)
    from (
      select c.id, c.name, c.description, c.phone, c.emails, c.contacts, c.updated_at
      from public.contractors c join public.contractor_categories category on category.id = c.category_id
      where category.studio_id = '${studioId}' ${predicate}
    ) as entry;
  `)));
}

async function run() {
  if (mode === "preview") {
    const records = loadRows().map((row) => ({
      id: row.id, name: row.name, source: digest(row.description), updatedAt: row.updated_at,
      ...previewContractorBackfill(row), approved: false,
    }));
    await writeFile(manifestPath, JSON.stringify({ studioId, records }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    console.log(`Preview written for ${records.length} records. No changes were applied.`);
    return;
  }

  const manifest = z.object({
    studioId: z.literal(studioId),
    records: z.array(z.object({
      id: z.uuid(), source: z.string(), updatedAt: z.string(), approved: z.boolean(), fields: z.record(z.string(), z.unknown()),
    })),
  }).parse(JSON.parse(await readFile(manifestPath, "utf8")));
  let applied = 0;
  let changed = 0;
  for (const entry of manifest.records.filter((record) => record.approved)) {
    const [current] = loadRows(entry.id);
    if (!current || digest(current.description) !== entry.source || current.updated_at !== entry.updatedAt) {
      changed++;
      continue;
    }
    const { fields } = previewContractorBackfill(current);
    if (!Object.keys(fields).length || JSON.stringify(fields) !== JSON.stringify(entry.fields)) {
      changed++;
      continue;
    }
    const saved = query(`
      update public.contractors c
      set phone = coalesce(patch.value->>'phone', c.phone),
          emails = case when patch.value ? 'emails'
            then array(select jsonb_array_elements_text(patch.value->'emails')) else c.emails end,
          contacts = coalesce(patch.value->'contacts', c.contacts)
      from public.contractor_categories category, (select ${sqlText(JSON.stringify(fields))}::jsonb as value) patch
      where category.id = c.category_id and category.studio_id = '${studioId}'
        and c.id = '${current.id}' and c.updated_at = ${sqlText(current.updated_at)}::timestamptz
        and c.description is not distinct from ${current.description === null ? "null" : sqlText(current.description)}
        and (not (patch.value ? 'phone') or nullif(btrim(c.phone), '') is null)
        and (not (patch.value ? 'emails') or cardinality(c.emails) = 0)
        and (not (patch.value ? 'contacts') or c.contacts = '[]'::jsonb)
      returning c.id;
    `);
    if (saved) applied++;
    else changed++;
  }
  console.log(`Applied ${applied} reviewed records. Skipped ${changed} changed or empty records.`);
}

void run().catch(() => {
  console.error("Contractor backfill failed. Check the local database, manifest and target path.");
  process.exitCode = 1;
});
