"use client";

import * as Popover from "@radix-ui/react-popover";
import { ArrowLeft, BookOpen, Check, ChevronRight, ContactRound, FolderOpen, Link2, LoaderCircle, Plus, Trash2, UserRoundPlus, X, type LucideIcon } from "lucide-react";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { createContractor, createContractorClassification, updateContractor } from "@/app/(app)/contractors/actions";
import { CityCombobox } from "@/components/projects/city-combobox";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormField, Input, inputClassName } from "@/components/ui/form-field";
import { AutoResizeTextarea } from "@/components/ui/auto-resize-textarea";
import { PhoneInput } from "@/components/ui/phone-input";
import { Select, SelectItem } from "@/components/ui/select";
import type { Contractor, ContractorCategory } from "@/data/queries/contractors";
import { contractorLinkPresets, contractorOptionLabel, contractorSegments, contractorSources, findContractorOption, type ContractorOption } from "@/lib/contractor-options";
import { getCountryOptions } from "@/lib/countries";
import { cn } from "@/lib/utils";
import { CONTRACTOR_DESIGNER_RESOURCES, CONTRACTOR_KINDS, canSaveContractorPhone, contractorContactSchema, contractorEmail, displayContractorPhone, type ContractorContact, type ContractorLink } from "@/lib/contractor-profile";
import type { ContractorFormActionState, ContractorFormField } from "@/lib/validation/contractor";
import { ContractorDisclosure } from "./contractor-disclosure";
import styles from "./contractor-form.module.css";

type Props = {
  categories: ContractorCategory[];
  countryUsage: Readonly<Record<string, number>>;
  contractor: Contractor | null;
  isAdmin: boolean;
  isOpen: boolean;
  mode: "create" | "edit";
  onClose: () => void;
  onSuccess: (id: string) => void;
};

export function ContractorFormDialog(props: Props) {
  return props.isOpen ? <ContractorForm {...props} /> : null;
}

function FormSection({ label, hint, icon: Icon, children }: { label: string; hint: string; icon: LucideIcon; children: ReactNode }) {
  return <ContractorDisclosure title={<span className="flex min-w-0 items-center gap-3">
    <Icon aria-hidden="true" className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
    <span className="min-w-0"><span className="block">{label}</span>
      <span className="block text-xs font-normal text-[var(--ui-text-muted)]">{hint}</span>
    </span>
  </span>}>
    <div className="px-3 pb-4 pt-2">{children}</div>
  </ContractorDisclosure>;
}

function ClassificationCreator({ label, disabled, onCreate }: {
  label: string;
  disabled?: boolean;
  onCreate: (name: string) => Promise<string | undefined>;
}) {
  const t = useTranslations("Contractors");
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);

  function changeOpen(value: boolean) {
    if (saving) return;
    if (value) {
      setName("");
      setError("");
    }
    setOpen(value);
  }

  async function submit() {
    if (!name.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const failure = await onCreate(name);
      if (failure) setError(failure);
      else setOpen(false);
    } catch {
      setError(t("profile.classificationFailed"));
    } finally {
      setSaving(false);
    }
  }

  return <Popover.Root open={open} onOpenChange={changeOpen}>
    <Popover.Trigger asChild>
      <Button ref={setTrigger} type="button" variant="outline" aria-label={label} title={label} disabled={disabled}
        className="size-11 sm:pointer-fine:size-9 shrink-0 p-0 data-[state=open]:border-[var(--ui-border-strong)] data-[state=open]:bg-[var(--ui-surface-muted)]">
        <Plus aria-hidden="true" className="size-4" />
      </Button>
    </Popover.Trigger>
    <Popover.Portal container={trigger?.closest<HTMLElement>("[role='dialog']")}>
      <Popover.Content className={`${styles.classificationPopover} z-[80] w-72 max-w-[calc(100vw-2rem)] rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-2 shadow-[var(--ui-shadow-popover)]`}
        align="end" sideOffset={6} collisionPadding={12} aria-label={label} aria-busy={saving} inert={!open}
        onOpenAutoFocus={(event) => { event.preventDefault(); input.current?.focus({ preventScroll: true }); }}
        onEscapeKeyDown={(event) => { event.preventDefault(); changeOpen(false); }}>
        <div className="flex items-center gap-1.5">
          <input ref={input} aria-label={label} aria-invalid={Boolean(error) || undefined} placeholder={label} maxLength={100} value={name}
            className={cn(inputClassName, "h-10 min-w-0")} readOnly={saving}
            onChange={(event) => { setName(event.target.value); setError(""); }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void submit();
            }}
          />
          <Button type="button" size="sm" className="size-10 shrink-0 p-0" aria-label={t("profile.createClassification")}
            title={t("profile.createClassification")} disabled={saving || !name.trim()} onClick={() => void submit()}>
            {saving ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : <Check aria-hidden="true" className="size-4" />}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="size-10 shrink-0 p-0" aria-label={t("cancel")} title={t("cancel")}
            disabled={saving} onClick={() => changeOpen(false)}><X aria-hidden="true" className="size-4" /></Button>
        </div>
        {error ? <p role="alert" className="mt-2 px-1 text-xs text-[var(--ui-danger-text)]">{error}</p> : null}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

