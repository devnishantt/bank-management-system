import { describe, expect, it } from "vitest";
import { generateAccountNumber, isValidAccountNumber, luhnCheckDigit } from "../src/lib/accountNumber.js";

describe("account numbers", () => {
  it("computes the Luhn check digit", () => {
    // 7992739871 is the standard Luhn example; its check digit is 3.
    expect(luhnCheckDigit("7992739871")).toBe(3);
  });

  it("generates 12-digit numbers that pass the Luhn check, with the branch prefix", () => {
    for (let i = 0; i < 200; i++) {
      const n = generateAccountNumber("2002");
      expect(n).toMatch(/^2002\d{8}$/);
      expect(isValidAccountNumber(n)).toBe(true);
    }
  });

  it("rejects a number with one mistyped digit or a swapped pair", () => {
    const n = generateAccountNumber();
    const typo = n.slice(0, 5) + ((Number(n[5]) + 1) % 10) + n.slice(6);
    expect(isValidAccountNumber(typo)).toBe(false);
    const a = n[3]!;
    const b = n[4]!;
    if (a !== b && Math.abs(Number(a) - Number(b)) !== 9) {
      expect(isValidAccountNumber(n.slice(0, 3) + b + a + n.slice(5))).toBe(false);
    }
  });

  it.each(["", "12345", "1234567890123", "10010000000a"])("rejects malformed %j", (v) => {
    expect(isValidAccountNumber(v)).toBe(false);
  });
});
