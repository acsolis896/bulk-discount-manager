import { describe, test, expect } from "vitest";
import { parseUseCompareAtPrice } from "./compare-at";

describe("parseUseCompareAtPrice", () => {
  test("off unless the box is ticked", () => {
    expect(parseUseCompareAtPrice("", "percentage", false)).toEqual({ value: false });
    expect(parseUseCompareAtPrice("0", "percentage", false)).toEqual({ value: false });
  });

  test("on for a percentage discount", () => {
    expect(parseUseCompareAtPrice("1", "percentage", false)).toEqual({ value: true });
  });

  test("a fixed-amount discount never uses it, whatever was sent", () => {
    expect(parseUseCompareAtPrice("1", "fixedAmount", false)).toEqual({ value: false });
    expect(parseUseCompareAtPrice("1", "fixedAmount", true)).toEqual({ value: false });
  });

  test("refused together with a maximum discount per order", () => {
    expect(parseUseCompareAtPrice("1", "percentage", true)).toEqual({
      error: "Calculating from the compare-at price can't be combined with a maximum discount per order. Turn one of them off.",
    });
  });
});
