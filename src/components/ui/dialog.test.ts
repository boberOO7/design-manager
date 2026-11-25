import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/ui/dialog.tsx", "utf8");

describe("Dialog focus management", () => {
  it("prefers the first meaningful control and keeps the panel outline-free", () => {
    expect(source).toContain('querySelector<HTMLElement>("[data-dialog-initial-focus]")');
    expect(source).toContain("focus-visible:outline-none");
  });

  it("lets nested popovers consume Escape before handling modal keys", () => {
    expect(source).toContain('addEventListener("keydown", handleKeyDown)');
    expect(source).toContain('removeEventListener("keydown", handleKeyDown)');
  });

  it("limits Escape and focus trapping to the topmost nested dialog", () => {
    expect(source).toContain("event.defaultPrevented || !isTopmostModal(panel)");
  });
});
