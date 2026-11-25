"use client";

import { updateStudioMemberProfile } from "@/app/(app)/team/actions";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { CityCombobox } from "@/components/projects/city-combobox";
import { getCountryOptions } from "@/lib/countries";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import { PROFESSIONAL_ROLES } from "@/lib/validation/employee-invitation";
import {
  getProfileNameParts,
  STUDIO_ACCESS_ROLES,
  type StudioMemberProfileActionState,
  type StudioMemberProfileField,
} from "@/lib/validation/team-member-profile";
import type { SystemRole } from "@/types";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type RefObject } from "react";

export type StudioMemberProfileEditorProps = {
  birthDate: string | null;
  city: string | null;
  cityGeoNamesId: number | null;
  countryCode: string | null;
  fullName: string;
  isOpen: boolean;
  jobTitle: string | null;
  joinedAt: string | null;
  onRequestClose: () => void;
  onExited?: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  systemRole: SystemRole;
  userId: string;
};

export function StudioMemberProfileEditor({ birthDate, city: initialCity, cityGeoNamesId: initialCityGeoNamesId, countryCode: initialCountryCode, fullName, isOpen, jobTitle, joinedAt, onRequestClose, onExited, returnFocusRef, systemRole, userId }: StudioMemberProfileEditorProps) {
  const t = useTranslations("Team");
  const roles = useTranslations("Roles");
  const locale = useLocale();
  const account = useTranslations("Account");
  const router = useRouter();
  const hasRefreshedAfterSave = useRef(false);
  const [state, formAction, pending] = useActionState<StudioMemberProfileActionState, FormData>(updateStudioMemberProfile, {});
  const [countryCode, setCountryCode] = useState(initialCountryCode ?? "");
  const [city, setCity] = useState(initialCity ?? "");
  const [cityGeoNamesId, setCityGeoNamesId] = useState<number | undefined>(initialCityGeoNamesId ?? undefined);
  const { firstName, lastName } = getProfileNameParts(fullName);
  const countryOptions = getCountryOptions(locale);

  useEffect(() => {
    if (!state.success || hasRefreshedAfterSave.current) return;
    hasRefreshedAfterSave.current = true;
    onRequestClose();
    router.refresh();
  }, [onRequestClose, router, state.success]);

  const fieldError = (field: StudioMemberProfileField) => state.fieldErrors?.[field];
  const errorAttributes = (field: StudioMemberProfileField) => ({
    "aria-describedby": fieldError(field) ? `team-profile-${field}-error` : undefined,
    "aria-invalid": fieldError(field) ? (true as const) : undefined,
  });
  const dateErrorAttributes = (field: StudioMemberProfileField) => ({
    "aria-describedby": fieldError(field) ? `team-profile-${field}-error` : undefined,
  });

  const closeDrawer = () => { if (!pending) onRequestClose(); };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const values = new FormData(event.currentTarget);
    startTransition(() => formAction(values));
  }

  return <Drawer className="w-full max-w-full duration-200 motion-reduce:duration-[1ms] sm:w-[28rem]" description={t("editTeamMemberDescription")} isOpen={isOpen} onClose={closeDrawer} onExited={onExited} returnFocusRef={returnFocusRef} title={t("editTeamMember")}>
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--ui-border)] px-5 py-3"><p className="text-lg font-semibold text-[var(--ui-text)]">{t("editTeamMember")}</p><Button aria-label={account("close")} className="size-11 shrink-0 px-0" disabled={pending} onClick={closeDrawer} type="button" variant="ghost"><X aria-hidden="true" className="size-5" /></Button></header>
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 max-sm:[&_input]:text-base"><input name="userId" type="hidden" value={userId} />
        <fieldset disabled={pending}>
          <legend className="mb-4 text-sm font-semibold text-[var(--ui-text)]">{account("profileDetails")}</legend>
          <div className="grid gap-4">
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{t("firstName")}<Input autoComplete="given-name" className="mt-2 aria-invalid:border-[var(--ui-danger-border)]" defaultValue={firstName} name="firstName" required {...errorAttributes("firstName")} />{fieldError("firstName") ? <p id="team-profile-firstName-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{t("lastName")}<Input autoComplete="family-name" className="mt-2 aria-invalid:border-[var(--ui-danger-border)]" defaultValue={lastName} name="lastName" required {...errorAttributes("lastName")} />{fieldError("lastName") ? <p id="team-profile-lastName-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{t("profession")}<Select defaultValue={jobTitle ?? undefined} name="jobTitle" required className="mt-2" {...errorAttributes("jobTitle")} placeholder={t("selectRole")}>{PROFESSIONAL_ROLES.map((role) => <SelectItem key={role} value={role}>{roles(getCanonicalRoleTranslationKey(role) ?? "designer")}</SelectItem>)}</Select>{fieldError("jobTitle") ? <p id="team-profile-jobTitle-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{t("role")}<Select defaultValue={systemRole} name="systemRole" required className="mt-2" {...errorAttributes("systemRole")}>{STUDIO_ACCESS_ROLES.map((role) => <SelectItem key={role} value={role}>{role === "admin" ? roles("administrator") : t("employee")}</SelectItem>)}</Select>{fieldError("systemRole") ? <p id="team-profile-systemRole-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{t("birthday")}<DatePicker aria-label={t("birthday")} className="mt-2" defaultValue={birthDate ?? ""} invalid={Boolean(fieldError("birthDate"))} locale={locale} name="birthDate" {...dateErrorAttributes("birthDate")} />{fieldError("birthDate") ? <p id="team-profile-birthDate-error" role="alert" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{account("country")}<Select className="mt-2" name="countryCode" onValueChange={(value) => { setCountryCode(value); setCity(""); setCityGeoNamesId(undefined); }} value={countryCode} {...errorAttributes("countryCode")}><SelectItem value="">{account("notConfigured")}</SelectItem>{countryOptions.map((country) => <SelectItem key={country.code} value={country.code}>{country.label}</SelectItem>)}</Select>{fieldError("countryCode") ? <p id="team-profile-countryCode-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block text-sm font-medium text-[var(--ui-text-secondary)]">{account("city")}<input name="cityGeoNamesId" type="hidden" value={cityGeoNamesId ?? ""} />{countryCode ? <CityCombobox className="mt-2" countryCode={countryCode} invalid={Boolean(fieldError("city"))} name="city" onGeoNamesIdChange={setCityGeoNamesId} onValueChange={setCity} value={city} /> : <Input className="mt-2 aria-invalid:border-[var(--ui-danger-border)]" name="city" readOnly value="" />}{fieldError("city") ? <p id="team-profile-city-error" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
            <label className="block border-t border-[var(--ui-border-subtle)] pt-5 text-sm font-medium text-[var(--ui-text-secondary)]">{t("joinDate")}<DatePicker aria-label={t("joinDate")} className="mt-2" defaultValue={joinedAt ?? ""} invalid={Boolean(fieldError("joinedAt"))} locale={locale} name="joinedAt" {...dateErrorAttributes("joinedAt")} />{fieldError("joinedAt") ? <p id="team-profile-joinedAt-error" role="alert" className="mt-1.5 text-sm text-[var(--ui-danger-text)]">{t("correctFields")}</p> : null}</label>
          </div>
        </fieldset>
        {state.formError ? <p role="alert" className="mt-4 rounded-xl border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] px-4 py-3 text-sm text-[var(--ui-danger-text)]">{t("profileUpdateFailed")}</p> : null}
      </div>
      <footer className="flex shrink-0 justify-end gap-2 border-t border-[var(--ui-border)] px-5 py-3 max-sm:[&>button]:min-h-11"><Button disabled={pending} onClick={closeDrawer} type="button" variant="ghost">{t("cancel")}</Button><Button disabled={pending} type="submit">{pending ? t("saving") : t("save")}</Button></footer>
    </form>
  </Drawer>;
}