function ContractorPresetField({ name, label, initialValue, options, error }: {
  name: "contact_source" | "price_segment";
  label: string;
  initialValue: string;
  options: readonly ContractorOption[];
  error?: string;
}) {
  const t = useTranslations("Contractors.profile");
  const locale = useLocale();
  const [choice, setChoice] = useState<string>(() => {
    if (!initialValue) return "";
    return findContractorOption(options, initialValue)?.value ?? "custom";
  });
  const [value, setValue] = useState(initialValue);
  const [customValue, setCustomValue] = useState(choice === "custom" ? initialValue : "");
  return <div className="min-w-0 space-y-2">
    <FormField label={label} error={error}>
      <Select aria-label={label} aria-invalid={Boolean(error) || undefined} value={choice} onValueChange={next => {
        setChoice(next);
        if (next !== "custom") setValue(next);
      }}>
        <SelectItem value="">{t("unspecified")}</SelectItem>
        {options.map(option => <SelectItem key={option.value} value={option.value}>{contractorOptionLabel(option, locale)}</SelectItem>)}
        <SelectItem value="custom">{t("customValue")}</SelectItem>
      </Select>
    </FormField>
    {choice === "custom"
      ? <Input aria-label={t("customField", { field: label })} aria-invalid={Boolean(error) || undefined} name={name} maxLength={200} value={customValue}
          placeholder={t("customValue")} onChange={event => setCustomValue(event.target.value)} />
      : <input type="hidden" name={name} value={value} />}
  </div>;
}

function ContractorLinkFields({ initial, invalid, onRemove }: {
  initial: ContractorLink;
  invalid?: boolean;
  onRemove: () => void;
}) {
  const t = useTranslations("Contractors.profile");
  const locale = useLocale();
  const [choice, setChoice] = useState<string>(() => {
    const preset = findContractorOption(contractorLinkPresets, initial.label);
    return preset?.value ?? "social";
  });
  const [label, setLabel] = useState(initial.label);
  const preset = contractorLinkPresets.find(option => option.value === choice);
  return <div className="grid gap-2 border-b border-[var(--ui-border-subtle)] py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
    <FormField label={t("linkKind")}>
      <Select aria-label={t("linkKind")} value={choice} onValueChange={next => {
        const nextPreset = contractorLinkPresets.find(option => option.value === next);
        setChoice(next);
        if (nextPreset) setLabel(nextPreset.value);
        else if (preset) setLabel("");
      }}>
        {contractorLinkPresets.map(option => <SelectItem key={option.value} value={option.value}>{contractorOptionLabel(option, locale)}</SelectItem>)}
        <SelectItem value="social">{t("otherSocialLink")}</SelectItem>
      </Select>
    </FormField>
    <FormField label={t("linkUrl")}><Input type="url" name="link_url" maxLength={500} defaultValue={initial.url} placeholder="https://" aria-invalid={invalid} /></FormField>
    <input type="hidden" name="link_kind" value="social" />
    {preset ? <input type="hidden" name="link_label" value={label} /> :
      <FormField className="sm:col-span-2" label={t("linkLabel")}>
        <Input name="link_label" maxLength={200} value={label} onChange={event => setLabel(event.target.value)} aria-invalid={invalid} />
      </FormField>}
    <Button type="button" variant="ghost" size="sm" className="w-fit gap-2" onClick={onRemove}><Trash2 aria-hidden="true" className="size-4" />{t("removeLink")}</Button>
  </div>;
}

