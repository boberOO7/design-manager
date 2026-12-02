import { describe, expect, it } from "vitest";
import { previewContractorBackfill } from "./contractor-backfill";
import { canSaveContractorPhone, canSaveContactPhones, readContractorContacts, displayContractorPhone, findPotentialContractorDuplicates, normalizeContractorPhone } from "./contractor-profile";

describe("contractor phone numbers", () => {
  it("requires complete new Ukrainian and Polish numbers and preserves previously stored contacts", () => {
    expect(canSaveContractorPhone("0048 600 123 45")).toBe(false);
    expect(canSaveContractorPhone("+3806712345678")).toBe(false);
    expect(canSaveContractorPhone("+48 600 123 456")).toBe(true);
    expect(canSaveContractorPhone("+44 20 7123 4567")).toBe(true);
    expect(canSaveContractorPhone("067 123 45 67")).toBe(true);
    const existing = readContractorContacts([{ name: "Anna", phone: "+4860012345" }]);
    expect(existing).toHaveLength(1);
    expect(canSaveContactPhones([{ name: "Anna K.", phone: "004860012345" }], existing)).toBe(true);
    expect(canSaveContactPhones([{ name: "Anna K.", phone: "+4860099999" }], existing)).toBe(false);
  });

  it("honors the supplied country code and accepts both international prefixes", () => {
    expect(normalizeContractorPhone("+48 (600) 123-456")).toBe("+48600123456");
    expect(normalizeContractorPhone("0044 20 7946 0958")).toBe("+442079460958");
    expect(normalizeContractorPhone("+380 (67) 123-45-67")).toBe("+380671234567");
    expect(normalizeContractorPhone("0600 123 456")).toBe("0600123456");
    expect(normalizeContractorPhone("+1 202 555 0138 or +1 202 555 0123")).toBeNull();
    expect(displayContractorPhone("+48 (600) 123-456")).toBe("+48 600 123 456");
    expect(displayContractorPhone("+44 (20) 1234-5678")).toBe("+44 (20) 1234-5678");
    expect(displayContractorPhone("+380671234567")).toBe("+380 (67) 123-45-67");
  });
});

describe("duplicate suggestions", () => {
  it("checks similar names, company and contact channels, and excludes the edited record", () => {
    const matches = findPotentialContractorDuplicates({
      name: "Woodcraft Studio", phone: "0048 600 123 456", emails: ["Hello@woodcraft.test"], website_url: "https://www.woodcraft.test/catalogue",
    }, [
      { id: "self", name: "Woodcraft Studio" },
      { id: "match", name: "Woodkraft Studio", website_url: "http://woodcraft.test", contacts: [{ name: "Anna", phone: "+48600123456", email: "hello@woodcraft.test" }] },
      { id: "different", name: "Tile Shop", phone: "+386600123456" },
    ], "self");
    expect(matches).toEqual([{ id: "match", name: "Woodkraft Studio", reasons: ["name", "phone", "email", "website"] }]);
  });
});

describe("description backfill preview", () => {
  it("only proposes explicitly labeled empty fields and preserves the source", () => {
    const row = { phone: "+48600123456", emails: [], contacts: [], description: "Меблі на замовлення\nТел: +380 67 123 45 67\nEmail: hello@woodcraft.test; info@woodcraft.test" };
    expect(previewContractorBackfill(row)).toMatchObject({ fields: { emails: ["hello@woodcraft.test", "info@woodcraft.test"] }, skipped: ["phone_already_set"] });
    expect(row.description).toContain("Тел: +380");
    expect(previewContractorBackfill({ ...row, phone: null, description: "Contact person: Anna Kowalska; Position: Sales; Phone: +48 600 123 456; Email: anna@woodcraft.test\nPhone: +48 123 456 789" }))
      .toMatchObject({ fields: { contacts: [{ name: "Anna Kowalska", position: "Sales", phone: "+48600123456", email: "anna@woodcraft.test" }] }, skipped: ["phone_ambiguous"] });
  });

  it("skips unclear or already populated fields instead of guessing", () => {
    const row = { phone: null, emails: [], contacts: [], description: "Phone: 0048 600 123 456 / 0048 500 123 456\nEmail: anna@example.test or info@example.test\nContact person: Anna / Mark" };
    expect(previewContractorBackfill(row)).toMatchObject({ fields: {}, skipped: ["phone_ambiguous", "emails_ambiguous", "contacts_ambiguous"] });
    expect(previewContractorBackfill({ ...row, description: "Anna at anna@example.test" }).fields).toEqual({});
  });
});
