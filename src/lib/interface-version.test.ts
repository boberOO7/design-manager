import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { interfaceBootstrapScript, resolveInterface, UI_VERSION_KEY, railKey } from "./interface-version";

describe("Atelier opt-in", () => {
  it.each([null, "classic", "old", "dark", "Atelier"])("defaults %s to Classic", value => {
    expect(resolveInterface(value, true)).toBe("classic");
  });

  it("restores only explicit choices for each account, with a global off switch", () => {
    const key = UI_VERSION_KEY + ":first";
    const saved = new Map([[key, "atelier"], [UI_VERSION_KEY, "atelier"], [railKey(key), "compact"]]);
    const root = { dataset: { theme: "dark", motion: "off" } };
    const context = { document: { documentElement: root }, localStorage: { getItem: (key: string) => saved.get(key) } };
    runInNewContext(interfaceBootstrapScript(key, true), context);
    expect(root.dataset).toMatchObject({ uiVersion: "atelier", theme: "dark", motion: "off", atelierRail: "compact" });
    runInNewContext(interfaceBootstrapScript(UI_VERSION_KEY + ":second", true), context);
    expect(root.dataset).toMatchObject({ uiVersion: "classic" });
    expect(root.dataset).not.toHaveProperty("atelierRail");
    saved.set(UI_VERSION_KEY + ":second", "atelier");
    runInNewContext(interfaceBootstrapScript(UI_VERSION_KEY + ":second", true), context);
    expect(root.dataset).toMatchObject({ uiVersion: "atelier", atelierRail: "pinned" });
    runInNewContext(interfaceBootstrapScript(key, false), context);
    expect(root.dataset).toMatchObject({ uiVersion: "classic" });
    expect(resolveInterface("atelier", false)).toBe("classic");
    expect(saved.get(key)).toBe("atelier");
  });

  it.each(["/survey/preview", "/survey/client-token"])("keeps %s independent from the app design", pathname => {
    const root = { dataset: {} };
    runInNewContext(interfaceBootstrapScript(UI_VERSION_KEY, true), {
      location: { pathname }, document: { documentElement: root }, localStorage: { getItem: () => "atelier" },
    });
    expect(root.dataset).toEqual({ uiVersion: "classic" });
  });

  it("falls back when local storage is blocked", () => {
    const root = { dataset: {} };
    runInNewContext(interfaceBootstrapScript(), { document: { documentElement: root } });
    expect(root.dataset).toEqual({ uiVersion: "classic" });
  });
});
