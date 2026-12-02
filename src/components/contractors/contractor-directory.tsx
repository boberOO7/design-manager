"use client";

import { ArrowDown, ArrowUp, Check, ChevronRight, CircleCheck, Clock, Copy, ExternalLink, Phone, SlidersHorizontal, MoreHorizontal, Palette, Pencil, Plus, Search, Star, Trash2, X } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteContractor, deleteContractorCategory, renameContractorCategory, setContractorRecommendation, updateContractorCategoryColor } from "@/app/(app)/contractors/actions";
import { ContractorBlacklistBadge } from "./contractor-feedback";
import { defaultContractorView, useContractorDirectoryControls } from "./contractor-directory-controls";
import { ContractorFormDialog } from "./contractor-form";
import type { Contractor, ContractorCategory } from "@/data/queries/contractors";
import { Button } from "@/components/ui/button";
import { SortableListHeader } from "@/components/shared/sortable-list-header";
import { listToolbarSearchClassName } from "@/components/shared/list-toolbar-search";
import Link from "next/link";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField, Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { CONTRACTOR_KINDS, displayContractorPhone } from "@/lib/contractor-profile";
import { getCountryName } from "@/lib/countries";
import { changeContractorCategoryFilter, contractorSortColumns, filterContractors, getContractorSubcategories, sortContractors, type ContractorDirectorySort } from "@/lib/contractor-subcategory-presentation";
import { contractorCategoryColorKeys, getContractorCategoryBadgeClassName, getContractorCategoryColorLabel, type ContractorCategoryColorKey } from "@/lib/contractor-category-colors";
import { useLocale } from "next-intl";
import { Tooltip } from "@/components/ui/tooltip";

const contractorLinkHitArea = "after:absolute after:inset-0 after:cursor-pointer after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--ui-focus)]";

const filterOptionClassName = "h-11 grid-cols-[minmax(0,1fr)_1rem] py-2.5 sm:h-9 sm:py-1.5 [&>span:first-child]:order-last [&>span:last-child]:truncate";

type ContractorCategoryOverride = { colorKey?: ContractorCategoryColorKey; name?: string };