function ContractorForm({ categories: initialCategories, countryUsage, contractor, isAdmin, mode, onClose, onSuccess }: Props) {
  const t = useTranslations("Contractors");
  const locale = useLocale();
  const countryOptions = useMemo(() => getCountryOptions(locale, countryUsage), [locale, countryUsage]);
  const action = contractor ? updateContractor.bind(null, contractor.id) : createContractor;
  const [state, dispatch, pending] = useActionState(action, {} satisfies ContractorFormActionState);
  const [category, setCategory] = useState(contractor?.category.id ?? "");
  const [subcategory, setSubcategory] = useState(contractor?.subcategory?.id ?? "");
  const [categories, setCategories] = useState(initialCategories);
  const [country, setCountry] = useState(contractor?.country_code ?? "");
  const [city, setCity] = useState(contractor?.city ?? "");
  const [creatingClassification, setCreatingClassification] = useState(false);
  const [contactRows, setContactRows] = useState(() => (contractor?.contacts ?? []).map((value, key) => ({ value, key })));
  const [linkRows, setLinkRows] = useState(() => (contractor?.external_links ?? []).filter(link => link.kind === "social").map((value, key) => ({ value, key })));
  const nextContact = useRef(contactRows.length);
  const [personKey, setPersonKey] = useState<number | null>(null);
  const person = contactRows.find(row => row.key === personKey);
  const [contactProblem, setContactProblem] = useState<keyof ContractorContact | null>(null);
  const addPersonButton = useRef<HTMLButtonElement>(null);
  const companyEmailRequired = !contractor || contractor.emails.length > 0;
  const nextLink = useRef(linkRows.length);
  const form = useRef<HTMLFormElement>(null);
  const warning = useRef<HTMLDivElement>(null);

  useEffect(() => { if (state.contractorId) onSuccess(state.contractorId); }, [state.contractorId, onSuccess]);
  useEffect(() => {
    if (state.duplicates) {
      warning.current?.focus();
      return;
    }
    if (!state.fieldErrors) return;
    const frame = requestAnimationFrame(() => {
      flushSync(() => setPersonKey(null));
      const invalid = form.current?.querySelector<HTMLElement>("[aria-invalid='true']");
      const section = invalid?.closest("details");
      if (section) section.open = true;
      invalid?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [state.fieldErrors, state.duplicates]);

  function editPerson(key?: number) {
    const row = contactRows.find(item => item.key === key);
    const activeKey = row?.key ?? nextContact.current++;
    flushSync(() => {
      if (!row) setContactRows(current => [...current, { key: activeKey, value: { name: "" } }]);
      setContactProblem(null);
      setPersonKey(activeKey);
    });
    form.current?.querySelector<HTMLInputElement>('[data-contact-field="name"]')?.focus();
  }

  function updatePerson(field: keyof ContractorContact, value: string) {
    setContactProblem(null);
    setContactRows(current => current.map(row => row.key === personKey
      ? { ...row, value: { ...row.value, [field]: value } } : row));
  }

  function personPhoneAcceptsInput() {
    const input = form.current?.querySelector<HTMLInputElement>('[data-contact-field="phone"]');
    return !input || input.reportValidity();
  }

  function leavePerson(remove = false) {
    if (!remove && !personPhoneAcceptsInput()) return;
    flushSync(() => {
      setPersonKey(null);
      setContactProblem(null);
      if (remove || (person && !contractor?.contacts[person.key] && !Object.values(person.value).some(value => value?.trim()))) {
        setContactRows(current => current.filter(row => row.key !== personKey));
      }
    });
    const row = form.current?.querySelector<HTMLButtonElement>(`[data-person-key="${personKey}"]`);
    (row ?? addPersonButton.current)?.focus();
  }

  const error = (field: ContractorFormField) => state.fieldErrors?.[field];
  const invalid = (field: ContractorFormField) => error(field) ? true : undefined;
  const phoneExample = country === "PL" ? "+48 600 123 456" : country === "UA" ? "+380 (67) 123-45-67" : "+380… / +48…";
  const selectedCategory = categories.find((item) => item.id === category);
  const busy = pending || creatingClassification;

  function chooseCategory(id: string) {
    if (id === category) return;
    setCategory(id);
    setSubcategory("");
  }

  async function addClassification(type: "category" | "subcategory", name: string) {
    setCreatingClassification(true);
    try {
      const result = await createContractorClassification(name, type === "subcategory" ? category : undefined);
      if ("error" in result) return result.error ?? t("profile.classificationFailed");
      const saved = { id: result.id, name: result.name };
      if (type === "category") {
        setCategories((current) => current.some(({ id }) => id === saved.id) ? current : [...current, { ...saved, colorKey: "slate", subcategories: [] }]);
        chooseCategory(saved.id);
      } else {
        setCategories((current) => current.map((item) => item.id === category && !item.subcategories.some(({ id }) => id === saved.id)
          ? { ...item, subcategories: [...item.subcategories, saved] } : item));
        setSubcategory(saved.id);
      }
    } finally {
      setCreatingClassification(false);
    }
  }

  return <Dialog compact isOpen closeLabel={t("close")} closeDisabled={busy}
    className={cn("sm:max-w-[42rem]", person && "sm:max-w-[34rem]")}
    title={t(person ? "profile.person" : mode === "edit" ? "form.editTitle" : "form.createTitle")}
    onRequestClose={reason => { if (reason !== "outside" && !busy) onClose(); }}>
    <form ref={form} noValidate className="flex min-h-0 flex-col" onSubmit={(event) => {
      event.preventDefault();
      if (busy || !personPhoneAcceptsInput()) return;
      const emailsInput = event.currentTarget.elements.namedItem("emails");
      if (emailsInput instanceof HTMLTextAreaElement) {
        const addresses = emailsInput.value.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
        const message = companyEmailRequired && !addresses.length ? t("profile.emailRequired")
          : addresses.some(address => !contractorEmail.safeParse(address).success) ? t("profile.emailsInvalid") : "";
        emailsInput.setCustomValidity(message);
      }
      const companyInvalid = event.currentTarget.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("[data-company] :invalid:is(input,select,textarea)");
      if (companyInvalid) {
        flushSync(() => setPersonKey(null));
        const section = companyInvalid.closest("details");
        if (section) section.open = true;
        companyInvalid.reportValidity();
        return;
      }
      for (const row of contactRows) {
        if (row.key !== personKey && !contractor?.contacts[row.key] && !Object.values(row.value).some(value => value?.trim())) continue;
        const parsed = contractorContactSchema.safeParse({ ...row.value, email: row.value.email?.trim() });
        const phoneValid = canSaveContractorPhone(row.value.phone, contractor?.contacts[row.key]?.phone);
        if (!parsed.success || !phoneValid) {
          const path = parsed.success ? "phone" : parsed.error.issues[0]?.path[0];
          const field = path === "email" || path === "phone" || path === "position" ? path : "name";
          flushSync(() => { setPersonKey(row.key); setContactProblem(field); });
          const input = form.current?.querySelector<HTMLInputElement>(`[data-contact-field="${field}"]`);
          input?.focus();
          return;
        }
      }
      const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null;
      const fields = new FormData(event.currentTarget, submitter);
      for (const { value } of contactRows) {
        for (const field of ["name", "position", "phone", "email"] as const) fields.append(`contact_${field}`, value[field] ?? "");
      }
      startTransition(() => dispatch(fields));
    }}>
      <input type="hidden" name="profile_present" value="1" />
      <div className={cn(styles.body, "min-h-0 overflow-y-auto px-4 py-3 sm:px-5")}>
        <fieldset disabled={busy} className="min-w-0">
          <div hidden={Boolean(person)} data-company className="space-y-3">
            <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
              <FormField required label={t("form.companyName")} error={error("name")}>
                <Input name="name" required maxLength={200} data-dialog-initial-focus defaultValue={contractor?.name} aria-invalid={invalid("name")} />
              </FormField>
              <FormField required={companyEmailRequired} label={t("profile.companyEmail")} error={error("emails")}>
                <AutoResizeTextarea rows={1} name="emails" inputMode="email" autoCapitalize="none" spellCheck={false}
                  required={companyEmailRequired} defaultValue={contractor?.emails.join("\n")} aria-invalid={invalid("emails")}
                  onInput={event => event.currentTarget.setCustomValidity("")}
                  placeholder={t("profile.emailLinesHint")} />
              </FormField>
              <FormField required as="div" label={t("form.category")} error={error("category")}>
                <div className="flex gap-1.5">
                  <Select aria-label={t("form.category")} name="category" required value={category} onValueChange={chooseCategory} aria-invalid={invalid("category")} searchPlaceholder={t("profile.searchOptions")} placeholder={t("profile.selectCategory")}>
                    {categories.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                  </Select>
                  <ClassificationCreator label={t("profile.addCategory")} onCreate={(name) => addClassification("category", name)} />
                </div>
              </FormField>
              <FormField as="div" label={t("form.subcategory")} error={error("subcategory")}>
                <div className="flex gap-1.5">
                  <Select aria-label={t("form.subcategory")} disabled={!selectedCategory} name="subcategory" value={subcategory} onValueChange={setSubcategory} aria-invalid={invalid("subcategory")}>
                    <SelectItem value="">{t("profile.unspecified")}</SelectItem>
                    {selectedCategory?.subcategories.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
                  </Select>
                  <ClassificationCreator label={t("profile.addSubcategory")} disabled={!selectedCategory} onCreate={(name) => addClassification("subcategory", name)} />
                </div>
              </FormField>
              <FormField label={t("profile.country")} error={error("country_code")}>
                <Select aria-label={t("profile.country")} name="country_code" value={country} onValueChange={setCountry} searchPlaceholder={t("profile.searchOptions")} aria-invalid={invalid("country_code")}>
                  {countryOptions.filter(({ code }) => countryUsage[code]).map(({ code, label }) => <SelectItem key={code} value={code}>{label}</SelectItem>)}
                  <SelectItem value="">{t("profile.unspecified")}</SelectItem>
                  {countryOptions.filter(({ code }) => !countryUsage[code]).map(({ code, label }) => <SelectItem key={code} value={code}>{label}</SelectItem>)}
                </Select>
              </FormField>
              <FormField label={t("profile.city")} error={error("city")}>
                {country ? <CityCombobox key={country} name="city" countryCode={country} maxLength={200} value={city} onValueChange={setCity} invalid={invalid("city")} />
                  : <Input name="city" maxLength={200} value={city} onChange={(event) => setCity(event.target.value)} aria-invalid={invalid("city")} />}
              </FormField>
              <FormField label={t("profile.kind")} error={error("kind")}>
                <Select aria-label={t("profile.kind")} name="kind" defaultValue={contractor?.kind ?? ""}>
                  <SelectItem value="">{t("profile.unspecified")}</SelectItem>
                  {CONTRACTOR_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{t(`profile.kindLabels.${kind}`)}</SelectItem>)}
                </Select>
              </FormField>
              {isAdmin ? <FormField label={t("cooperation.label")} error={error("cooperation_status")}>
                <Select aria-label={t("cooperation.label")} name="cooperation_status" defaultValue={contractor?.cooperation_status ?? "verified"}>
                  <SelectItem value="verified">{t("cooperation.verified")}</SelectItem><SelectItem value="prospective">{t("cooperation.prospective")}</SelectItem>
                </Select>
              </FormField> : null}
            </div>
            {contactRows.length ? <section className="min-w-0">
              <h3 className="mb-1 text-sm font-medium text-[var(--ui-text-secondary)]">{t("profile.people")}</h3>
              <ul className="divide-y divide-[var(--ui-border-subtle)]">
                {contactRows.map(({ key, value }) => <li key={key}>
                  <button type="button" data-person-key={key} onClick={() => editPerson(key)}
                    className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]">
                    <ContactRound className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium">{value.name || t("profile.person")}</span>
                    <span className="max-w-[45%] truncate text-xs text-[var(--ui-text-muted)]">{value.phone ? displayContractorPhone(value.phone) : value.email || value.position}</span>
                    <ChevronRight className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                  </button>
                </li>)}
              </ul>
            </section> : null}
            <div className="divide-y divide-[var(--ui-border-subtle)] rounded-[var(--ui-radius-control)] border border-[var(--ui-border)]">
              <FormSection icon={ContactRound} label={t("profile.companyContacts")} hint={t("profile.contactsHint")}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField label={t("form.phone")} error={error("phone")}><PhoneInput international placeholder={phoneExample} overflowMessage={t("profile.phoneOverflow")} name="phone" defaultValue={contractor?.phone ?? ""} aria-invalid={invalid("phone")} /></FormField>
                  <FormField label={t("form.website")} error={error("website_url")}><Input type="url" name="website_url" defaultValue={contractor?.website_url ?? ""} placeholder="https://" aria-invalid={invalid("website_url")} /></FormField>
                </div>
              </FormSection>
              <FormSection icon={BookOpen} label={t("profile.about")} hint={t("profile.aboutHint")}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField className="sm:col-span-2" label={t("form.description")}><AutoResizeTextarea rows={2} name="description" defaultValue={contractor?.description ?? ""} /></FormField>
                  <ContractorPresetField label={t("profile.source")} name="contact_source" initialValue={contractor?.contact_source ?? ""} options={contractorSources} error={error("contact_source")} />
                  <ContractorPresetField label={t("profile.segment")} name="price_segment" initialValue={contractor?.price_segment ?? ""} options={contractorSegments} error={error("price_segment")} />
                  <FormField label={t("profile.brandLines")} error={error("brands")}><AutoResizeTextarea rows={1} name="brands" defaultValue={contractor?.brands.join("\n")} aria-invalid={invalid("brands")} /></FormField>
                  <FormField label={t("profile.tagLines")} error={error("tags")}><AutoResizeTextarea rows={1} name="tags" defaultValue={contractor?.tags.join("\n")} aria-invalid={invalid("tags")} /></FormField>
                </div>
              </FormSection>
              <FormSection icon={FolderOpen} label={t("profile.designerResources")} hint={t("profile.designerResourcesHint")}>
                <input type="hidden" name="designer_resources_present" value="1" />
                <div className="grid gap-x-4 sm:grid-cols-3">
                  {CONTRACTOR_DESIGNER_RESOURCES.map(resource => <label key={resource} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 text-sm text-[var(--ui-text-secondary)]">
                    <input type="checkbox" name="designer_resource" value={resource}
                      defaultChecked={contractor?.designer_resources.includes(resource)} aria-invalid={invalid("designer_resources")}
                      className="size-4 shrink-0 accent-[var(--ui-focus)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]" />
                    {t(`profile.designerResourceKinds.${resource}`)}
                  </label>)}
                </div>
                {error("designer_resources") ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error("designer_resources")}</p> : null}
              </FormSection>
              <FormSection icon={Link2} label={t("profile.links")} hint={t("profile.linksHint")}>
                <input type="hidden" name="social_links_present" value="1" />
                {linkRows.map(({ key, value }) => <ContractorLinkFields key={key} initial={value} invalid={invalid("external_links")}
                  onRemove={() => setLinkRows(current => current.filter(row => row.key !== key))} />)}
                {error("external_links") ? <p className="text-sm text-[var(--ui-danger-text)]">{error("external_links")}</p> : null}
                <Button type="button" variant="outline" size="sm" className="mt-3 gap-2" onClick={() => setLinkRows([...linkRows, { key: nextLink.current++, value: { label: "", url: "", kind: "social" } }])}><Plus aria-hidden="true" className="size-4" />{t("profile.addLink")}</Button>
              </FormSection>
            </div>
          </div>
          {person ? <div key={person.key} className={cn(styles.personEditor, "space-y-3")}>
            <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
              <FormField required label={t("profile.contactName")} error={contactProblem === "name" ? t("profile.personNameRequired") : undefined}>
                <Input required maxLength={200} autoComplete="off" value={person.value.name} data-contact-field="name" aria-invalid={contactProblem === "name" || undefined}
                  onChange={event => updatePerson("name", event.target.value)} />
              </FormField>
              <FormField label={t("form.phone")} error={contactProblem === "phone" ? t("validation.phoneInvalid") : undefined}>
                <PhoneInput international placeholder={phoneExample} overflowMessage={t("profile.phoneOverflow")} autoComplete="off" value={person.value.phone ?? ""} data-contact-field="phone"
                  aria-invalid={contactProblem === "phone" || undefined} onValueChange={value => updatePerson("phone", value)} />
              </FormField>
              <FormField label={t("profile.position")}><Input maxLength={200} value={person.value.position ?? ""} data-contact-field="position" onChange={event => updatePerson("position", event.target.value)} /></FormField>
              <FormField label={t("profile.email")} error={contactProblem === "email" ? t("profile.personEmailInvalid") : undefined}>
                <Input type="email" maxLength={200} autoComplete="off" value={person.value.email ?? ""} data-contact-field="email"
                  aria-invalid={contactProblem === "email" || undefined} onChange={event => updatePerson("email", event.target.value)} />
              </FormField>
            </div>
            {contractor?.contacts[person.key] || Object.values(person.value).some(Boolean) ? <Button type="button" size="sm" variant="ghost"
              className="gap-1.5 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-danger-text)]" onClick={() => leavePerson(true)}>
              <Trash2 className="size-3.5" aria-hidden="true" />{t("profile.removeContact")}
            </Button> : null}
          </div> : null}
        </fieldset>
        {state.formError ? <p role="alert" className="my-3 text-sm text-[var(--ui-danger-text)]">{state.formError}</p> : null}
        {state.duplicates ? <div ref={warning} tabIndex={-1} role="status" className="my-3 rounded-[var(--ui-radius-control)] border border-[var(--ui-warning-border)] bg-[var(--ui-warning-surface)] p-3 text-sm text-[var(--ui-warning-text)]">
          <p className="font-semibold">{t("profile.duplicates")}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">{state.duplicates.map((match) => <li key={match.id}>{match.name} · {match.reasons.map((reason) => t(`profile.duplicateFields.${reason}`)).join(", ")}</li>)}</ul>
        </div> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-[var(--ui-border)] px-3 py-1 sm:px-4 sm:py-1.5">
        {person ? <Button type="button" variant="ghost" size="compact" className="mr-auto gap-1.5 px-2" disabled={busy} onClick={() => leavePerson()}>
          <ArrowLeft aria-hidden="true" className="size-4" />{t("profile.toCompany")}
        </Button> : <Button ref={addPersonButton} type="button" variant="ghost" size="compact" className="mr-auto gap-1.5 px-2" disabled={busy} onClick={() => editPerson()}>
          <UserRoundPlus aria-hidden="true" className="size-4" /><span className="sm:hidden">{t("profile.addPersonShort")}</span><span className="hidden sm:inline">{t("profile.addContact")}</span>
        </Button>}
        <Button type="button" variant="outline" size="compact" className="hidden sm:inline-flex" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
        <Button type="submit" size="compact" name="duplicate_confirmation" value={state.duplicateConfirmation} disabled={busy}>
          {pending ? t("saving") : state.duplicates ? t("profile.saveDuplicate") : t(mode === "create" ? "add" : person ? "profile.saveContractor" : "save")}
        </Button>
      </div>
    </form>
  </Dialog>;
}
