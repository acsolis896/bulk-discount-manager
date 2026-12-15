import { describe, test, expect } from "vitest";
import { parseDiscountValue } from "./discount-value";

describe("parseDiscountValue", () => {
  test("a percentage from 1 to 100 is kept", () => {
    expect(parseDiscountValue("20", "percentage")).toEqual({ value: 20 });
    expect(parseDiscountValue(" 12.5 ", "percentage")).toEqual({ value: 12.5 });
    expect(parseDiscountValue("1", "percentage")).toEqual({ value: 1 });
    expect(parseDiscountValue("100", "percentage")).toEqual({ value: 100 });
  });

  test("a percentage outside 1 to 100, blank or not a number is refused", () => {
    for (const bad of ["", "   ", "0", "0.5", "101", "-5", "abc", "NaN", "1e999"]) {
      expect(parseDiscountValue(bad, "percentage")).toEqual({ error: "Percentage must be between 1 and 100." });
    }
  });

  test("a fixed amount above 0 is kept and rounded to cents", () => {
    expect(parseDiscountValue("25", "fixedAmount")).toEqual({ value: 25 });
    expect(parseDiscountValue("12.345", "fixedAmount")).toEqual({ value: 12.35 });
    expect(parseDiscountValue("0.01", "fixedAmount")).toEqual({ value: 0.01 });
  });

  test("a fixed amount of 0 or less, blank or not a number is refused", () => {
    for (const bad of ["", "0", "-3", "abc", "1e999"]) {
      expect(parseDiscountValue(bad, "fixedAmount")).toEqual({ error: "Fixed amount must be greater than 0." });
    }
  });
});
