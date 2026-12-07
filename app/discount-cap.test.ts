import { describe, test, expect } from "vitest";
import { parseMaxDiscountAmount } from "./discount-cap";

describe("parseMaxDiscountAmount", () => {
  test("blank means no cap", () => {
    expect(parseMaxDiscountAmount("", "percentage")).toEqual({ amount: null });
    expect(parseMaxDiscountAmount("   ", "percentage")).toEqual({ amount: null });
  });

  test("a fixed-amount discount never has a cap, whatever was typed", () => {
    expect(parseMaxDiscountAmount("50", "fixedAmount")).toEqual({ amount: null });
  });

  test("a positive number is kept and rounded to cents", () => {
    expect(parseMaxDiscountAmount("50", "percentage")).toEqual({ amount: 50 });
    expect(parseMaxDiscountAmount(" 12.345 ", "percentage")).toEqual({ amount: 12.35 });
    expect(parseMaxDiscountAmount("0.01", "percentage")).toEqual({ amount: 0.01 });
  });

  test("zero, negative and non-numbers are refused", () => {
    for (const bad of ["0", "-5", "abc", "1e999", "NaN"]) {
      expect(parseMaxDiscountAmount(bad, "percentage")).toEqual({
        error: "Maximum discount amount must be greater than 0.",
      });
    }
  });
});
