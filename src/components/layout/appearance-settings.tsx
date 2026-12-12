"use client";

import * as Popover from "@radix-ui/react-popover";
import { Palette } from "lucide-react";
import { useTranslations } from "next-intl";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ATELIER_ENABLED, type InterfaceVersion } from "@/lib/interface-version";
import type { ThemePreference } from "@/lib/theme";
import { chooseInterface, useInterfaceVersion } from "./interface-preference";
import { ShellControl } from "./shell-control";
import { chooseTheme, useThemePreference } from "./theme-switch";

export function AppearanceSettings() {
  const t = useTranslations("Account");
  const version = useInterfaceVersion();
  const theme = useThemePreference();
  return <section data-appearance-settings className="grid gap-3">
    <h3 className="text-sm font-semibold">{t("appearance")}</h3>
    {ATELIER_ENABLED && <div className="grid gap-1.5">
      <span className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("interfaceVersion")}</span>
      <SegmentedControl<InterfaceVersion> ariaLabel={t("interfaceVersion")} value={version} onValueChange={chooseInterface}
        items={[{ label: "Classic", value: "classic" }, { label: "Atelier (Beta)", value: "atelier" }]} />
    </div>}
    <div className="grid gap-1.5">
      <span className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("themePreference")}</span>
      <SegmentedControl<ThemePreference> ariaLabel={t("themePreference")} value={theme} onValueChange={chooseTheme}
        itemClassName="px-1 text-[13px]" items={[
          { label: t("lightTheme"), value: "light" }, { label: t("darkTheme"), value: "dark" }, { label: t("systemTheme"), value: "system" },
        ]} />
    </div>
  </section>;
}

export function AppearancePopover() {
  const t = useTranslations("Account");
  if (!ATELIER_ENABLED) return null;
  return <Popover.Root>
    <Popover.Trigger asChild>
      <ShellControl data-appearance-trigger aria-label={t("appearance")} title={t("appearance")} className="size-11">
        <Palette size={17} aria-hidden />
      </ShellControl>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={8} collisionPadding={12} aria-label={t("appearance")}
        className="z-[70] w-80 max-w-[calc(100vw-1.5rem)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 shadow-[var(--ui-shadow-popover)]">
        <AppearanceSettings />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