export function ContractorDirectory({ categories: initialCategories, contractors: initialContractors, canEdit, isAdmin }: { categories: ContractorCategory[]; contractors: Contractor[]; canEdit: boolean; isAdmin: boolean }) {
  const t = useTranslations("Contractors");
  const locale = useLocale();
  const common = useTranslations("Common");
  const router = useRouter();
  const [categoryOverrides, setCategoryOverrides] = useState<Record<string, ContractorCategoryOverride>>({});
  const [deletedCategoryIds, setDeletedCategoryIds] = useState<string[]>([]);
  const [recommendationOverrides, setRecommendationOverrides] = useState<Record<string, { value: boolean; updatedAt: string }>>({});
  const [savingRecommendations, setSavingRecommendations] = useState<Set<string>>(new Set());
  const pendingRecommendations = useRef(new Set<string>());
  const [recommendationError, setRecommendationError] = useState("");
  const categories = useMemo(() => initialCategories
    .filter((category) => !deletedCategoryIds.includes(category.id))
    .map((category) => ({ ...category, ...categoryOverrides[category.id] })), [categoryOverrides, deletedCategoryIds, initialCategories]);
  const contractors = useMemo(() => initialContractors.map((contractor) => ({
    ...contractor,
    is_recommended: contractor.cooperation_status === "verified" && (recommendationOverrides[contractor.id]?.updatedAt === contractor.updated_at ? recommendationOverrides[contractor.id].value : contractor.is_recommended),
    category: { ...contractor.category, ...categoryOverrides[contractor.category.id] },
  })), [categoryOverrides, initialContractors, recommendationOverrides]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [view, updateView] = useContractorDirectoryControls();
  const { query, country, kind, city, segment, tag, blacklist, categoryId, subcategoryId, status, recommendedOnly, sort } = view;
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [selected, setSelected] = useState<Contractor | null>(null);
  const [deleting, setDeleting] = useState<Contractor | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [managingCategories, setManagingCategories] = useState(false);
  const [savingCategoryId, setSavingCategoryId] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryNameDraft, setCategoryNameDraft] = useState("");
  const [categoryNameError, setCategoryNameError] = useState("");
  const [deletingCategory, setDeletingCategory] = useState<ContractorCategory | null>(null);
  const [deleteCategoryError, setDeleteCategoryError] = useState("");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [copiedContractorId, setCopiedContractorId] = useState<string | null>(null);
  const copiedPhoneTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedPhoneTimeoutRef.current) clearTimeout(copiedPhoneTimeoutRef.current);
  }, []);

  const selectedFilterSubcategories = getContractorSubcategories(categories, categoryId);
  const manageCategoriesLabel = t("categoryManagement.trigger");
  const visible = useMemo(() => {
    return sortContractors(filterContractors(contractors, { categoryId, subcategoryId, query, status: isAdmin ? status : "verified", recommendedOnly, country, kind, city, segment, tag, blacklist, locale }), sort, locale);
  }, [categoryId, contractors, isAdmin, locale, query, recommendedOnly, sort, status, subcategoryId, country, kind, city, segment, tag, blacklist]);

  async function toggleRecommendation(contractor: Contractor) {
    if (!isAdmin || contractor.cooperation_status !== "verified" || pendingRecommendations.current.has(contractor.id)) return;
    pendingRecommendations.current.add(contractor.id);
    setSavingRecommendations(new Set(pendingRecommendations.current));
    setRecommendationError("");
    setRecommendationOverrides((current) => ({ ...current, [contractor.id]: { value: !contractor.is_recommended, updatedAt: contractor.updated_at } }));
    try {
      const result = await setContractorRecommendation(contractor.id, !contractor.is_recommended);
      if (result.error) throw new Error(result.error);
    } catch {
      setRecommendationOverrides((current) => ({ ...current, [contractor.id]: { value: contractor.is_recommended, updatedAt: contractor.updated_at } }));
      setRecommendationError(`${contractor.name}: ${t("errors.recommendationFailed")}`);
    } finally {
      pendingRecommendations.current.delete(contractor.id);
      setSavingRecommendations(new Set(pendingRecommendations.current));
      router.refresh();
    }
  }

  function sortLabel(column: ContractorDirectorySort["column"]) {
    if (column === "country") return t("profile.sortCountry");
    if (column === "updated") return t("profile.sortUpdated");
    if (column === "rating") return t("profile.sortRating");
    return t(`columns.${column}`);
  }

  function sortHeader(column: ContractorDirectorySort["column"]) {
    const active = sort.column === column;
    const nextDirection = active && sort.direction === "asc" ? "desc" : "asc";
    return <th scope="col" aria-sort={active ? sort.direction === "asc" ? "ascending" : "descending" : undefined} className="px-3 py-1"><SortableListHeader active={active} direction={sort.direction} label={sortLabel(column)} nextDirection={nextDirection} onClick={() => updateView({ sort: { column, direction: nextDirection } })} /></th>;
  }

  function changeCategoryFilter(nextCategoryId: string) {
    const next = changeContractorCategoryFilter(categories, nextCategoryId, subcategoryId);
    updateView(next);
  }

  function openCreate() {
    setSelected(null);
    setFormMode("create");
  }

  function openEdit(contractor: Contractor) {
    setSelected(contractor);
    setFormMode("edit");
  }

  async function confirmDelete() {
    if (!deleting) return;
    setIsDeleting(true);
    setDeleteError("");
    const result = await deleteContractor(deleting.id);
    setIsDeleting(false);
    if (result.error) {
      setDeleteError(result.error);
      return;
    }
    setDeleting(null);
    router.refresh();
  }

  async function changeCategoryColor(categoryId: string, colorKey: ContractorCategoryColorKey) {
    setSavingCategoryId(categoryId);
    setCategoryError("");
    const result = await updateContractorCategoryColor(categoryId, colorKey);
    setSavingCategoryId(null);
    if (result.error) { setCategoryError(result.error); return; }
    setCategoryOverrides((current) => ({ ...current, [categoryId]: { ...current[categoryId], colorKey } }));
    router.refresh();
  }

  function beginCategoryRename(category: ContractorCategory) {
    setEditingCategoryId(category.id);
    setCategoryNameDraft(category.name);
    setCategoryNameError("");
  }

  function cancelCategoryRename() {
    setEditingCategoryId(null);
    setCategoryNameDraft("");
    setCategoryNameError("");
  }

  async function saveCategoryName(categoryId: string) {
    setSavingCategoryId(categoryId);
    setCategoryNameError("");
    const result = await renameContractorCategory(categoryId, categoryNameDraft);
    setSavingCategoryId(null);
    if (result.error || !result.name) { setCategoryNameError(result.error ?? t("categoryManagement.errors.renameFailed")); return; }
    setCategoryOverrides((current) => ({ ...current, [categoryId]: { ...current[categoryId], name: result.name } }));
    cancelCategoryRename();
    router.refresh();
  }

  async function confirmCategoryDelete() {
    if (!deletingCategory) return;
    setSavingCategoryId(deletingCategory.id);
    setDeleteCategoryError("");
    const result = await deleteContractorCategory(deletingCategory.id);
    setSavingCategoryId(null);
    if (result.error) { setDeleteCategoryError(result.error); return; }
    setDeletedCategoryIds((current) => [...current, deletingCategory.id]);
    if (categoryId === deletingCategory.id) changeCategoryFilter("");
    setDeletingCategory(null);
    router.refresh();
  }

  async function copyContractorPhone(contractorId: string, phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedContractorId(contractorId);
      if (copiedPhoneTimeoutRef.current) clearTimeout(copiedPhoneTimeoutRef.current);
      copiedPhoneTimeoutRef.current = setTimeout(() => setCopiedContractorId(null), 1800);
    } catch (error) {
      console.error("Unable to copy contractor phone", error);
    }
  }

  const activeFilterCount = [categoryId, subcategoryId, isAdmin && status, recommendedOnly, kind, city, segment, tag, blacklist].filter(Boolean).length;
  function values(items: (string | null)[]) {
    return [...new Set(items.filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, locale));
  }
  const countries = values(contractors.map((item) => item.country_code)).map((code) => ({ code, name: getCountryName(code, locale) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  function clearFilters() {
    updateView({ ...defaultContractorView, query, sort });
  }

  const filterFields = <>
    <FormField label={t("columns.category")}>
      <Select aria-label={t("columns.category")} value={categoryId} onValueChange={changeCategoryFilter}>
        <SelectItem value="">{t("allCategories")}</SelectItem>
        {categories.map(item => <SelectItem className={filterOptionClassName} key={item.id} value={item.id} textValue={item.name}>
          <span className="block min-w-0"><Tooltip content={item.name} onlyWhenTruncated="span">
            <span className={`inline-flex max-w-full min-w-0 items-center rounded-md px-2 py-0.5 text-xs font-medium leading-5 ${getContractorCategoryBadgeClassName(item.colorKey)}`}>
              <span className="min-w-0 truncate whitespace-nowrap">{item.name}</span>
            </span>
          </Tooltip></span>
        </SelectItem>)}
      </Select>
    </FormField>
    <FormField label={t("columns.subcategory")}>
      <Select aria-label={t("columns.subcategory")} value={subcategoryId} onValueChange={subcategoryId => updateView({ subcategoryId })} disabled={!selectedFilterSubcategories.length}>
        <SelectItem value="">{t("allSubcategories")}</SelectItem>
        {selectedFilterSubcategories.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
      </Select>
    </FormField>
    <FormField label={t("profile.kind")}>
      <Select className="[&_[data-select-label]]:whitespace-normal [&_[data-select-label]]:leading-tight" aria-label={t("profile.kind")} value={kind} onValueChange={kind => updateView({ kind })}>
        <SelectItem value="">{t("profile.allKinds")}</SelectItem>
        {CONTRACTOR_KINDS.map(item => <SelectItem value={item} key={item}>{t(`profile.kindLabels.${item}`)}</SelectItem>)}
      </Select>
    </FormField>
    {([
      { key: "city", all: "allCities", value: city, onChange: (value: string) => updateView({ city: value }), options: values(contractors.map(item => item.city)) },
      { key: "segment", all: "allSegments", value: segment, onChange: (value: string) => updateView({ segment: value }), options: values(contractors.map(item => item.price_segment)) },
      { key: "tags", all: "allTags", value: tag, onChange: (value: string) => updateView({ tag: value }), options: values(contractors.flatMap(item => item.tags)) },
    ] as const).filter(field => field.options.length || field.value).map(field => <FormField key={field.key} label={t(`profile.${field.key}`)}>
      <Select aria-label={t(`profile.${field.key}`)} value={field.value} onValueChange={field.onChange} searchPlaceholder={t("profile.searchOptions")}>
        <SelectItem value="">{t(`profile.${field.all}`)}</SelectItem>
        {field.options.map(item => <SelectItem value={item} key={item}>{item}</SelectItem>)}
      </Select>
    </FormField>)}
    {isAdmin ? <FormField label={t("cooperation.label")}>
      <Select aria-label={t("cooperation.label")} value={status} onValueChange={value => {
        if (value === "" || value === "verified" || value === "prospective") updateView({ status: value });
      }}>
        <SelectItem value="">{t("cooperation.all")}</SelectItem>
        <SelectItem value="verified">{t("cooperation.verified")}</SelectItem>
        <SelectItem value="prospective">{t("cooperation.prospective")}</SelectItem>
      </Select>
    </FormField> : null}
    <FormField label={t("profile.manageBlacklist")}>
      <Select aria-label={t("profile.manageBlacklist")} value={blacklist} onValueChange={blacklist => updateView({ blacklist })}>
        <SelectItem value="">{t("profile.blacklistAny")}</SelectItem>
        <SelectItem value="only">{t("profile.blacklisted")}</SelectItem>
        <SelectItem value="exclude">{t("profile.notBlacklisted")}</SelectItem>
      </Select>
    </FormField>
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[var(--ui-text-secondary)] sm:col-span-2">
      <input type="checkbox" checked={recommendedOnly} onChange={event => updateView({ recommendedOnly: event.target.checked })} className="size-4 accent-[var(--ui-focus)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]" />
      {t("recommendation.only")}
    </label>
  </>;

  return <>
    <div className="@container min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <div className="flex flex-wrap items-start gap-3 border-b border-[var(--ui-border-subtle)] p-4">
        <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3 xl:w-auto xl:flex-1">
          <label className={`${listToolbarSearchClassName} col-span-2 sm:w-72`}>
            <span className="sr-only">{t("searchLabel")}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-muted)]" />
            <Input value={query} onChange={(event) => updateView({ query: event.target.value })} className="pl-9" placeholder={t("searchPlaceholder")} type="search" />
          </label>
          <Select aria-label={t("profile.country")} className="w-full sm:w-48" value={country}
            onValueChange={country => updateView({ country })} searchPlaceholder={t("profile.searchOptions")}>
            <SelectItem className={filterOptionClassName} value="">{t("profile.allCountries")}</SelectItem>
            {countries.map(({ code, name }) => <SelectItem className={filterOptionClassName} key={code} value={code}>{name}</SelectItem>)}
            {contractors.some((item) => !item.country_code) ? <SelectItem className={filterOptionClassName} value="missing">{t("profile.withoutCountry")}</SelectItem> : null}
          </Select>
          <Button type="button" variant="outline" aria-label={t("mobile.filters")} onClick={() => setFiltersOpen(true)} className="h-11 gap-2 px-3">
            <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />{t("mobile.filtersShort")}{activeFilterCount ? <span className="ui-numeric text-xs">{activeFilterCount}</span> : null}
          </Button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canEdit ? <Button type="button" onClick={openCreate} className="h-11 gap-2"><Plus className="size-4 shrink-0" aria-hidden="true" />{t("add")}</Button> : null}
          {isAdmin ? <Popover.Root open={categoryMenuOpen} onOpenChange={setCategoryMenuOpen}>
            <Popover.Trigger asChild>
              <Button type="button" variant="outline" className="size-11 shrink-0 border-[var(--ui-border)] p-0 data-[state=open]:bg-[var(--ui-surface-muted)]" aria-label={manageCategoriesLabel}>
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={8} className="z-50 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1.5 shadow-[var(--ui-shadow-panel)]">
                <button type="button" onClick={() => { setCategoryMenuOpen(false); setCategoryError(""); setManagingCategories(true); }} className="flex min-h-11 w-full items-center gap-2.5 whitespace-nowrap rounded-[calc(var(--ui-radius-control)-0.25rem)] px-3 text-left text-sm font-medium text-[var(--ui-text-secondary)] outline-none transition-colors duration-150 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:bg-[var(--ui-surface-muted)] focus-visible:text-[var(--ui-text)] motion-reduce:transition-none sm:min-h-9">
                  <Palette className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />{manageCategoriesLabel}
                </button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root> : null}
        </div>
      </div>
      {recommendationError ? <p role="alert" className="px-4 py-2 text-sm text-[var(--ui-danger-text)]">{recommendationError}</p> : null}

      {visible.length ? <>
        <ul className="grid min-w-0 grid-cols-1 gap-3 rounded-b-[var(--ui-radius-panel)] bg-[var(--ui-surface-subtle)] p-3 @min-[49rem]:hidden">
          {visible.map(contractor => <li key={contractor.id} className="relative isolate min-w-0 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 transition-colors duration-150 focus-within:border-[var(--ui-border-strong)] hover:border-[var(--ui-border-strong)] motion-reduce:transition-none">
            <ContractorMobileCard contractor={contractor} />
          </li>)}
        </ul>
        <div className="hidden overflow-x-auto rounded-b-[var(--ui-radius-panel)] @min-[49rem]:block">
        <table className="w-full min-w-[48rem] table-fixed text-left text-sm">
          <colgroup>
            <col className="w-11" />
            <col className="w-[26%]" />
            <col className="w-[24%]" />
            <col className="w-[17%]" />
            <col />
            {canEdit ? <col className="w-24" /> : null}
          </colgroup>
          <thead className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] text-xs font-medium text-[var(--ui-text-muted)] [&_th]:font-medium">
            <tr><th scope="col" className="px-2 py-1"><span className="sr-only">{t("recommendation.label")}</span></th>{sortHeader("name")}{sortHeader("category")}{sortHeader("country")}<th scope="col" className="px-3 py-1">{t("profile.contacts")}</th>{canEdit ? <th scope="col" className="px-2 py-1 text-right"><span className="sr-only">{t("actions")}</span></th> : null}</tr>
          </thead>
          <tbody>
            {visible.map((contractor) => <tr key={contractor.id} className="relative isolate h-14 border-b border-[var(--ui-border-subtle)] align-middle transition-[background-color] duration-200 last:border-b-0 hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none">
              <td className="w-12 align-middle px-2 py-2"><Tooltip content={contractor.cooperation_status === "prospective" ? t("recommendation.prospective") : isAdmin ? t(contractor.is_recommended ? "recommendation.remove" : "recommendation.add", { name: contractor.name }) : t(contractor.is_recommended ? "recommendation.yes" : "recommendation.no")}>
                {isAdmin ? <button type="button" aria-label={t(contractor.is_recommended ? "recommendation.remove" : "recommendation.add", { name: contractor.name })} aria-pressed={contractor.is_recommended} aria-disabled={contractor.cooperation_status === "prospective" || savingRecommendations.has(contractor.id)} aria-busy={savingRecommendations.has(contractor.id)} className={`relative z-10 flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none ${contractor.cooperation_status === "prospective" ? "cursor-not-allowed text-[var(--ui-text-muted)]" : contractor.is_recommended ? "text-[var(--ui-warning-text)] hover:bg-[var(--ui-surface-muted)]" : "text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)]"}`} onClick={(event) => { event.stopPropagation(); void toggleRecommendation(contractor); }}>
                  <Star aria-hidden="true" className="size-4" fill={contractor.is_recommended ? "currentColor" : "none"} />
                  {savingRecommendations.has(contractor.id) ? <span role="status" className="sr-only">{t("recommendation.saving", { name: contractor.name })}</span> : null}
                </button> : <span tabIndex={0} role="img" aria-label={t(contractor.is_recommended ? "recommendation.yes" : "recommendation.no")} className={`relative z-10 flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${contractor.is_recommended ? "text-[var(--ui-warning-text)]" : "text-[var(--ui-text-muted)]"}`}><Star aria-hidden="true" className="size-4" fill={contractor.is_recommended ? "currentColor" : "none"} /></span>}
              </Tooltip></td>
              <td className="align-middle px-3 py-2 font-semibold text-[var(--ui-text)]">
                <Link href={`/contractors/${contractor.id}`} className={`inline-flex max-w-full items-center gap-1.5 rounded-sm [overflow-wrap:anywhere] ${contractorLinkHitArea}`}>
                  <span className="min-w-0">{contractor.name}</span>
                  <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-muted)]" />
                </Link>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-normal text-[var(--ui-text-muted)]">{t(`cooperation.${contractor.cooperation_status}`)}</span>
                  <ContractorRatingLabel contractor={contractor} />
                  {contractor.blacklist_reason ? <ContractorBlacklistBadge>{t("profile.blacklisted")}</ContractorBlacklistBadge> : null}
                </div>
              </td>
              <td className="align-middle px-3 py-2"><div className="flex flex-wrap gap-1 text-xs">
                <span className={`max-w-full rounded-md px-2 py-0.5 font-medium leading-5 [overflow-wrap:anywhere] ${getContractorCategoryBadgeClassName(contractor.category.colorKey)}`}>{contractor.category.name}</span>
                {contractor.subcategory ? <span className="max-w-full rounded-md bg-[var(--ui-surface-muted)] px-2 py-0.5 leading-5 text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{contractor.subcategory.name}</span> : null}
              </div></td>
              <td className="align-middle px-3 py-2 text-sm">
                {contractor.country_code ? <span className="block">{getCountryName(contractor.country_code, locale)}</span> : null}
                {contractor.city || contractor.kind ? <span className="block text-xs text-[var(--ui-text-muted)] [overflow-wrap:anywhere]">{[contractor.city, contractor.kind ? t(`profile.kindLabels.${contractor.kind}`) : null].filter(Boolean).join(" · ")}</span> : null}
                {!contractor.country_code && !contractor.city && !contractor.kind ? "—" : null}
              </td>
              <td className="align-middle px-3 py-2 text-[var(--ui-text-secondary)]">
                <div className="flex min-w-0 flex-wrap items-center gap-x-1">
                  {contractor.phone ? <><span className="ui-numeric text-sm">{displayContractorPhone(contractor.phone)}</span>
                    <button type="button" aria-label={copiedContractorId === contractor.id ? t("phoneCopied") : t("copyPhone", { phone: displayContractorPhone(contractor.phone) })}
                      className="relative z-10 flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)]"
                      onClick={() => { if (contractor.phone) void copyContractorPhone(contractor.id, contractor.phone); }}>{copiedContractorId === contractor.id ? <Check aria-hidden="true" className="size-4 text-[var(--ui-success-text)]" /> : <Copy aria-hidden="true" className="size-4" />}</button>
                    <span role="status" className="sr-only">{copiedContractorId === contractor.id ? t("phoneCopied") : ""}</span></> : null}
                {contractor.website_url ? <a href={contractor.website_url} target="_blank" rel="noopener noreferrer" aria-label={t("openLink", { name: contractor.name })}
                  className="relative z-10 inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-[var(--ui-radius-control)] px-2 text-xs text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none">
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" /><span className="truncate">{contractorWebsiteLabel(contractor.website_url)}</span>
                </a> : null}
                </div>
                {contractor.emails[0] ? <a href={`mailto:${contractor.emails[0]}`} className="relative z-10 block w-fit max-w-full rounded-sm text-xs text-[var(--ui-text-secondary)] [overflow-wrap:anywhere] transition-colors hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none">{contractor.emails[0]}</a> : null}
                {!contractor.phone && !contractor.website_url && !contractor.emails.length ? "—" : null}
              </td>
              {canEdit ? <td className="align-middle px-2 py-2"><div className="flex justify-end gap-1"><Tooltip content={t("edit")}><Button type="button" variant="ghost" size="sm" className="relative z-10 size-9 shrink-0 p-0 text-[var(--ui-text-muted)] transition-colors duration-150 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:bg-[var(--ui-surface-muted)] focus-visible:text-[var(--ui-text)] motion-reduce:transition-none" aria-label={t("editAria", { name: contractor.name })} onClick={() => openEdit(contractor)}><Pencil className="size-4" aria-hidden="true" /></Button></Tooltip>{isAdmin ? <Tooltip content={t("delete")}><Button type="button" variant="ghost" size="sm" aria-label={t("deleteAria", { name: contractor.name })} className="relative z-10 size-9 shrink-0 p-0 text-[var(--ui-text-muted)] transition-colors duration-150 hover:bg-[var(--ui-danger-surface)] hover:text-[var(--ui-danger-text)] focus-visible:bg-[var(--ui-danger-surface)] focus-visible:text-[var(--ui-danger-text)] motion-reduce:transition-none" onClick={() => { setDeleteError(""); setDeleting(contractor); }}><Trash2 className="size-4" aria-hidden="true" /></Button></Tooltip> : null}</div></td> : null}
            </tr>)}
          </tbody>
        </table>
      </div></> : <EmptyState title={contractors.length ? t("empty.filteredTitle") : t("empty.title")} description={contractors.length ? t("empty.filteredDescription") : t("empty.description")} className="m-4" action={contractors.length ? <Button type="button" size="sm" variant="outline" onClick={() => updateView({ ...defaultContractorView, sort })}>{t("profile.clearSearch")}</Button> : undefined} />}
    </div>

    <Dialog compact className="h-auto sm:max-w-[36rem]" isOpen={filtersOpen} onRequestClose={() => setFiltersOpen(false)} closeLabel={t("close")} title={t("mobile.filters")}>
      <div className="min-h-0 space-y-4 overflow-y-auto p-4">
        <div className="grid min-w-0 gap-x-3 gap-y-2.5 sm:grid-cols-2">{filterFields}</div>
        <div className="border-t border-[var(--ui-border)] pt-4">
          <p className="mb-2 text-sm font-medium text-[var(--ui-text-secondary)]">{t("mobile.sortBy")}</p>
          <div className="flex min-w-0 gap-2">
            <Select aria-label={t("mobile.sortBy")} value={sort.column} onValueChange={value => { const column = contractorSortColumns.find((item) => item === value); if (column) updateView({ sort: { column, direction: column === "updated" || column === "rating" ? "desc" : "asc" } }); }}>
              {contractorSortColumns.map(column => <SelectItem className={filterOptionClassName} key={column} value={column}>{sortLabel(column)}</SelectItem>)}
            </Select>
            <Button type="button" variant="outline" className="size-11 shrink-0 p-0" aria-label={common(sort.direction === "asc" ? "sortDescending" : "sortAscending")} aria-description={common(sort.direction === "asc" ? "sortedAscending" : "sortedDescending")} onClick={() => updateView({ sort: { ...sort, direction: sort.direction === "asc" ? "desc" : "asc" } })}>
              {sort.direction === "asc" ? <ArrowUp className="size-4" aria-hidden="true" /> : <ArrowDown className="size-4" aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--ui-border)] px-4 py-1.5">
        <Button type="button" size="compact" variant="ghost" disabled={!activeFilterCount && !country} onClick={clearFilters}>{t("profile.clearFilters")}</Button>
        <Button type="button" size="compact" onClick={() => setFiltersOpen(false)}>{t("mobile.showResults", { count: visible.length })}</Button>
      </div>
    </Dialog>
    <ContractorFormDialog key={`${formMode}-${selected?.id ?? "new"}`} categories={categories} contractor={formMode === "edit" ? selected : null} isAdmin={isAdmin} isOpen={formMode !== null} mode={formMode ?? "create"} onClose={() => setFormMode(null)} onSuccess={(id) => { setFormMode(null); if (formMode === "create") router.push(`/contractors/${id}`); else router.refresh(); }} />
    <Dialog compact className="sm:max-w-md" closeDisabled={isDeleting} closeLabel={t("close")} description={deleting ? t("deleteDialog.description", { name: deleting.name }) : undefined} isOpen={Boolean(deleting)} onRequestClose={(reason) => { if (reason !== "outside" && !isDeleting) setDeleting(null); }} title={t("deleteDialog.title")}>
      <div className="p-4"><p className="text-sm text-[var(--ui-text-secondary)]">{t("deleteDialog.notice")}</p>{deleteError ? <p role="alert" className="mt-3 text-sm text-[var(--ui-danger-text)]">{deleteError}</p> : null}<div className="mt-4 flex justify-end gap-2"><Button type="button" variant="outline" disabled={isDeleting} onClick={() => setDeleting(null)}>{t("cancel")}</Button><Button type="button" className="bg-[var(--ui-danger-text)] text-white hover:bg-[var(--ui-danger-text)]/90" disabled={isDeleting} onClick={confirmDelete}>{isDeleting ? t("deleting") : t("delete")}</Button></div></div>
    </Dialog>
    <Dialog compact closeDisabled={Boolean(savingCategoryId)} closeLabel={t("close")} description={t("categoryManagement.description")} isOpen={managingCategories && !deletingCategory} onRequestClose={(reason) => { if (reason !== "outside" && !savingCategoryId) { cancelCategoryRename(); setManagingCategories(false); } }} title={t("categoryManagement.title")}>
      <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
        <div className="space-y-2">{categories.map((item) => <section key={item.id} className="grid gap-3 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] p-3 sm:grid-cols-[minmax(12rem,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            {editingCategoryId === item.id ? <div className="flex min-w-0 items-center gap-1">
              <Input data-dialog-initial-focus aria-label={t("categoryManagement.nameLabel")} aria-invalid={Boolean(categoryNameError)} aria-describedby={categoryNameError ? `category-name-${item.id}-error` : undefined} className="min-w-0" maxLength={100} value={categoryNameDraft} disabled={savingCategoryId !== null} onChange={(event) => setCategoryNameDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void saveCategoryName(item.id); } else if (event.key === "Escape") { event.preventDefault(); cancelCategoryRename(); } }} />
              <Button type="button" variant="ghost" className="size-9 shrink-0 p-0 hover:bg-[var(--ui-surface-strong)]" disabled={savingCategoryId !== null} aria-label={t("categoryManagement.saveName", { name: item.name })} onClick={() => void saveCategoryName(item.id)}><Check className="size-4" aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" className="size-9 shrink-0 p-0 hover:bg-[var(--ui-surface-strong)]" disabled={savingCategoryId !== null} aria-label={t("categoryManagement.cancelRename")} onClick={cancelCategoryRename}><X className="size-4" aria-hidden="true" /></Button>
            </div> : <div className="flex min-w-0 items-center gap-1">
              <Tooltip content={item.name} onlyWhenTruncated><span tabIndex={0} className={`min-w-0 truncate rounded-md px-2 py-0.5 text-xs font-medium ${getContractorCategoryBadgeClassName(item.colorKey)}`}>{item.name}</span></Tooltip>
              <Button type="button" variant="ghost" className="size-9 shrink-0 p-0 hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)]" disabled={savingCategoryId !== null} aria-label={t("categoryManagement.rename", { name: item.name })} onClick={() => beginCategoryRename(item)}><Pencil className="size-4" aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" className="size-9 shrink-0 p-0 text-[var(--ui-danger-text)] hover:bg-[color-mix(in_srgb,var(--ui-danger-surface)_55%,var(--ui-surface))]" disabled={savingCategoryId !== null} aria-label={t("categoryManagement.delete", { name: item.name })} onClick={() => { setDeleteCategoryError(""); setDeletingCategory(item); }}><Trash2 className="size-4" aria-hidden="true" /></Button>
            </div>}
            {editingCategoryId === item.id && categoryNameError ? <p id={`category-name-${item.id}-error`} role="alert" className="mt-1.5 text-xs text-[var(--ui-danger-text)]">{categoryNameError}</p> : null}
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(2rem,1fr))] gap-1 border-t border-[var(--ui-border)] pt-3 sm:grid-cols-9 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0" role="radiogroup" aria-label={t("categoryManagement.colorLabel", { name: item.name })}>{contractorCategoryColorKeys.map((colorKey) => <button key={colorKey} type="button" role="radio" aria-checked={item.colorKey === colorKey} aria-label={getContractorCategoryColorLabel(colorKey, locale)} disabled={savingCategoryId !== null} onClick={() => void changeCategoryColor(item.id, colorKey)} className={`flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-50 ${item.colorKey === colorKey ? "ring-2 ring-[var(--ui-focus)] ring-offset-2" : "hover:bg-[var(--ui-surface-muted)]"} ${getContractorCategoryBadgeClassName(colorKey)}`}><span className="size-3 rounded-sm bg-current" aria-hidden="true" /></button>)}</div>
        </section>)}</div>
        {!categories.length ? <p className="text-sm text-[var(--ui-text-muted)]">{t("categoryManagement.empty")}</p> : null}
        {categoryError ? <p role="alert" className="mt-4 text-sm text-[var(--ui-danger-text)]">{categoryError}</p> : null}
      </div>
    </Dialog>
    <Dialog compact className="sm:max-w-md" closeDisabled={Boolean(savingCategoryId)} closeLabel={t("close")} description={deletingCategory ? t("categoryManagement.deleteDialog.description", { name: deletingCategory.name }) : undefined} isOpen={Boolean(deletingCategory)} onRequestClose={(reason) => { if (reason !== "outside" && !savingCategoryId) setDeletingCategory(null); }} title={t("categoryManagement.deleteDialog.title")}>
      <div className="p-4"><p className="text-sm text-[var(--ui-text-secondary)]">{t("categoryManagement.deleteDialog.notice")}</p>{deleteCategoryError ? <p role="alert" className="mt-3 text-sm text-[var(--ui-danger-text)]">{deleteCategoryError}</p> : null}<div className="mt-4 flex justify-end gap-2"><Button type="button" variant="outline" disabled={Boolean(savingCategoryId)} onClick={() => setDeletingCategory(null)}>{t("cancel")}</Button><Button type="button" className="bg-[var(--ui-danger-text)] text-white hover:bg-[var(--ui-danger-text)]/90" disabled={Boolean(savingCategoryId)} onClick={() => void confirmCategoryDelete()}>{savingCategoryId ? t("deleting") : t("delete")}</Button></div></div>
    </Dialog>
  </>;
}

