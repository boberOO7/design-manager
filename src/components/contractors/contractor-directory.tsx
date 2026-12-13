"use client";

import { ArrowDown, ArrowDownUp, ArrowUp, Ban, Check, ChevronLeft, ChevronRight, Download, FileUp, Layers, MoreHorizontal, Palette, Pencil, Plus, Search, ShieldCheck, Star, StarOff, Tags, Trash2, X } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { deleteContractor, deleteContractorCategory, renameContractorCategory, setContractorRecommendation, updateContractorCategoryColor } from "@/app/(app)/contractors/actions";
import { ContractorCompactRow, ContractorDirectoryContact, ContractorRatingLabel } from "./contractor-directory-contact";
import { ContractorCooperationIcon } from "./contractor-cooperation-icon";
import { ContractorWebLinks } from "./contractor-web-links";
import { ContractorFilterPanel } from "./contractor-filter-panel";
import { contractorRatingColor } from "./contractor-rating-color";
import { ContractorBlacklistBadge } from "./contractor-feedback";
import { contractorDirectoryPageSizes, defaultContractorView, useContractorDirectoryControls } from "./contractor-directory-controls";
import { LazyContractorFormDialog } from "./lazy-contractor-form";
import type { Contractor, ContractorCategory, ContractorDirectoryProjects } from "@/data/queries/contractors";
import { Button } from "@/components/ui/button";
import { SortableListHeader } from "@/components/shared/sortable-list-header";
import { listToolbarSearchClassName } from "@/components/shared/list-toolbar-search";
import Link from "next/link";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField, Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { contractorSegments, contractorSources, contractorStoredOptionLabel, findContractorOption } from "@/lib/contractor-options";
import { getContractorWebLinks } from "@/lib/contractor-web-links";
import { CONTRACTOR_DESIGNER_RESOURCES, CONTRACTOR_KINDS } from "@/lib/contractor-profile";
import { countCountryUsage, getCountryName, getCountryOptions } from "@/lib/countries";
import { changeContractorCategoryFilter, contractorSortColumns, filterContractors, getContractorSubcategories, sortContractors, type ContractorDirectorySort } from "@/lib/contractor-subcategory-presentation";
import { contractorCategoryColorKeys, getContractorCategoryBadgeClassName, getContractorCategoryColorLabel, type ContractorCategoryColorKey } from "@/lib/contractor-category-colors";
import { useLocale } from "next-intl";
import { Tooltip } from "@/components/ui/tooltip";

const contractorLinkHitArea = "after:absolute after:inset-0 after:cursor-pointer after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--ui-focus)]";

const filterOptionClassName = "h-11 grid-cols-[minmax(0,1fr)_1rem] py-2.5 sm:h-9 sm:py-1.5 [&>span:first-child]:order-last [&>span:last-child]:truncate";
const directoryMenuItem = "flex min-h-11 w-full items-center gap-2.5 whitespace-nowrap rounded-md px-3 text-left text-sm font-medium text-[var(--ui-text-secondary)] outline-none transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:bg-[var(--ui-surface-muted)] disabled:opacity-50 motion-reduce:transition-none sm:min-h-9";
const categoryBadgeClassName = "inline-flex max-w-full min-w-0 items-center rounded-md px-2 py-0.5 text-xs font-medium leading-4";
const ContractorCsvDialog = dynamic(() => import("./contractor-csv-dialog").then(module => module.ContractorCsvDialog));

type ContractorCategoryOverride = { colorKey?: ContractorCategoryColorKey; name?: string };

