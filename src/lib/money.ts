/**
 * Money is stored and moved as integer minor units (paise for INR) in BigInt,
 * so no amount is ever rounded by floating point.
 */

const MINOR_UNITS = 100n;
const AMOUNT_PATTERN = /^(\d{1,13})(?:\.(\d{1,2}))?$/;

/** Parse a decimal string such as "1250.5" into minor units (125050n). Returns null when malformed. */
export function parseAmount(input: string): bigint | null {
  const match = AMOUNT_PATTERN.exec(input.trim());
  if (!match) return null;
  const whole = BigInt(match[1] ?? "0");
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  return whole * MINOR_UNITS + fraction;
}

/** Render minor units as a fixed two-decimal string: 123456n -> "1234.56". */
export function formatMinor(amount: bigint): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const whole = abs / MINOR_UNITS;
  const fraction = (abs % MINOR_UNITS).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** JSON-safe money value: exact minor units as a string, plus a display form. */
export function money(amount: bigint, currency: string) {
  return { minor: amount.toString(), formatted: formatMinor(amount), currency };
}
