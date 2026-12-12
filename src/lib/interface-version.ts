// Build-time kill switch. Rebuilding with "false" ignores saved opt-ins.
export const ATELIER_ENABLED = process.env.NEXT_PUBLIC_ATELIER_ENABLED !== "false";
export const UI_VERSION_KEY = "studioflow-ui-version";
export const RAIL_KEY = "studioflow-atelier-rail";

export type InterfaceVersion = "classic" | "atelier";

export function resolveInterface(value: string | null, enabled = ATELIER_ENABLED): InterfaceVersion {
  return enabled && value === "atelier" ? "atelier" : "classic";
}

// The public pages reflect this browser's last choice. Authenticated pages
// restore the current account's own choice, including on a shared device.
export function interfaceBootstrapScript(key = UI_VERSION_KEY, enabled = ATELIER_ENABLED) {
  return `(() => {
    const root = document.documentElement;
    let version = "classic";
    try {
      if (${enabled} && localStorage.getItem(${JSON.stringify(key)}) === "atelier") version = "atelier";
      if (localStorage.getItem("${RAIL_KEY}") === "compact") root.dataset.atelierRail = "compact";
    } catch {}
    root.dataset.uiVersion = version;
  })();`;
}
