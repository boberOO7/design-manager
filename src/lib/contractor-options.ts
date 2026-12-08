export type ContractorOption = { value: string; uk: string };

export const contractorSources = [
  { value: "Referral", uk: "Рекомендація" },
  { value: "Exhibition", uk: "Виставка" },
  { value: "Social media", uk: "Соцмережі" },
  { value: "Email", uk: "Електронна пошта" },
  { value: "Phone call", uk: "Дзвінок" },
  { value: "Showroom", uk: "Шоурум" },
  { value: "Search", uk: "Пошук" },
] as const satisfies readonly ContractorOption[];

export const contractorSegments = [
  { value: "Economy", uk: "Економ" },
  { value: "Mid-range", uk: "Середній" },
  { value: "Premium", uk: "Преміум" },
] as const satisfies readonly ContractorOption[];

export const contractorLinkPresets = [
  { value: "Instagram", uk: "Instagram", kind: "social" },
  { value: "Facebook", uk: "Facebook", kind: "social" },
] as const;

export function findContractorOption<T extends ContractorOption>(options: readonly T[], value: string) {
  const key = value.trim().toLowerCase();
  return options.find(option => option.value.toLowerCase() === key || option.uk.toLowerCase() === key);
}

export function contractorOptionLabel(option: ContractorOption, locale: string) {
  return locale.startsWith("uk") ? option.uk : option.value;
}

export function contractorStoredOptionLabel(options: readonly ContractorOption[], value: string, locale: string) {
  const option = findContractorOption(options, value);
  return option ? contractorOptionLabel(option, locale) : value;
}
