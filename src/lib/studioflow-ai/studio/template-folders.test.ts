import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { listTemplateFolders, listTemplateFoldersInput, templateFolderActions } from "./template-folders";

const folderId = "10000000-0000-4000-8000-000000000001";
const firstTemplateId = "10000000-0000-4000-8000-000000000002";
const secondTemplateId = "10000000-0000-4000-8000-000000000003";

describe("StudioFlow template folder actions", () => {
  it("exposes a bounded administrator read with stable folder kinds", () => {
    expect(listTemplateFolders.name).toBe("list_template_folders");
    expect(listTemplateFolders.adminOnly).toBe(true);
    expect(listTemplateFolders.scope).toBeUndefined();
    expect(listTemplateFoldersInput.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(listTemplateFoldersInput.parse({ kind: "checklist", limit: 100, offset: 5000 })).toEqual({
      kind: "checklist", limit: 100, offset: 5000,
    });
    expect(() => listTemplateFoldersInput.parse({ limit: 101 })).toThrow();
    expect(() => listTemplateFoldersInput.parse({ kind: "direction" })).toThrow();
  });

  it("uses approved create, rename, and existing batch move operations", () => {
    expect(templateFolderActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["create_template_folder", "POST /rest/v1/template_folders", true],
      ["rename_template_folder", "PATCH /rest/v1/template_folders", true],
      ["move_templates_to_folder", "POST /rest/v1/rpc/move_mcp_templates_to_folder", true],
    ]);
    expect(templateFolderActions[0]!.normalize({ kind: "project", name: "  Studio  " })).toEqual({ kind: "project", name: "Studio" });
    expect(templateFolderActions[1]!.normalize({ folderId, name: "Planning" })).toEqual({ folderId, name: "Planning" });
    expect(templateFolderActions[2]!.normalize({
      kind: "checklist", templateIds: [firstTemplateId, secondTemplateId], destinationFolderId: null,
    })).toEqual({ kind: "checklist", templateIds: [firstTemplateId, secondTemplateId], destinationFolderId: null });
  });

  it("rejects duplicate IDs, unsupported kinds, empty batches, and extra fields", () => {
    expect(() => templateFolderActions[2]!.normalize({
      kind: "project", templateIds: [firstTemplateId, firstTemplateId], destinationFolderId: folderId,
    })).toThrow();
    expect(() => templateFolderActions[2]!.normalize({ kind: "direction", templateIds: [firstTemplateId], destinationFolderId: null })).toThrow();
    expect(() => templateFolderActions[2]!.normalize({ kind: "project", templateIds: [], destinationFolderId: null })).toThrow();
    expect(() => templateFolderActions[0]!.normalize({ kind: "project", name: "Studio", folderId })).toThrow();
  });
});