function ContractorMobileMetadata({ contractor }: { contractor: Contractor }) {
  const t = useTranslations("Contractors");
  return <div className="space-y-2">
    <div className="flex min-w-0 flex-wrap items-start gap-1.5 text-xs leading-5">
      <span className={`max-w-full break-words rounded-md px-2 py-0.5 ${getContractorCategoryBadgeClassName(contractor.category.colorKey)}`}>{contractor.category.name}</span>
      {contractor.subcategory ? <span className="max-w-full break-words rounded-md bg-[var(--ui-surface-muted)] px-2 py-0.5 text-[var(--ui-text-secondary)]">{contractor.subcategory.name}</span> : null}
    </div>
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--ui-text-muted)]">
      <span className="inline-flex items-center gap-1.5">{contractor.cooperation_status === "verified" ? <CircleCheck className="size-3.5 text-[var(--ui-success-text)]" aria-hidden="true" /> : <Clock className="size-3.5" aria-hidden="true" />}{t(`cooperation.${contractor.cooperation_status}`)}</span>
      <ContractorRatingLabel contractor={contractor} />
      {contractor.is_recommended ? <span className="inline-flex items-center gap-1.5 text-[var(--ui-warning-text)]"><Star className="size-3.5" fill="currentColor" aria-hidden="true" />{t("recommendation.label")}</span> : null}
    </div>
  </div>;
}

