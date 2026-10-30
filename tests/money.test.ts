import { describe, expect, it } from "vitest";
import { formatMinor, money, parseAmount } from "../src/lib/money.js";

describe("parseAmount", () => {
  it.each([
    ["0.01", 1n],
    ["1", 100n],
    ["1250.5", 125050n],
    ["1250.50", 125050n],
    [" 99.99 ", 9999n],
    ["9999999999999.99", 999999999999999n],
  ])("parses %j as %s minor units", (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it.each(["", "abc", "-5", "1.234", "1,000", "1e3", ".5", "10.", "12345678901234"])("rejects %j", (input) => {
    expect(parseAmount(input)).toBeNull();
  });

  it("never loses a paisa the way float arithmetic does", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(parseAmount("0.1")! + parseAmount("0.2")!).toBe(parseAmount("0.3"));
  });
});

describe("formatMinor", () => {
  it.each([
    [0n, "0.00"],
    [5n, "0.05"],
    [123456n, "1234.56"],
    [-250n, "-2.50"],
  ])("formats %s as %s", (amount, expected) => {
    expect(formatMinor(amount)).toBe(expected);
  });

  it("round-trips with parseAmount", () => {
    for (const s of ["0.01", "10.00", "123456.78"]) expect(formatMinor(parseAmount(s)!)).toBe(s);
  });
});

describe("money", () => {
  it("returns minor units as a string so JSON never rounds them", () => {
    expect(money(999999999999999n, "INR")).toEqual({
      minor: "999999999999999",
      formatted: "9999999999999.99",
      currency: "INR",
    });
  });
});
