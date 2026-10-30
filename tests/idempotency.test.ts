import { describe, expect, it } from "vitest";
import { hashRequest, stableStringify } from "../src/lib/idempotency.js";

describe("request fingerprints", () => {
  it("ignores key order and undefined fields", () => {
    expect(stableStringify({ b: 1, a: "x", c: undefined })).toBe('{"a":"x","b":1}');
    expect(hashRequest({ amount: 100n, accountId: "a" })).toBe(hashRequest({ accountId: "a", amount: 100n }));
  });

  it("changes when the amount changes by one paisa", () => {
    expect(hashRequest({ amount: 10000n })).not.toBe(hashRequest({ amount: 10001n }));
  });

  it("serialises BigInt, arrays and nesting", () => {
    expect(stableStringify({ list: [2n, { z: null, y: true }] })).toBe('{"list":["2",{"y":true,"z":null}]}');
  });
});