function ContractorMobileCard({ contractor }: { contractor: Contractor }) {
  const t = useTranslations("Contractors");
  const locale = useLocale();
  return <article className="min-w-0 space-y-2">
    <Link href={`/contractors/${contractor.id}`} className={`flex min-h-8 w-full items-start justify-between gap-3 py-1 text-left after:rounded-[var(--ui-radius-control)] ${contractorLinkHitArea}`}>
      <h2 className="min-w-0 break-words text-sm font-semibold leading-5 text-[var(--ui-text)]">{contractor.name}</h2><ChevronRight className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
    </Link>
    {contractor.blacklist_reason ? <ContractorBlacklistBadge>{t("profile.blacklisted")}</ContractorBlacklistBadge> : null}
    <ContractorMobileMetadata contractor={contractor} />
    {contractor.country_code || contractor.city || contractor.kind ? <p className="text-xs text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">
      {[contractor.city, contractor.country_code ? getCountryName(contractor.country_code, locale) : null, contractor.kind ? t(`profile.kindLabels.${contractor.kind}`) : null].filter(Boolean).join(" · ")}
    </p> : null}
    {contractor.phone || contractor.website_url ? <div className="flex min-w-0 items-center gap-2">
      {contractor.phone ? <a href={`tel:${contractor.phone}`} className="relative z-10 flex min-h-11 w-fit min-w-0 items-center gap-2 rounded-[var(--ui-radius-control)] px-1 text-sm font-medium text-[var(--ui-text-secondary)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><Phone className="size-4 shrink-0" aria-hidden="true" /><span className="ui-numeric break-words">{displayContractorPhone(contractor.phone)}</span></a> : null}
      {contractor.website_url ? <a href={contractor.website_url} target="_blank" rel="noopener noreferrer" aria-label={t("openLink", { name: contractor.name })} className="relative z-10 flex min-h-11 min-w-0 items-center gap-2 rounded-[var(--ui-radius-control)] px-2 text-sm text-[var(--ui-text-secondary)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none"><ExternalLink className="size-4 shrink-0" aria-hidden="true" /><span className="max-w-[14rem] truncate">{contractorWebsiteLabel(contractor.website_url)}</span></a> : null}
    </div> : null}
    {contractor.emails[0] ? <a className="relative z-10 block w-fit max-w-full rounded-sm text-sm text-[var(--ui-text-secondary)] [overflow-wrap:anywhere] transition-colors hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none" href={`mailto:${contractor.emails[0]}`}>{contractor.emails[0]}</a> : null}
  </article>;
}

function contractorWebsiteLabel(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./u, "");
  } catch {
    return value;
  }
}

function ContractorRatingLabel({ contractor }: { contractor: Contractor }) {
  const locale = useLocale();
  const t = useTranslations("Contractors.profile");
  if (!contractor.rating) return null;
  const score = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(contractor.rating.average_score);
  return <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-text-secondary)]">
    <Star aria-hidden="true" className="size-3 text-[var(--ui-warning-text)]" />
    <span className="ui-numeric">{score}</span><span className="ui-numeric text-[var(--ui-text-muted)]" aria-hidden="true">({contractor.rating.rating_count})</span><span className="sr-only">{t("ratingCount", { count: contractor.rating.rating_count })}</span>
  </span>;
}
