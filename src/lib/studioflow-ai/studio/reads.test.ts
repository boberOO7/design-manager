import { describe, expect, it } from "vitest";
import { submissionPublicFields } from "./submission-privacy";
import { createSubmissionSchema } from "@/lib/validation/submission";
import { equipmentInputSchema } from "@/lib/validation/equipment";

describe("submissionPublicFields", () => {
  it("does not reveal identity fields for anonymous submissions", () => {
    const item = submissionPublicFields({
      id: "submission-id",
      type: "complaint",
      request_category: null,
      title: "Private report",
      status: "new",
      is_anonymous: true,
      priority: "normal",
      deadline: null,
      created_at: "2026-11-30T10:00:00Z",
      updated_at: "2026-11-30T10:00:00Z",
      author: null,
      responsible: { profile: { full_name: "Reviewer" } },
    });

    expect(item.id).toBeNull();
    expect(item.authorName).toBeNull();
    expect(item.responsibleName).toBeNull();
    expect(item.createdAt).toBe("2026-11-30");
    expect(JSON.stringify(item)).not.toContain("author_id");
    expect(JSON.stringify(item)).not.toContain("user_id");
    expect(Object.keys(item)).not.toContain("authorId");
  });

  it("keeps ordinary submission names while omitting IDs", () => {
    const item = submissionPublicFields({
      id: "submission-id",
      type: "suggestion",
      request_category: null,
      title: "A suggestion",
      status: "new",
      is_anonymous: false,
      priority: "normal",
      deadline: null,
      created_at: "2026-11-30T10:00:00Z",
      updated_at: "2026-11-30T10:00:00Z",
      author: { full_name: "Studio member" },
      responsible: null,
    });

    expect(item.authorName).toBe("Studio member");
    expect(Object.keys(item)).not.toContain("authorId");
  });
});

describe("studio action request normalization", () => {
  it("accepts normalized anonymous submission input on a second parse", () => {
    const normalized = createSubmissionSchema.parse({
      type: "complaint",
      title: "Private report",
      description: "A private report body",
      requestCategory: null,
      anonymous: true,
    });

    expect(createSubmissionSchema.parse(normalized)).toEqual(normalized);
  });

  it("accepts normalized nullable equipment fields on a second parse", () => {
    const normalized = equipmentInputSchema.parse({
      equipmentType: "printer",
      lifecycleState: "active",
      displayName: "Office printer",
      workstationId: "",
      manufacturer: "",
      model: "",
      serialNumber: "",
      assetTag: "",
      cpu: "",
      gpu: "",
      ram: "",
      storage: "",
      notes: "",
      recurringMaintenanceEnabled: false,
      maintenanceIntervalMonths: "",
      maintenanceResponsibleId: "",
      nextMaintenanceDueDate: "",
    });

    expect(equipmentInputSchema.parse(normalized)).toEqual(normalized);
  });
});
