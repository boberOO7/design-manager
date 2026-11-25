import { describe, expect, it } from "vitest";
import { ALL_TEMPLATE_FOLDERS, NO_TEMPLATE_FOLDER, filterTemplatesByFolder, getTemplateCopyName, moveTemplatesInCatalog } from "./template-folders";

describe("template folders", () => {
  it("shows legacy templates without a folder and moves only selected rows", () => {
    const items = [{ id: "one" }, { id: "two", folderId: null }, { id: "three", folderId: "design" }];
    expect(filterTemplatesByFolder(items, NO_TEMPLATE_FOLDER).map(item => item.id)).toEqual(["one", "two"]);
    const moved = moveTemplatesInCatalog(items, ["one", "three"], "drawings");
    expect(filterTemplatesByFolder(moved, "drawings").map(item => item.id)).toEqual(["one", "three"]);
    expect(filterTemplatesByFolder(moved, ALL_TEMPLATE_FOLDERS)).toHaveLength(3);
    expect(items[2].folderId).toBe("design");
  });

  it("suggests a case-insensitively available copy name within the template name limit", () => {
    expect(getTemplateCopyName("Кухня", "копія", ["КУХНЯ (КОПІЯ)", "Кухня (копія 2)"])).toBe("Кухня (копія 3)");
    const name = getTemplateCopyName("К".repeat(120), "копія", []);
    expect(name).toHaveLength(120);
    expect(name.endsWith(" (копія)")).toBe(true);
  });
});
