import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoneInput } from "./phone-input";
import { formatContractorPhoneInput, formatPhoneInput, isContractorPhoneInputOverflow, phoneInputDisplay, phoneInputEdit } from "@/lib/ukrainian-phone";

describe("shared phone input", () => {
  const complete = "+380 (67) 123-45-67";

  it("progressively formats national and country-prefixed typing", () => {
    for (const typed of ["0671234567", "380671234567", "+380671234567"]) {
      let value = "";
      for (const character of typed) value = formatPhoneInput(value + character);
      expect(value).toBe(complete);
    }
    expect(formatPhoneInput("06")).toBe("+380 (6");
    expect(formatPhoneInput("067123")).toBe("+380 (67) 123");
  });

  it("normalizes common pastes and filters non-phone content", () => {
    for (const pasted of ["380671234567", "+380671234567", "0671234567", "+38 (067) 123-45-67", "00380671234567"]) expect(formatPhoneInput(pasted)).toBe(complete);
    expect(formatPhoneInput("call: 067 123 45 67!")).toBe(complete);
    expect(formatPhoneInput("letters Ж @#$")).toBe("");
  });

  it("retains the caret for middle edits and digit deletion", () => {
    expect(phoneInputEdit("+380 (67) 193-45-67", 12)).toEqual({ value: "+380 (67) 193-45-67", caret: 12 });
    expect(phoneInputEdit("+380 (67) 19-45-67", 12)).toEqual({ value: "+380 (67) 194-56-7", caret: 12 });
    expect(phoneInputEdit("+380 (67) 123-45-6", 18)).toEqual({ value: "+380 (67) 123-45-6", caret: 18 });
    expect(phoneInputEdit("", 0)).toEqual({ value: "", caret: 0 });
  });

  it("preserves international numbers and existing unrecognized values", () => {
    let value = "";
    for (const character of "+442012345678") value = formatPhoneInput(value + character);
    expect(value).toBe("+442012345678");
    expect(formatPhoneInput("+44 (20) 1234-5678")).toBe("+44 (20) 1234-5678");
    expect(formatPhoneInput("0044 20 1234 5678")).toBe("0044 20 1234 5678");
    expect(formatPhoneInput("+38067123456789")).toBe("+38067123456789");
    expect(phoneInputDisplay("legacy contact text")).toBe("legacy contact text");
    expect(phoneInputDisplay("+38 (067) 123-45-67")).toBe(complete);
    expect(phoneInputDisplay("+44 20 1234 5678")).toBe("+44 20 1234 5678");
    expect(formatPhoneInput("123456789", "PL")).toBe("123456789");
  });

  it("masks explicitly prefixed Ukrainian and Polish contractor numbers", () => {
    const polish = "+48 123 456 789";
    for (const pasted of ["+48123456789", "0048123456789", "+48 123 456 789"]) {
      expect(formatContractorPhoneInput(pasted)).toBe(polish);
    }
    expect(formatContractorPhoneInput("+380671234567")).toBe(complete);
    expect(formatContractorPhoneInput("00380671234567")).toBe(complete);

    let typed = "";
    for (const character of "+48123456789") typed = formatContractorPhoneInput(typed + character);
    expect(typed).toBe(polish);

    let ukrainian = "";
    for (const character of "+380671234567") ukrainian = formatContractorPhoneInput(ukrainian + character);
    expect(ukrainian).toBe(complete);
  });

  it("does not infer a calling code for local numbers or alter other calling codes", () => {
    expect(formatContractorPhoneInput("0671234567")).toBe("0671234567");
    expect(formatContractorPhoneInput("123456789")).toBe("123456789");
    expect(formatContractorPhoneInput("4831234567")).toBe("4831234567");
    expect(formatContractorPhoneInput("380671234567")).toBe("380671234567");
    expect(formatContractorPhoneInput("48.312.34.56")).toBe("48.312.34.56");
    expect(formatContractorPhoneInput("+442012345678")).toBe("+442012345678");
    expect(formatContractorPhoneInput("+44 (20) 1234.5678")).toBe("+44 (20) 1234.5678");
    expect(formatContractorPhoneInput("0044 (20) 1234.5678")).toBe("0044 (20) 1234.5678");
    expect(formatContractorPhoneInput("+481234567890")).toBe("+481234567890");
    expect(formatContractorPhoneInput("+48 123456789 ext 123")).toBe("+48 123456789 ext 123");
    expect(formatContractorPhoneInput("+48123456789 x123")).toBe("+48123456789 x123");
    expect(formatContractorPhoneInput("call +48 123456789")).toBe("call +48 123456789");
    expect(formatContractorPhoneInput("+48123456789")).toBe("+48 123 456 789");
    expect(formatContractorPhoneInput("legacy contact text")).toBe("legacy contact text");
  });

  it("auto-adds an explicit + for bare recognized country codes while preserving legacy locals on display", () => {
    expect(phoneInputEdit("380671234567", 12, "UA", true, true).value).toBe(complete);
    expect(phoneInputEdit("48123456789", 11, "UA", true, true).value).toBe("+48 123 456 789");
    expect(phoneInputEdit("0671234567", 10, "UA", true, true).value).toBe("0671234567");
    expect(phoneInputEdit("04812345678", 11, "UA", true, true).value).toBe("04812345678");
    expect(phoneInputEdit("+441234567", 9, "UA", true, true).value).toBe("+441234567");
    expect(formatContractorPhoneInput("380671234567")).toBe("380671234567");
    expect(formatContractorPhoneInput("48123456789")).toBe("48123456789");
    expect(formatContractorPhoneInput("380671234567", true)).toBe(complete);
    expect(formatContractorPhoneInput("48123456789", true)).toBe("+48 123 456 789");
    // A pasted domestic or otherwise ambiguous bare number must stay local.
    expect(formatContractorPhoneInput("481234567", true)).toBe("481234567");
    expect(formatContractorPhoneInput("600123456", true)).toBe("600123456");
    expect(formatContractorPhoneInput("441234567", true)).toBe("441234567");
  });

  it("rejects overlong dialing strings without truncating them", () => {
    for (const number of ["+3806712345670", "+481234567890", "+44123456789012345", "00481234567890"]) {
      expect(isContractorPhoneInputOverflow(number)).toBe(true);
      expect(formatContractorPhoneInput(number, true)).toBe(number);
    }
    expect(isContractorPhoneInputOverflow("+48123456789 ext 123")).toBe(true);
    expect(isContractorPhoneInputOverflow("+44 123456789012345 ext 6")).toBe(true);
    expect(isContractorPhoneInputOverflow("0671234567")).toBe(false);
    expect(isContractorPhoneInputOverflow("04812345678")).toBe(false);
  });

  it("keeps the caret anchored to digits in the international mode", () => {
    expect(phoneInputEdit("+48 123 456 789", 8, "UA", true, true)).toEqual({ value: "+48 123 456 789", caret: 8 });
    expect(phoneInputEdit("+48 123 56 789", 8, "UA", true, true)).toEqual({ value: "+48 123 567 89", caret: 8 });
  });

  it("shares the native input styling and placeholder in both controlled and form modes", () => {
    const controlled = renderToStaticMarkup(<PhoneInput value="0671234567" onValueChange={() => {}} />);
    const form = renderToStaticMarkup(<PhoneInput name="phone" defaultValue="0671234567" disabled aria-invalid aria-describedby="phone-error" />);
    for (const markup of [controlled, form]) {
      expect(markup).toContain('placeholder="+380 (XX) XXX-XX-XX"');
      expect(markup).toContain('value="+380 (67) 123-45-67"');
      expect(markup).toContain('type="tel"');
      expect(markup).toContain('inputMode="tel"');
      expect(markup).toContain("ui-form-control");
      expect(markup).toContain("disabled:cursor-not-allowed");
    }
    expect(form).toContain('name="phone"');
    expect(form).toContain('disabled=""');
    expect(form).toContain('aria-invalid="true"');
    expect(form).toContain('aria-describedby="phone-error"');
  });

  it("offers the country-neutral explicit-number hint when enabled", () => {
    const form = renderToStaticMarkup(<PhoneInput international name="contact_phone" defaultValue="+48123456789" />);
    expect(form).toContain('placeholder="+380 (XX) XXX-XX-XX / +48 XXX XXX XXX"');
    expect(form).toContain('value="+48 123 456 789"');
  });

  it("does not show a country prefix when the international field starts empty", () => {
    const form = renderToStaticMarkup(<PhoneInput international name="phone" overflowMessage="The number is too long." />);
    expect(form).toContain('value=""');
    expect(form).not.toContain('value="+"');
    expect(form).toContain('name="phone"');
  });
});
