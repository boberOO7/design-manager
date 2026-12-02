import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import en from "../../../messages/en.json";
import uk from "../../../messages/uk.json";
import { selectMessages } from "../../i18n/message-scopes";

const workspacePath = new URL("./leads-workspace.tsx", import.meta.url);
const presentationPath = new URL("./crm-list-presentation.tsx", import.meta.url);
const actionsPath = new URL("../../app/(app)/crm/actions.ts", import.meta.url);
const metadataControlsPath = new URL("../projects/project-metadata-controls.tsx", import.meta.url);
const cityComboboxPath = new URL("../projects/city-combobox.tsx", import.meta.url);
const projectFormPath = new URL("../projects/project-form.tsx", import.meta.url);

describe("CRM leads workspace contract", () => {
  for (const [locale, messages] of [["en", en], ["uk", uk]] as const) {
    it(`resolves every literal lead UI key from the scoped client messages in ${locale}`, async () => {
      const workspace = await readFile(workspacePath, "utf8");
      const translate = createTranslator({ locale, messages: selectMessages(messages, "crm"), namespace: "Crm", onError: (error) => { throw error; } });
      for (const [, key] of workspace.matchAll(/\bt\("([^"]+)"/g)) {
        expect(translate.has(key), key).toBe(true);
      }
      for (const key of ["leads.columns.status", "leads.columns.responsible", "leads.columns.followUp", "fields.firstContact", "recordActions"]) {
        expect(translate(key), key).not.toBe(`Crm.${key}`);
      }
    });
  }

  it("reuses Project metadata controls and defaults new lead location to Ukraine", async () => {
    const [workspace, controls] = await Promise.all([readFile(workspacePath, "utf8"), readFile(metadataControlsPath, "utf8")]);
    expect(workspace).toContain("ProjectCountrySelect");
    expect(workspace).toContain("ProjectTypeSelect");
    expect(workspace).toContain("<CityCombobox");
    expect(controls).toContain('defaults.countryCode ?? "UA"');
    expect(controls).toContain('if (value !== "other") setProjectTypeCustom("")');
  });

  it("opens an accessible row into detail before editing", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain('aria-label={t("leads.openRecord"');
    expect(workspace).toContain('type="button"');
    expect(workspace).toContain("isNestedInteractiveTarget");
    expect(workspace).toContain('setView("detail")');
    expect(workspace).toContain('setView("edit")');
    expect(workspace).toContain("<LeadDetail");
  });

  it("keeps contact actions in detail and delete in a confirmed overflow action", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("mailto:");
    expect(workspace).toContain("tel:");
    expect(workspace).toContain("<Popover.Root");
    expect(workspace).toContain("window.confirm");
    expect(workspace).toContain("headerActions=");
    expect(workspace).toContain("<History");
    expect(workspace).not.toContain("<footer");
    expect(workspace).not.toContain("ExternalLink");
  });

  it("edits status directly and opens lifecycle history outside the detail body", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("updateLeadStatus");
    expect(workspace).toContain("loadLeadHistory");
    expect(workspace).toContain('setView("history")');
    expect(workspace).toContain("<LeadHistoryPanel");
    expect(workspace).not.toContain('name="status"');
    expect(workspace).toContain("disabled={statusPending || Boolean(lead.project_id)}");
    expect(workspace).toContain('t("status.linkedProjectLocked")');
    expect(en.Crm.status.linkedProjectLocked).toBeTruthy();
    expect(uk.Crm.status.linkedProjectLocked).toBeTruthy();
    expect(await readFile(presentationPath, "utf8")).toContain("getCrmLeadStatusBadgeStyle");
    expect(workspace).toContain("<LeadStatusLabel status={item.status}");
    expect(workspace).toContain("<LeadStatusLabel status={value}");
  });

  it("explains when a follow-up date cannot schedule a reminder", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("!lead.responsible_admin_id ?");
    expect(en.Crm.reminder.needsResponsible).toBeTruthy();
    expect(uk.Crm.reminder.needsResponsible).toBeTruthy();
  });

  it("schedules and reschedules in one compact dialog without replacing lead details", async () => {
    const [workspace, actions] = await Promise.all([readFile(workspacePath, "utf8"), readFile(actionsPath, "utf8")]);
    const followUpDialog = workspace.slice(workspace.indexOf("function LeadFollowUpDialog"), workspace.indexOf("function LeadHeaderActions"));
    expect(workspace).toContain("getCrmFollowUpQuickChoice");
    expect(workspace).toContain('<TimePicker name="next_contact_time"');
    expect(workspace).toContain("timeError={state.fieldErrors?.next_contact_time}");
    expect(workspace).toContain("aria-invalid={Boolean(timeError)}");
    expect(workspace).toContain("isCrmFollowUpOverdue");
    expect(workspace).toContain('onFollowUpAction("complete")');
    expect(workspace).toContain('onFollowUpAction("cancel")');
    expect(workspace).toContain("function LeadFollowUpDialog");
    expect(workspace).toContain('mode === "reschedule" ? lead.next_contact_at : null');
    expect(workspace).toContain("lead.next_contact_at ? <FollowUpTime value={lead.next_contact_at} locale={locale} /> : null");
    expect(workspace).toContain('setFollowUpMode(lead.next_contact_at ? "reschedule" : "schedule")');
    expect(workspace).toContain('onSave={(followUp) => changeFollowUp("schedule", followUp)}');
    expect(followUpDialog).not.toContain("AdminField");
    expect(followUpDialog).not.toContain("NotesField");
    expect(followUpDialog).not.toContain("ProjectTypeSelect");
    expect(actions).toContain('action: z.literal("schedule")');
    expect(actions).toContain("resolveCrmFollowUpAt(parsed.data.date, parsed.data.time)");
    expect(actions).toContain('query.neq("status", "invalid")');
    expect(uk.Crm.followUp.scheduleTitle).toBe("Запланувати контакт");
    expect(uk.Crm.followUp.scheduleAction).toBe("Запланувати");
    expect(uk.Crm.followUp.rescheduleTitle).toBe("Перенести контакт");
    expect(uk.Crm.followUp.rescheduleAction).toBe("Перенести");
    expect(Object.keys(en.Crm.followUp).sort()).toEqual(Object.keys(uk.Crm.followUp).sort());
  });

  it("offers an optional current-admin overdue filter using the shared attention rule", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("filterCrmLeadsNeedingAttention(matchingLeads, currentUserId)");
    expect(workspace).toContain("attentionOnly ? attentionLeads : matchingLeads");
    const presentation = await readFile(presentationPath, "utf8");
    expect(presentation).toContain("aria-pressed={attentionOnly}");
    expect(presentation).toContain("!attentionOnly && attentionCount === 0");
    expect(presentation).toContain('t("filters.needsAttention", { count: loading ? "—" : attentionCount })');
    expect(workspace).toContain("attentionCount={attentionLeads.length}");
    expect(workspace).toContain('updateCrmListFilter("attention", attentionOnly ? "" : "1")');
    expect(Object.keys(en.Crm.filters).sort()).toEqual(Object.keys(uk.Crm.filters).sort());
  });

  it("supports structured invalid leads without project conversion", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("CRM_LEAD_INVALID_REASONS.map");
    expect(workspace).toContain('lead.status === "lost" || lead.status === "invalid"');
    expect(uk.Crm.leadStatus.invalid).toBe("Хибний");
    expect(Object.keys(en.Crm.invalidReason).sort()).toEqual(Object.keys(uk.Crm.invalidReason).sort());
  });

  it("uses aligned shared city and date controls in the Lead form", async () => {
    const [workspace, cityCombobox, projectForm] = await Promise.all([
      readFile(workspacePath, "utf8"),
      readFile(cityComboboxPath, "utf8"),
      readFile(projectFormPath, "utf8"),
    ]);
    expect(cityCombobox).toContain('cn("relative", className)');
    expect(projectForm).toContain('<CityCombobox className="mt-2"');
    expect(workspace).toContain('<DatePicker name="first_contact_date"');
    expect(workspace).toContain('name="next_contact_date"');
    expect(workspace).not.toContain('name="first_contact_date" label={t("fields.firstContact")} type="date"');
  });

  it("uses localized source options and icon-led detail fields", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("CRM_LEAD_SOURCE_KEYS.map");
    expect(workspace).toContain('source === "other"');
    expect(workspace).toContain('name="source_custom"');
    for (const icon of ["Building2", "CircleDot", "Mail", "Phone", "Megaphone", "UserRound", "Shapes", "MapPin", "Ruler", "Banknote", "CalendarDays", "FileText", "StickyNote"]) {
      expect(workspace).toContain(`icon={${icon}}`);
    }
    expect(workspace).toContain("text-[var(--ui-text)]");
    expect(workspace).toContain("text-[var(--ui-text-muted)]");
    const expectedKeys = ["notSpecified", "website", "instagram", "referral", "partner", "other"];
    expect(Object.keys(en.Crm.sourceOptions)).toEqual(expectedKeys);
    expect(Object.keys(uk.Crm.sourceOptions)).toEqual(expectedKeys);
    expect(Object.values(en.Crm.sourceOptions).every(Boolean)).toBe(true);
    expect(Object.values(uk.Crm.sourceOptions).every(Boolean)).toBe(true);
  });

  it("reuses the Project form for atomic Lead conversion and aligns field values under labels", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    expect(workspace).toContain("<LeadConversionForm projectOptions={projectOptions} action={createProjectFromLead.bind(null, lead.id)}");
    expect(workspace).toContain("const { members, templates } = use(projectOptions)");
    expect(workspace).toContain("<ProjectForm {...props} members={members} templates={templates}");
    expect(workspace).toContain("getLeadProjectDefaults(lead, defaultStartDate)");
    expect(workspace).toContain("client_name: lead.client_name");
    expect(workspace).toContain("description: lead.request_description ?? undefined");
    expect(workspace).toContain('if (lead.status === "lost" || lead.status === "invalid") return null');
    expect(workspace).toContain("function LeadProjectAction");
    expect(workspace).toContain("if (lead.project_id)");
    expect(workspace).not.toContain("conversionDirty");
    expect(workspace).not.toContain('projectForm("discardChanges")');
    expect(workspace).toContain("ml-[1.625rem]");
    expect(workspace).not.toContain('className="mt-0.5 size-4 text-[var(--ui-text-muted)]"');
    expect(en.Crm.conversion.action).toBeTruthy();
    expect(uk.Crm.conversion.action).toBeTruthy();
    expect(Object.keys(en.Crm.conversion).sort()).toEqual(Object.keys(uk.Crm.conversion).sort());
    expect(Object.keys(en.Crm.history).sort()).toEqual(Object.keys(uk.Crm.history).sort());
    expect(uk.Crm.leadStatus.won).toBe("Виграно");
  });

  it("keeps the proposal in the header with icon-only tools and uses structured contact and budget inputs", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    const headerStart = workspace.indexOf("function LeadHeaderActions");
    const detailStart = workspace.indexOf("function LeadDetail");
    const header = workspace.slice(headerStart, workspace.indexOf("function LeadProjectAction"));
    const detail = workspace.slice(detailStart, workspace.indexOf("function LeadHistoryPanel"));
    expect(header).not.toContain("<LeadProjectAction");
    expect(header).toContain('onClick={onProposal}');
    expect(header).toContain('<Tooltip content={t("edit")}');
    expect(header).not.toContain('<span className="hidden sm:inline">{t("edit")}</span>');
    expect(workspace).not.toContain('t("leads.detailDescription")');
    expect(detail).not.toContain('t("conversion.openProject")');
    expect(detail).not.toContain('t("conversion.action")');
    expect(workspace).toContain("<PhoneInput");
    expect(workspace).toContain('autoComplete="off"');
    expect(workspace).toContain('name="budget_amount"');
    expect(workspace).toContain('name="budget_currency"');
    expect(Object.keys(en.Crm.fields).sort()).toEqual(Object.keys(uk.Crm.fields).sort());
  });

  it("opens or creates a project directly from the compact list without a redundant lead menu", async () => {
    const workspace = await readFile(workspacePath, "utf8");
    const table = workspace.slice(workspace.indexOf("<table"), workspace.indexOf("</table>"));
    const projectAction = workspace.slice(workspace.indexOf("function LeadProjectAction"), workspace.indexOf("function LeadDetail"));
    expect(table).toContain('<LeadProjectAction lead={item} onConvert={openConversion} />');
    expect(table).not.toContain("<Popover");
    expect(workspace).not.toContain("LeadRowActions");
    expect(table).toContain('href={`tel:${item.phone}`}');
    expect(table).toContain('t("fields.firstContact")');
    expect(table).toContain('dateTime={item.first_contact_date}>{formatDate(item.first_contact_date, locale)}');
    expect(table).toContain('imageUrl={item.responsibleAdmin.avatar_url}');
    expect(table).toContain('<CrmTableHead section="leads" />');
    expect(await readFile(presentationPath, "utf8")).toContain('<span className="sr-only">{t("recordActions")}</span>');
    expect(workspace).toContain('function openConversion(item: CrmLead)');
    expect(workspace).toContain('setView("convert")');
    expect(projectAction).toContain('if (lead.project_id)');
    expect(projectAction).toContain('if (lead.status === "lost" || lead.status === "invalid") return null');
    expect(projectAction).toContain('event.stopPropagation()');
    expect(projectAction).toContain('href={`/projects/${lead.project_id}`}');
  });

  it("keeps browser autofill out of Lead contact fields and uses a compact themed currency trigger", async () => {
    const [workspace, actionForm, cityCombobox] = await Promise.all([
      readFile(workspacePath, "utf8"),
      readFile(new URL("./action-form.tsx", import.meta.url), "utf8"),
      readFile(cityComboboxPath, "utf8"),
    ]);
    expect(actionForm).toContain('autoComplete="off"');
    expect(actionForm).toContain("noValidate");
    expect(actionForm).toContain("[aria-invalid='true']");
    expect(workspace).toContain('<TextField name="email" label={t("fields.email")} type="email" autoComplete="off"');
    expect(workspace).toContain('<PhoneInput autoComplete="off"');
    expect(cityCombobox).toContain('autoComplete="off"');
    expect(workspace).toContain('contentMinWidth="natural"');
    expect(workspace).toContain('min-w-0 flex-1 rounded-r-none');
    expect(workspace).toContain('data-currency-code className="text-[var(--ui-text-muted)]"');
    expect(workspace).not.toContain('[&_[data-currency-code]]:hidden');
    expect(workspace).toContain('bg-[var(--ui-action-primary)]');
    expect(workspace).toContain('text-[var(--ui-action-primary-text)]');
  });

  it("renders responsible administrators with the shared avatar Select pattern", async () => {
    const [fields, crmQuery] = await Promise.all([
      readFile(new URL("./crm-fields.tsx", import.meta.url), "utf8"),
      readFile(new URL("../../data/queries/crm.ts", import.meta.url), "utf8"),
    ]);
    expect(fields).toContain('import { UserAvatar } from "@/components/ui/user-avatar"');
    expect(fields).toContain('textValue={admin.name}');
    expect(fields).toContain('imageUrl={admin.avatar_url}');
    expect(fields).toContain('size="boardCard"');
    expect(fields).toContain('<SelectItem value="">{emptyLabel}</SelectItem>');
    expect(crmQuery).toContain("full_name, avatar_url");
    expect(crmQuery).toContain("avatar_url: row.profile.avatar_url");
  });
});