export function ContractorDirectory({ categories: initialCategories, contractors: initialContractors, projects, canEdit, isAdmin }: { categories: ContractorCategory[]; contractors: Contractor[]; projects: ContractorDirectoryProjects; canEdit: boolean; isAdmin: boolean }) {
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
  const filterTrigger = useRef<HTMLButtonElement>(null);
  const [view, updateView, { page: requestedPage, pageSize }] = useContractorDirectoryControls();
  const directoryRef = useRef<HTMLDivElement>(null);
  const nextResultId = useRef<string | null>(null);
  const { query, country, kind, city, segment, tag, blacklist, categoryId, subcategoryId, status, recommendedOnly, sort, source, resource, project, rating } = view;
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
  const [importOpen, setImportOpen] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [exporting, startExport] = useTransition();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [copiedContractorPhone, setCopiedContractorPhone] = useState<{ contractorId: string; phone: string } | null>(null);
  const copiedPhoneTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copiedPhoneTimeoutRef.current) clearTimeout(copiedPhoneTimeoutRef.current);
  }, []);

  const selectedFilterSubcategories = getContractorSubcategories(categories, categoryId);
  const manageCategoriesLabel = t("categoryManagement.trigger");
  const visible = useMemo(() => sortContractors(
    filterContractors(contractors, { ...view, project: projects.error ? "" : view.project, status: isAdmin ? view.status : "verified", locale }, projects.byContractor),
    projects.error && view.sort.column === "projects" ? defaultContractorView.sort : view.sort, locale, projects.byContractor,
  ), [contractors, view, isAdmin, locale, projects.byContractor, projects.error]);
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const pageStart = (page - 1) * pageSize;
  const rendered = visible.slice(pageStart, pageStart + pageSize);

  function changePage(nextPage: number) {
    nextResultId.current = visible[(nextPage - 1) * pageSize]?.id ?? null;
    updateView({ page: nextPage });
  }

  useEffect(() => {
    const id = nextResultId.current;
    nextResultId.current = null;
    if (id) {
      const links = directoryRef.current?.querySelectorAll<HTMLAnchorElement>(`a[href="/contractors/${id}"]`);
      Array.from(links ?? []).find(link => link.getClientRects().length)?.focus();
    }
  }, [page]);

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
    if (column === "created") return t("filterSections.sortCreated");
    if (column === "projects") return t("filterSections.sortProjects");
    if (column === "rating") return t("profile.sortRating");
    return t(`columns.${column}`);
  }

  function sortHeader(column: ContractorDirectorySort["column"]) {
    const active = sort.column === column;
    const nextDirection = active ? (sort.direction === "asc" ? "desc" : "asc") : column === "rating" ? "desc" : "asc";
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
      setCopiedContractorPhone({ contractorId, phone });
      if (copiedPhoneTimeoutRef.current) clearTimeout(copiedPhoneTimeoutRef.current);
      copiedPhoneTimeoutRef.current = setTimeout(() => setCopiedContractorPhone(null), 1800);
    } catch (error) {
      console.error("Unable to copy contractor phone", error);
    }
  }

  const ratingOptions = [
    { value: "unrated", label: t("profile.noRatings"), icon: <StarOff className="size-3.5 text-[var(--ui-text-muted)]" /> },
    ...[1, 2, 3, 4, 5].map(score => ({
      value: String(score),
      label: t("filterSections.ratingMinimum", { score }),
      icon: <span className="flex items-center gap-0.5" style={{ color: contractorRatingColor(score) }}>
        {[1, 2, 3, 4, 5].map(star => <Star key={star} className={`size-3 ${star <= score ? "fill-current" : "text-[var(--ui-text-muted)]"}`} />)}
      </span>,
    })),
  ];
  const resourceOptions = [
    { value: "any", label: t("filterSections.withResources") },
    { value: "none", label: t("filterSections.withoutResources") },
    ...CONTRACTOR_DESIGNER_RESOURCES.map(value => ({ value, label: t(`profile.designerResourceKinds.${value}`) })),
  ];
  const projectOptions = [
    { value: "any", label: t("filterSections.withProjects") },
    { value: "none", label: t("filterSections.withoutProjects") },
    ...[...projects.options].sort((a, b) => a.name.localeCompare(b.name, locale)).map(({ id, name }) => ({ value: id, label: name })),
    ...(project && !["any", "none"].includes(project) && !projects.options.some(item => item.id === project)
      ? [{ value: project, label: t("filterSections.projectUnavailable") }] : []),
  ];
  const activeKind = CONTRACTOR_KINDS.find(value => value === kind);
  const activeFilters = [
    { field: t("profile.country"), value: country && (country === "missing" ? t("profile.withoutCountry") : getCountryName(country, locale)), clear: () => updateView({ country: "" }) },
    { field: t("columns.category"), value: categories.find(category => category.id === categoryId)?.name ?? "", clear: () => changeCategoryFilter("") },
    { field: t("columns.subcategory"), value: selectedFilterSubcategories.find(item => item.id === subcategoryId)?.name ?? "", clear: () => updateView({ subcategoryId: "" }) },
    { field: t("profile.kind"), value: activeKind ? t(`profile.kindLabels.${activeKind}`) : "", clear: () => updateView({ kind: "" }) },
    { field: t("profile.city"), value: city, clear: () => updateView({ city: "" }) },
    { field: t("profile.segment"), value: contractorStoredOptionLabel(contractorSegments, segment, locale), clear: () => updateView({ segment: "" }) },
    { field: t("profile.source"), value: contractorStoredOptionLabel(contractorSources, source, locale), clear: () => updateView({ source: "" }) },
    { field: t("profile.rating"), value: ratingOptions.find(item => item.value === rating)?.label ?? "", clear: () => updateView({ rating: "" }) },
    { field: t("profile.designerResources"), value: resourceOptions.find(item => item.value === resource)?.label ?? "", clear: () => updateView({ resource: "" }) },
    { field: t("profile.projectTitle"), value: projectOptions.find(item => item.value === project)?.label ?? "", clear: () => updateView({ project: "" }) },
    { field: t("profile.tags"), value: tag, clear: () => updateView({ tag: "" }) },
    { field: t("cooperation.label"), value: isAdmin && status ? t(`cooperation.${status}`) : "", clear: () => updateView({ status: "" }) },
    { field: t("profile.manageBlacklist"), value: blacklist && t(blacklist === "only" ? "profile.blacklisted" : "profile.notBlacklisted"), clear: () => updateView({ blacklist: "" }) },
    { field: t("recommendation.label"), value: recommendedOnly ? t("recommendation.only") : "", clear: () => updateView({ recommendedOnly: false }) },
  ].filter(filter => filter.value);
  function values(items: (string | null)[]) {
    return [...new Set(items.filter((item): item is string => Boolean(item)))].sort((a, b) => a.localeCompare(b, locale));
  }
  const countryUsage = useMemo(() => countCountryUsage(initialContractors), [initialContractors]);
  const countries = useMemo(() => getCountryOptions(locale, countryUsage).filter(({ code }) => countryUsage[code]), [locale, countryUsage]);
  function clearFilters() {
    updateView({ ...defaultContractorView, query, sort });
  }

  const classificationFields = <>
    <FormField label={t("columns.category")}>
      <Select aria-label={t("columns.category")} value={categoryId} onValueChange={changeCategoryFilter}>
        <SelectItem value="">{t("allCategories")}</SelectItem>
        {categories.map(item => <SelectItem className={filterOptionClassName} key={item.id} value={item.id} textValue={item.name}>
          <span className="block min-w-0"><Tooltip content={item.name} onlyWhenTruncated="span">
            <span className={`${categoryBadgeClassName} ${getContractorCategoryBadgeClassName(item.colorKey)}`}>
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
  </>;
  const supplementalFields = [
    { label: t("profile.city"), all: t("profile.allCities"), value: city, key: "city",
      options: values(contractors.map(item => item.city)).map(value => ({ value, label: value })) },
    { label: t("profile.segment"), all: t("profile.allSegments"), value: segment, key: "segment",
      options: values(contractors.map(item => findContractorOption(contractorSegments, item.price_segment ?? "")?.value ?? item.price_segment))
        .map(value => ({ value, label: contractorStoredOptionLabel(contractorSegments, value, locale) })) },
    { label: t("profile.source"), all: t("filterSections.allSources"), value: source, key: "source",
      options: values(contractors.map(item => findContractorOption(contractorSources, item.contact_source ?? "")?.value ?? item.contact_source))
        .map(value => ({ value, label: contractorStoredOptionLabel(contractorSources, value, locale) })) },
    { label: t("profile.tags"), all: t("profile.allTags"), value: tag, key: "tag",
      options: values(contractors.flatMap(item => item.tags)).map(value => ({ value, label: value })) },
  ] as const;
  const cooperationFields = <>
    {isAdmin ? <FormField label={t("cooperation.label")}>
      <Select aria-label={t("cooperation.label")} value={status} onValueChange={value => {
        if (value === "" || value === "verified" || value === "prospective") updateView({ status: value });
      }}>
        <SelectItem value="">{t("cooperation.all")}</SelectItem>
        {(["verified", "prospective"] as const).map(status => <SelectItem key={status} value={status} textValue={t(`cooperation.${status}`)}>
          <FilterOptionLabel icon={<ContractorCooperationIcon status={status} />}>{t(`cooperation.${status}`)}</FilterOptionLabel>
        </SelectItem>)}
      </Select>
    </FormField> : null}
    <FormField label={t("profile.manageBlacklist")}>
      <Select aria-label={t("profile.manageBlacklist")} value={blacklist} onValueChange={blacklist => updateView({ blacklist })}>
        <SelectItem value="">{t("profile.blacklistAny")}</SelectItem>
        <SelectItem value="only" textValue={t("profile.blacklisted")}>
          <FilterOptionLabel icon={<Ban className="size-3.5 text-[var(--ui-danger-text)]" />}>{t("profile.blacklisted")}</FilterOptionLabel>
        </SelectItem>
        <SelectItem value="exclude" textValue={t("profile.notBlacklisted")}>
          <FilterOptionLabel icon={<ShieldCheck className="size-3.5 text-[var(--ui-success-text)]" />}>{t("profile.notBlacklisted")}</FilterOptionLabel>
        </SelectItem>
      </Select>
    </FormField>
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm text-[var(--ui-text-secondary)] sm:col-span-2 md:min-h-8">
      <input type="checkbox" checked={recommendedOnly} onChange={event => updateView({ recommendedOnly: event.target.checked })} className="size-4 accent-[var(--ui-focus)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]" />
      <FilterOptionLabel icon={<Star className={recommendedOnly ? "size-3.5 fill-current text-[var(--ui-rating-gold)]" : "size-3.5 text-[var(--ui-rating-gold)]"} />}>{t("recommendation.only")}</FilterOptionLabel>
    </label>
  </>;

  function optionField(label: string, all: string, value: string, options: readonly { value: string; label: string; icon?: ReactNode }[],
    onChange: (value: string) => void, search = false) {
    return <FormField label={label}>
      <Select aria-label={label} value={value} onValueChange={onChange} searchPlaceholder={search ? t("profile.searchOptions") : undefined}>
        <SelectItem value="">{all}</SelectItem>
        {options.map(item => <SelectItem key={item.value} value={item.value} textValue={item.label}>
          {item.icon ? <FilterOptionLabel icon={item.icon}>{item.label}</FilterOptionLabel> : item.label}
        </SelectItem>)}
      </Select>
    </FormField>;
  }

  const cityField = supplementalFields[0];
  const filterControls = <div className="min-h-0 divide-y divide-[var(--ui-border-subtle)] overflow-y-auto overscroll-contain px-4 md:[&_button[role=combobox]]:h-9">
    <div className="py-3">
      <FilterGroupTitle icon={<ArrowDownUp className="size-3.5" />} accent="bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]">{t("mobile.sortBy")}</FilterGroupTitle>
      <div className="flex min-w-0 gap-2">
        <Select aria-label={t("mobile.sortBy")} value={sort.column} onValueChange={value => {
          const column = contractorSortColumns.find(item => item === value);
          if (column) updateView({ sort: { column, direction: ["updated", "created", "rating", "projects"].includes(column) ? "desc" : "asc" } });
        }}>
          {contractorSortColumns.filter(column => column !== "projects" || !projects.error)
            .map(column => <SelectItem className={filterOptionClassName} key={column} value={column}>{sortLabel(column)}</SelectItem>)}
        </Select>
        <Button type="button" variant="outline" className="size-11 shrink-0 p-0 md:size-9" aria-label={common(sort.direction === "asc" ? "sortDescending" : "sortAscending")} aria-description={common(sort.direction === "asc" ? "sortedAscending" : "sortedDescending")} onClick={() => updateView({ sort: { ...sort, direction: sort.direction === "asc" ? "desc" : "asc" } })}>
          {sort.direction === "asc" ? <ArrowUp className="size-4" aria-hidden="true" /> : <ArrowDown className="size-4" aria-hidden="true" />}
        </Button>
      </div>
    </div>
    <DirectoryFilterGroup label={t("filterSections.classification")} icon={<Layers className="size-3.5" />} accent="bg-[var(--ui-info-surface)] text-[var(--ui-info-text)]">
      {classificationFields}
      {cityField.options.length || city ? optionField(cityField.label, cityField.all, city, cityField.options, city => updateView({ city }), true) : null}
    </DirectoryFilterGroup>
    <DirectoryFilterGroup label={t("filterSections.cooperation")} icon={<Star className="size-3.5" />} accent="bg-[var(--ui-warning-surface)] text-[var(--ui-warning-text)]">
      {optionField(t("profile.rating"), t("filterSections.allRatings"), rating, ratingOptions, rating => updateView({ rating }))}
      {cooperationFields}
    </DirectoryFilterGroup>
    <DirectoryFilterGroup label={t("filterSections.details")} icon={<Tags className="size-3.5" />} accent="bg-[var(--ui-category-purple-surface)] text-[var(--ui-category-purple-text)]">
      {supplementalFields.slice(1).filter(field => field.options.length || field.value).map(field =>
        <div key={field.key} className="min-w-0">{optionField(field.label, field.all, field.value, field.options, value => updateView({ [field.key]: value }), true)}</div>)}
      {optionField(t("profile.designerResources"), t("filterSections.allResources"), resource, resourceOptions, resource => updateView({ resource }))}
      {projects.error ? <p className="text-xs text-[var(--ui-text-muted)]">{t("filterSections.projectsUnavailable")}</p>
        : optionField(t("profile.projectTitle"), t("filterSections.allProjects"), project, projectOptions, project => updateView({ project }), true)}
    </DirectoryFilterGroup>
  </div>;

  return <>
    <div data-contractor-directory ref={directoryRef} className="@container min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <div data-list-toolbar className="flex flex-wrap items-center gap-x-1 gap-y-2 border-b border-[var(--ui-border-subtle)] p-3 @min-[22rem]:gap-2 sm:gap-3">
        <div className="contents @min-[49rem]:flex @min-[49rem]:min-w-0 @min-[49rem]:flex-1 @min-[49rem]:items-center @min-[49rem]:gap-3">
          <label className={`${listToolbarSearchClassName} max-w-none basis-full @min-[49rem]:w-56 @min-[49rem]:basis-auto @min-[60rem]:w-72`}>
            <span className="sr-only">{t("searchLabel")}</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ui-text-muted)]" />
            <Input value={query} onChange={(event) => updateView({ query: event.target.value })} className="pl-9" placeholder={t("searchPlaceholder")} type="search" />
          </label>
          <Select aria-label={t("profile.country")} popoverClassName="min-w-52" className="w-auto min-w-0 flex-1 @max-[32rem]:grid-cols-[minmax(0,1fr)_1.25rem] @max-[32rem]:[&>span:first-child]:px-2 @max-[32rem]:[&>span:last-child]:w-5 @max-[32rem]:[&>span:last-child]:border-0 @min-[49rem]:w-40 @min-[49rem]:flex-none @min-[60rem]:w-48" value={country}
            onValueChange={country => updateView({ country })} searchPlaceholder={t("profile.searchOptions")}>
            <SelectItem className={filterOptionClassName} value="">{t("profile.allCountries")}</SelectItem>
            {countries.map(({ code, label }) => <SelectItem className={filterOptionClassName} key={code} value={code}>{label}</SelectItem>)}
            {contractors.some((item) => !item.country_code) ? <SelectItem className={filterOptionClassName} value="missing">{t("profile.withoutCountry")}</SelectItem> : null}
          </Select>
          <ContractorFilterPanel triggerRef={filterTrigger} activeCount={activeFilters.length} resultCount={visible.length} onReset={clearFilters}>
            {filterControls}
          </ContractorFilterPanel>
        </div>
        <div className="contents @min-[49rem]:flex @min-[49rem]:shrink-0 @min-[49rem]:items-center @min-[49rem]:gap-2">
          {canEdit ? <Button type="button" onClick={openCreate} aria-label={t("add")} title={t("add")} className="size-11 gap-2 p-0 @min-[32rem]:w-auto @min-[32rem]:px-4"><Plus className="size-4 shrink-0" aria-hidden="true" /><span className="hidden @min-[32rem]:inline">{t("add")}</span></Button> : null}
          {canEdit ? <Popover.Root open={categoryMenuOpen} onOpenChange={setCategoryMenuOpen}>
            <Popover.Trigger asChild>
              <Button ref={menuTrigger} type="button" variant="outline" className="size-11 shrink-0 border-[var(--ui-border)] p-0 data-[state=open]:bg-[var(--ui-surface-muted)]" aria-label={t("actions")}>
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={8} className="z-50 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1.5 shadow-[var(--ui-shadow-panel)]"
                onCloseAutoFocus={event => { if (importOpen) event.preventDefault(); }}>
                <button type="button" className={directoryMenuItem} onClick={() => { setCategoryMenuOpen(false); setImportOpen(true); }}>
                  <FileUp className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />{t("csv.import")}
                </button>
                <button type="button" disabled={!visible.length || exporting} aria-busy={exporting} className={directoryMenuItem} onClick={() => {
                  setExportError(false);
                  startExport(async () => {
                    try {
                      const { downloadContractors } = await import("./contractor-csv-dialog");
                      downloadContractors(visible);
                    } catch {
                      setExportError(true);
                    } finally {
                      setCategoryMenuOpen(false);
                    }
                  });
                }}>
                  <Download className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />{t("csv.export")}
                </button>
                {isAdmin ? <button type="button" onClick={() => { setCategoryMenuOpen(false); setCategoryError(""); setManagingCategories(true); }} className={directoryMenuItem}>
                  <Palette className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />{manageCategoriesLabel}
                </button> : null}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root> : null}
        </div>
      </div>
      {activeFilters.length > 0 ? <div role="group" aria-label={t("activeFilters")} className="flex min-w-0 flex-wrap gap-1.5 border-b border-[var(--ui-border-subtle)] px-3 py-2">
        {activeFilters.map(({ field, value, clear }) => <button key={field} type="button"
          aria-label={t("removeFilter", { field, value })} title={t("removeFilter", { field, value })}
          className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md bg-[var(--ui-surface-muted)] px-2 text-xs font-medium text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none sm:min-h-7"
          onClick={event => {
            const next = event.currentTarget.nextElementSibling ?? event.currentTarget.previousElementSibling;
            clear();
            (next instanceof HTMLButtonElement ? next : filterTrigger.current)?.focus();
          }}>
          <span className="truncate">{value}</span><X className="size-3 shrink-0" aria-hidden="true" />
        </button>)}
      </div> : null}
      {recommendationError ? <p role="alert" className="px-4 py-2 text-sm text-[var(--ui-danger-text)]">{recommendationError}</p> : null}
      {exportError ? <p role="alert" className="px-4 py-2 text-sm text-[var(--ui-danger-text)]">{t("csv.errors.export")}</p> : null}

      {visible.length ? <div data-contractor-results className="contents">
        <ul className="min-w-0 divide-y divide-[var(--ui-border-subtle)] @min-[49rem]:hidden">
          {rendered.map(contractor => <ContractorCompactRow key={contractor.id} contractor={contractor} query={query} />)}
        </ul>
        <div className="hidden @min-[49rem]:block">
        <table className="w-full table-fixed text-left text-sm">
          <colgroup>
            <col className="w-10" />
            <col className="w-[18%] @min-[68rem]:w-[19%]" />
            <col className="w-[15%] @min-[68rem]:w-[21%]" />
            <col className="w-[8%] @min-[68rem]:w-[12%]" />
            <col className="w-[5.5rem] @min-[68rem]:w-24" />
            <col />
            <col className="w-24 @min-[68rem]:w-[14%]" />
            {canEdit ? <col className={isAdmin ? "w-[4.75rem]" : "w-11"} /> : null}
          </colgroup>
          <thead className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] text-xs font-medium text-[var(--ui-text-muted)] [&_th]:font-medium">
            <tr><th scope="col" className="px-2 py-1"><span className="sr-only">{t("recommendation.label")}</span></th>{sortHeader("name")}{sortHeader("category")}{sortHeader("country")}{sortHeader("rating")}<th scope="col" className="px-3 py-1">{t("profile.contacts")}</th><th scope="col" className="px-3 py-1">{t("columns.webLinks")}</th>{canEdit ? <th scope="col" className="px-2 py-1 text-right"><span className="sr-only">{t("actions")}</span></th> : null}</tr>
          </thead>
          <tbody>
            {rendered.map((contractor) => <tr key={contractor.id} data-contractor-row className="group/row relative isolate h-11 border-b border-[var(--ui-border-subtle)] align-middle transition-[background-color] duration-200 last:border-b-0 hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none">
              <td className="align-middle pl-2 pr-0 py-0"><Tooltip content={contractor.cooperation_status === "prospective" ? t("recommendation.prospective") : isAdmin ? t(contractor.is_recommended ? "recommendation.remove" : "recommendation.add", { name: contractor.name }) : t(contractor.is_recommended ? "recommendation.yes" : "recommendation.no")}>
                {isAdmin ? <button type="button" aria-label={t(contractor.is_recommended ? "recommendation.remove" : "recommendation.add", { name: contractor.name })} aria-pressed={contractor.is_recommended} aria-disabled={contractor.cooperation_status === "prospective" || savingRecommendations.has(contractor.id)} aria-busy={savingRecommendations.has(contractor.id)} className={`relative z-10 flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none ${contractor.cooperation_status === "prospective" ? "cursor-not-allowed text-[var(--ui-text-muted)]" : contractor.is_recommended ? "text-[var(--ui-warning-text)] hover:bg-[var(--ui-surface-muted)]" : "text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)]"}`} onClick={(event) => { event.stopPropagation(); void toggleRecommendation(contractor); }}>
                  <Star aria-hidden="true" className="size-4" fill={contractor.is_recommended ? "currentColor" : "none"} />
                  {savingRecommendations.has(contractor.id) ? <span role="status" className="sr-only">{t("recommendation.saving", { name: contractor.name })}</span> : null}
                </button> : <span tabIndex={0} role="img" aria-label={t(contractor.is_recommended ? "recommendation.yes" : "recommendation.no")} className={`relative z-10 flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${contractor.is_recommended ? "text-[var(--ui-warning-text)]" : "text-[var(--ui-text-muted)]"}`}><Star aria-hidden="true" className="size-4" fill={contractor.is_recommended ? "currentColor" : "none"} /></span>}
              </Tooltip></td>
              <td className="min-w-0 px-3 py-0 align-middle">
                <DirectoryIdentity contractor={contractor} />
              </td>
              <td className="min-w-0 px-3 py-0 align-middle">
                <div className="flex min-w-0 items-center gap-2">
                  <span title={contractor.category.name} className={`${categoryBadgeClassName} ${getContractorCategoryBadgeClassName(contractor.category.colorKey)}`}>
                    <span className="min-w-0 truncate">{contractor.category.name}</span>
                  </span>
                  {contractor.subcategory ? <span className="min-w-0 truncate text-xs text-[var(--ui-text-muted)]" title={contractor.subcategory.name}>{contractor.subcategory.name}</span> : null}
                </div>
              </td>
              <td className="min-w-0 px-3 py-0 align-middle">
                <span className="block truncate text-[13px] leading-[18px] text-[var(--ui-text-secondary)]">
                  {contractor.country_code ? getCountryName(contractor.country_code, locale) : contractor.city || <span className="text-[var(--ui-text-muted)]">—</span>}
                </span>
                {((contractor.city && contractor.country_code) || contractor.kind) && <span className="block truncate text-xs leading-4 text-[var(--ui-text-muted)]">
                  {[contractor.country_code && contractor.city, contractor.kind && t(`profile.kindLabels.${contractor.kind}`)].filter(Boolean).join(" · ")}
                </span>}
              </td>
              <td className="px-3 py-0 align-middle"><ContractorRatingLabel rating={contractor.rating} showEmpty /></td>
              <td className="min-w-0 px-3 py-0 align-middle">
                <ContractorDirectoryContact contractor={contractor} query={query}
                  copiedPhone={copiedContractorPhone?.contractorId === contractor.id ? copiedContractorPhone.phone : null}
                  onCopy={phone => void copyContractorPhone(contractor.id, phone)} />
              </td>
              <td className="min-w-0 px-3 py-0 align-middle"><ContractorWebLinks name={contractor.name} links={getContractorWebLinks(contractor.website_url, contractor.external_links)} variant="table" /></td>
              {canEdit ? <td className="align-middle pl-0 pr-2 py-0"><div className="flex justify-end pointer-fine:opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 transition-opacity duration-150 motion-reduce:transition-none"><Tooltip content={t("edit")}><Button type="button" variant="ghost" size="sm" className="relative z-10 size-8 shrink-0 p-0 text-[var(--ui-text-muted)] transition-colors duration-150 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:bg-[var(--ui-surface-muted)] focus-visible:text-[var(--ui-text)] motion-reduce:transition-none" aria-label={t("editAria", { name: contractor.name })} onClick={() => openEdit(contractor)}><Pencil className="size-4" aria-hidden="true" /></Button></Tooltip>{isAdmin ? <Tooltip content={t("delete")}><Button type="button" variant="ghost" size="sm" aria-label={t("deleteAria", { name: contractor.name })} className="relative z-10 size-8 shrink-0 p-0 text-[var(--ui-text-muted)] transition-colors duration-150 hover:bg-[var(--ui-danger-surface)] hover:text-[var(--ui-danger-text)] focus-visible:bg-[var(--ui-danger-surface)] focus-visible:text-[var(--ui-danger-text)] motion-reduce:transition-none" onClick={() => { setDeleteError(""); setDeleting(contractor); }}><Trash2 className="size-4" aria-hidden="true" /></Button></Tooltip> : null}</div></td> : null}
            </tr>)}
          </tbody>
        </table>
      </div>
      <nav aria-label={t("pagination.label")} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-b-[calc(var(--ui-radius-panel)-1px)] border-t border-[var(--ui-border-subtle)] bg-[var(--ui-surface-subtle)] px-3 py-1.5 @min-[34rem]:grid-cols-[minmax(0,1fr)_auto_auto]">
        <span role="status" className="ui-numeric text-xs text-[var(--ui-text-secondary)]">
          {t("pagination.range", { start: pageStart + 1, end: pageStart + rendered.length, total: visible.length })}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--ui-text-secondary)]">{t("pagination.pageSize")}</span>
          <Select aria-label={t("pagination.pageSize")} value={String(pageSize)} variant="secondary" size="compact"
            className="ui-numeric h-11 w-20 gap-1.5 px-2.5 text-xs sm:h-8" onValueChange={value => {
              const size = contractorDirectoryPageSizes.find(option => String(option) === value);
              if (size !== undefined && size !== pageSize) updateView({ pageSize: size });
            }}>
            {contractorDirectoryPageSizes.map(size => <SelectItem key={size} value={String(size)}
              className="ui-numeric min-h-11 grid-cols-[minmax(0,1fr)_1rem] gap-1.5 px-1.5 py-1.5 text-left text-xs font-medium leading-4 sm:min-h-8 [&>span:first-child]:order-last">
              {size}
            </SelectItem>)}
          </Select>
        </div>
        {pageCount > 1 ? <div className="col-span-2 flex items-center justify-center gap-1 @min-[34rem]:col-span-1 @min-[34rem]:border-l @min-[34rem]:border-[var(--ui-border-subtle)] @min-[34rem]:pl-2">
          <Button type="button" size="compact" variant="ghost" className="size-11 p-0 disabled:opacity-35 sm:size-8" aria-label={t("pagination.previous")} disabled={page === 1} onClick={() => changePage(page - 1)}>
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Button>
          <span className="ui-numeric min-w-16 text-center text-xs text-[var(--ui-text-secondary)]">{t("pagination.position", { page, total: pageCount })}</span>
          <Button type="button" size="compact" variant="ghost" className="size-11 p-0 disabled:opacity-35 sm:size-8" aria-label={t("pagination.next")} disabled={page === pageCount} onClick={() => changePage(page + 1)}>
            <ChevronRight aria-hidden="true" className="size-4" />
          </Button>
        </div> : null}
      </nav>
      </div> : <EmptyState title={contractors.length ? t("empty.filteredTitle") : t("empty.title")} description={contractors.length ? t("empty.filteredDescription") : t("empty.description")} className="m-4" action={contractors.length ? <Button type="button" size="sm" variant="outline" onClick={() => updateView({ ...defaultContractorView, sort })}>{t("profile.clearSearch")}</Button> : undefined} />}
    </div>

    {importOpen ? <ContractorCsvDialog onClose={() => setImportOpen(false)} returnFocusRef={menuTrigger} /> : null}
    {formMode ? <LazyContractorFormDialog countryUsage={countryUsage} key={`${formMode}-${selected?.id ?? "new"}`} categories={categories} contractor={formMode === "edit" ? selected : null} isAdmin={isAdmin} isOpen mode={formMode} onClose={() => setFormMode(null)} onSuccess={(id) => { setFormMode(null); if (formMode === "create") router.push(`/contractors/${id}`); else router.refresh(); }} /> : null}
    <Dialog compact className="sm:max-w-md" closeDisabled={isDeleting} closeLabel={t("close")} description={deleting ? t("deleteDialog.description", { name: deleting.name }) : undefined} isOpen={Boolean(deleting)} onRequestClose={(reason) => { if (reason !== "outside" && !isDeleting) setDeleting(null); }} title={t("deleteDialog.title")}>
      <div className="p-4"><p className="text-sm text-[var(--ui-text-secondary)]">{t("deleteDialog.notice")}</p>{deleteError ? <p role="alert" className="mt-3 text-sm text-[var(--ui-danger-text)]">{deleteError}</p> : null}<div className="mt-4 flex justify-end gap-2"><Button type="button" variant="outline" disabled={isDeleting} onClick={() => setDeleting(null)}>{t("cancel")}</Button><Button type="button" className="bg-[var(--ui-danger-text)] text-white hover:bg-[var(--ui-danger-text)]/90" disabled={isDeleting} onClick={confirmDelete}>{isDeleting ? t("deleting") : t("delete")}</Button></div></div>
    </Dialog>
    <Dialog compact className="contractor-category-dialog" closeDisabled={Boolean(savingCategoryId)} closeLabel={t("close")} description={t("categoryManagement.description")} isOpen={managingCategories && !deletingCategory} onRequestClose={(reason) => { if (reason !== "outside" && !savingCategoryId) { cancelCategoryRename(); setManagingCategories(false); } }} title={t("categoryManagement.title")}>
      <div className="min-h-0 overflow-y-auto p-4 sm:p-6">
        <div data-category-palette className="space-y-2">{categories.map((item) => <section key={item.id} className="grid gap-3 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] p-3 sm:grid-cols-[minmax(12rem,1fr)_auto] sm:items-center">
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
          <div className="grid grid-cols-[repeat(auto-fit,minmax(2rem,1fr))] gap-1 border-t border-[var(--ui-border)] pt-3 sm:grid-cols-9 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0" role="radiogroup" aria-label={t("categoryManagement.colorLabel", { name: item.name })}>{contractorCategoryColorKeys.map((colorKey) => <button key={colorKey} type="button" role="radio" aria-checked={item.colorKey === colorKey} aria-label={getContractorCategoryColorLabel(colorKey, locale)} disabled={savingCategoryId !== null} onClick={() => void changeCategoryColor(item.id, colorKey)} className={`flex size-8 items-center justify-center rounded-[var(--ui-radius-control)] border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-50 ${item.colorKey === colorKey ? "ring-2 ring-[var(--ui-focus)] ring-offset-2" : "hover:bg-[var(--ui-surface-muted)]"} ${getContractorCategoryBadgeClassName(colorKey)}`}><span className="size-3 rounded-sm bg-current" aria-hidden="true" />{item.colorKey === colorKey && <Check aria-hidden="true" className="hidden size-3.5" />}</button>)}</div>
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

function FilterOptionLabel({ icon, children }: { icon: ReactNode; children: string }) {
  return <span className="flex min-w-0 items-center gap-2">
    <span aria-hidden="true" className="shrink-0">{icon}</span>
    <span className="min-w-0 truncate">{children}</span>
  </span>;
}

function FilterGroupTitle({ icon, accent, children }: { icon: ReactNode; accent: string; children: string }) {
  return <p aria-hidden="true" className="mb-2 flex items-center gap-2 text-sm font-semibold text-[var(--ui-text)]">
    <span className={`grid size-5 shrink-0 place-items-center rounded-md ${accent}`}>{icon}</span>
    {children}
  </p>;
}

function DirectoryFilterGroup({ label, icon, accent, children }: { label: string; icon: ReactNode; accent: string; children: ReactNode }) {
  return <fieldset className="min-w-0 py-3">
    <legend className="sr-only">{label}</legend>
    <FilterGroupTitle icon={icon} accent={accent}>{label}</FilterGroupTitle>
    <div className="grid min-w-0 gap-x-3 gap-y-2.5 sm:grid-cols-2">{children}</div>
  </fieldset>;
}

function DirectoryIdentity({ contractor }: { contractor: Contractor }) {
  const t = useTranslations("Contractors");
  const status = t(`cooperation.${contractor.cooperation_status}`);
  return <div className="flex min-w-0 items-center gap-1.5">
    <Link href={`/contractors/${contractor.id}`} title={contractor.name} prefetch={false}
      className={`min-w-0 truncate text-sm font-semibold leading-[18px] text-[var(--ui-text)] ${contractorLinkHitArea}`}>{contractor.name}</Link>
    <ContractorCooperationIcon status={contractor.cooperation_status} label={status} />
    {contractor.blacklist_reason ? <span className="shrink-0 whitespace-nowrap" title={t("profile.blacklisted")}><ContractorBlacklistBadge>
      <Ban aria-hidden="true" className="size-3 @min-[80rem]:hidden" />
      <span className="sr-only @min-[80rem]:not-sr-only">{t("profile.blacklisted")}</span>
    </ContractorBlacklistBadge></span> : null}
  </div>;
}
