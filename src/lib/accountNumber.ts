import { randomInt } from "node:crypto";

/**
 * Luhn check digit for a numeric string, so a mistyped account number is
 * rejected before any database lookup.
 */
export function luhnCheckDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidAccountNumber(value: string): boolean {
  if (!/^\d{12}$/.test(value)) return false;
  return luhnCheckDigit(value.slice(0, 11)) === Number(value[11]);
}

/** A 12-digit account number: 4-digit branch code, 7 random digits, Luhn check digit. */
export function generateAccountNumber(branch = "1001"): string {
  const body = branch + String(randomInt(0, 10_000_000)).padStart(7, "0");
  return body + luhnCheckDigit(body);
}
