"use client";

import { useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/form-field";
import { formatContractorPhoneInput, isContractorPhoneInputOverflow, phoneInputDisplay, phoneInputEdit } from "@/lib/ukrainian-phone";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type"> & {
  value?: string;
  defaultValue?: string | null;
  onValueChange?: (value: string) => void;
  countryCode?: string;
  preserveInternational?: boolean;
  /** Format explicit +380 and +48 numbers without guessing the country of local digits. */
  international?: boolean;
  /** Localized text announced when an oversized international number is rejected. */
  overflowMessage?: string;
};

/** Shared phone field for native forms and controlled editors. */
export function PhoneInput({ countryCode = "UA", defaultValue, value: controlledValue, onValueChange, preserveInternational = true, international = false, overflowMessage, onBlur, onFocus, onSelect, onBeforeInput, onPaste, "aria-describedby": describedBy, "aria-invalid": invalid, ...props }: Props) {
  const [localValue, setLocalValue] = useState(defaultValue ?? "");
  const rawValue = controlledValue ?? localValue;
  const [focused, setFocused] = useState(false);
  const formattedValue = international ? formatContractorPhoneInput(rawValue) : phoneInputDisplay(rawValue, countryCode);
  const value = international && focused && !rawValue ? "+" : formattedValue;
  const [overflow, setOverflow] = useState(false);
  const inputId = useId();
  const errorId = `${inputId}-length-error`;
  const initialDigits = (defaultValue ?? controlledValue ?? "").replace(/\D/gu, "");
  const preserveLegacyLocal = useRef(Boolean(international && initialDigits && !initialDigits.startsWith("0") && !/^\+|^00/u.test(defaultValue ?? controlledValue ?? "")));
  const selectedAll = useRef(false);
  const selection = useRef<{ input: HTMLInputElement; value: string; caret: number } | null>(null);
  useLayoutEffect(() => {
    const pending = selection.current;
    if (pending?.value === value && document.activeElement === pending.input) pending.input.setSelectionRange(pending.caret, pending.caret);
    selection.current = null;
  }, [value]);

  function update(input: HTMLInputElement, raw: string, position: number, inferCallingCode: boolean, inputType = "") {
    const replacedAll = selectedAll.current;
    selectedAll.current = false;
    const oldOverflow = international && isContractorPhoneInputOverflow(rawValue, !preserveLegacyLocal.current);
    const nextOverflow = international && isContractorPhoneInputOverflow(raw, inferCallingCode);
    const reducedOldNumber = oldOverflow && raw.replace(/\D/gu, "").length < rawValue.replace(/\D/gu, "").length;
    const incrementalKey = inputType === "insertText" && !replacedAll && raw.length === value.length + 1;

    if (nextOverflow && !reducedOldNumber) {
      if (incrementalKey && !oldOverflow) {
        input.value = value;
        input.setSelectionRange(value.length, value.length);
        return;
      }
      const message = overflowMessage ?? "Phone number is too long.";
      setOverflow(true);
      input.setCustomValidity(message);
      input.value = value;
      const caret = Math.min(position, value.length);
      input.setSelectionRange(caret, caret);
      return;
    }

    if (!raw || replacedAll) preserveLegacyLocal.current = false;
    const infer = international && inferCallingCode;
    const { value: formatted, caret } = phoneInputEdit(raw, position, countryCode, preserveInternational, international, infer);
    if (international && replacedAll && inputType === "insertFromPaste") {
      preserveLegacyLocal.current = !/^(?:\+|00)/u.test(formatted.trim());
    }
    const stillOverflow = international && isContractorPhoneInputOverflow(formatted, infer);
    setOverflow(stillOverflow);
    input.setCustomValidity(stillOverflow ? overflowMessage ?? "Phone number is too long." : "");
    input.value = formatted;
    input.setSelectionRange(caret, caret);
    selection.current = { input, value: formatted, caret };
    if (formatted !== value) {
      if (controlledValue === undefined) setLocalValue(formatted);
      onValueChange?.(formatted);
    }
  }

  return <>
    <Input {...props} aria-invalid={overflow || invalid || undefined} aria-describedby={[describedBy, overflow ? errorId : null].filter(Boolean).join(" ") || undefined}
      placeholder={props.placeholder ?? (international ? "+380 (XX) XXX-XX-XX / +48 XXX XXX XXX" : "+380 (XX) XXX-XX-XX")} type="tel" inputMode="tel" autoComplete={props.autoComplete ?? "tel"} value={value}
    onFocus={event => { onFocus?.(event); if (international) setFocused(true); }}
    onSelect={event => { onSelect?.(event); selectedAll.current = event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === value.length && value.length > 0; }}
    onBeforeInput={event => { onBeforeInput?.(event); selectedAll.current ||= event.currentTarget.selectionStart === 0 && event.currentTarget.selectionEnd === value.length && value.length > 0; }}
    onPaste={event => {
      onPaste?.(event);
      if (event.defaultPrevented || !international) return;
      const pasted = event.clipboardData.getData("text");
      if (!pasted) return;
      const input = event.currentTarget;
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      const replacedAll = (!rawValue && (value === "" || value === "+")) || (start === 0 && end === value.length && value.length > 0);
      const raw = replacedAll ? pasted : value.slice(0, start) + pasted + value.slice(end);
      const position = replacedAll ? pasted.length : start + pasted.length;
      selectedAll.current = replacedAll;
      event.preventDefault();
      update(input, raw, position, replacedAll || !preserveLegacyLocal.current, "insertFromPaste");
    }}
    onChange={event => {
      const inputType = (event.nativeEvent as InputEvent).inputType;
      let raw = event.currentTarget.value;
      let position = event.currentTarget.selectionStart ?? raw.length;
      if (international && !rawValue && value === "+" && raw.startsWith("+0") && !raw.startsWith("+00")) {
        raw = raw.slice(1);
        position = Math.max(0, position - 1);
      }
      const infer = international && (!preserveLegacyLocal.current || inputType === "insertFromPaste" || selectedAll.current);
      update(event.currentTarget, raw, position, infer, inputType);
    }}
    onBlur={event => {
      onBlur?.(event);
      const input = event.currentTarget;
      setFocused(false);
      if (!international || overflow || !["+", "00", "+00"].includes(input.value.trim())) return;
      setOverflow(false);
      input.setCustomValidity("");
      if (rawValue) {
        if (controlledValue === undefined) setLocalValue("");
        onValueChange?.("");
      }
    }}
    onKeyDown={event => {
      props.onKeyDown?.(event);
      if (!event.defaultPrevented && international && event.key === "Enter" && ["", "+", "00", "+00"].includes(rawValue.trim())) {
        setFocused(false);
        if (rawValue) {
          if (controlledValue === undefined) setLocalValue("");
          onValueChange?.("");
        }
        event.currentTarget.value = "";
        return;
      }
      const input = event.currentTarget, start = input.selectionStart ?? 0;
      // The focused '+' is presentation-only. Let a user clear a rejected paste
      // from an otherwise empty field without getting stuck on that prefix.
      if (!event.defaultPrevented && international && !rawValue && (event.key === "Backspace" || event.key === "Delete")) {
        setOverflow(false);
        input.setCustomValidity("");
        selectedAll.current = false;
        input.value = "+";
        return;
      }
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || start !== input.selectionEnd || (event.key !== "Backspace" && event.key !== "Delete")) return;
      const direction = event.key === "Backspace" ? -1 : 1;
      let index = direction < 0 ? start - 1 : start;
      if (index < 0 || index >= value.length || /[\d+]/.test(value[index])) return;
      // Deleting a mask separator should delete the adjacent digit, not restore the separator.
      while (index >= 0 && index < value.length && !/[\d+]/.test(value[index])) index += direction;
      if (index < 0 || index >= value.length) return;
      event.preventDefault();
      update(input, value.slice(0, index) + value.slice(index + 1), direction < 0 ? index : start, international && !preserveLegacyLocal.current, "deleteContentBackward");
    }}
    />
    {international && overflow ? <span id={errorId} role="alert" className="text-sm font-normal text-[var(--ui-danger-text)]">{overflowMessage ?? "Phone number is too long."}</span> : null}
  </>;
}
