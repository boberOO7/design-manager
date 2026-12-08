const SIGNED_DECIMAL = /^-?\d+(?:\.\d+)?$/;

function escapeField(value: string | null, separator: "," | ";"): string {
  const text = value ?? "";
  const safeText = /^[\u0000-\u0020]*[=+@-]/.test(text) && !SIGNED_DECIMAL.test(text)
    ? `'${text}`
    : text;
  return safeText.includes(separator) || /["\r\n]/.test(safeText) ? `"${safeText.replaceAll('"', '""')}"` : safeText;
}

export function financeCsv(rows: readonly (readonly (string | null)[])[], separator: "," | ";" = ","): string {
  return `\uFEFF${rows.map((row) => row.map(value => escapeField(value, separator)).join(separator)).join("\r\n")}`;
}
