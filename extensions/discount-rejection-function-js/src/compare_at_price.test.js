import { describe, test, expect } from "vitest";
import { cartLinesDiscountsGenerateRun } from "./cart_lines_discounts_generate_run.js";

const P1 = "gid://shopify/Product/1";

// lines: [{ price, compareAt?, quantity }]; every line is an eligible product.
function input({ lines, config = {} }) {
  return {
    cart: {
      buyerIdentity: null,
      lines: lines.map(({ price, compareAt, quantity = 1 }, i) => ({
        id: `gid://shopify/CartLine/${i}`,
        quantity,
        cost: {
          amountPerQuantity: { amount: String(price) },
          compareAtAmountPerQuantity: compareAt === undefined ? null : { amount: String(compareAt) },
        },
        merchandise: { product: { id: P1, productType: "", inAnyCollection: false } },
      })),
    },
    presentmentCurrencyRate: "1.0",
    enteredDiscountCodes: [{ code: "EMPLOYEE30", rejectable: false }],
    discount: {
      metafield: {
        value: JSON.stringify({ productIds: [P1], discountType: "percentage", percentage: 30, ...config }),
      },
    },
  };
}

const run = (args) => cartLinesDiscountsGenerateRun(input(args));
const candidates = (result) => result.operations[0].productDiscountsAdd.candidates;

describe("useCompareAtPrice (percentage taken off the compare-at price)", () => {
  test("off: the plain percentage is applied to the current price, as before", () => {
    const result = run({ lines: [{ price: 799, compareAt: 999 }] });
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
    expect(result.operations[0].productDiscountsAdd.selectionStrategy).toBe("FIRST");
  });

  test("the merchant's example: 30% of the $999 original is $299.70 off in total, so $99.70 off the $799 sale price", () => {
    const result = run({ config: { useCompareAtPrice: true }, lines: [{ price: 799, compareAt: 999 }] });
    const [c] = candidates(result);
    expect(c.value).toEqual({ fixedAmount: { amount: 99.7, appliesToEachItem: true } });
    expect(c.message).toBe("30% off the original price");
    // 999 - 799 (sale) + 99.70 (this code) = 299.70 off the original; the buyer pays 699.30 = 70% of 999
    expect(799 - 99.7).toBeCloseTo(999 * 0.7, 2);
  });

  test("a line with no compare-at price gets the plain percentage", () => {
    const result = run({ config: { useCompareAtPrice: true }, lines: [{ price: 129 }] });
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
    expect(candidates(result)[0].message).toBe("30% off");
  });

  test("a compare-at price not above the current price is ignored", () => {
    const result = run({ config: { useCompareAtPrice: true }, lines: [{ price: 100, compareAt: 100 }] });
    expect(candidates(result)[0].value).toEqual({ percentage: { value: 30 } });
  });

  test("a sale price already at or below the discounted original gets no extra discount", () => {
    // 40% off sale on a $100 item: pays 60, which is under 70% of the original
    const result = run({ config: { useCompareAtPrice: true }, lines: [{ price: 60, compareAt: 100 }] });
    expect(result).toEqual({ operations: [] });
  });

  test("each line is its own candidate, mixing sale and full-price items", () => {
    const result = run({
      config: { useCompareAtPrice: true, oncePerOrder: false },
      lines: [{ price: 799, compareAt: 999 }, { price: 24.99 }, { price: 249.99, compareAt: 319.99, quantity: 2 }],
    });
    const cs = candidates(result);
    expect(cs).toHaveLength(3);
    expect(cs[0].value).toEqual({ fixedAmount: { amount: 99.7, appliesToEachItem: true } });
    expect(cs[1].value).toEqual({ percentage: { value: 30 } });
    expect(cs[2].value).toEqual({ fixedAmount: { amount: 26, appliesToEachItem: true } });
    expect(cs[2].targets).toEqual([{ cartLine: { id: "gid://shopify/CartLine/2" } }]);
    expect(result.operations[0].productDiscountsAdd.selectionStrategy).toBe("ALL");
  });

  test("once per order targets one unit of the highest-priced line", () => {
    const result = run({
      config: { useCompareAtPrice: true },
      lines: [{ price: 24.99 }, { price: 799, compareAt: 999, quantity: 3 }],
    });
    const cs = candidates(result);
    expect(cs).toHaveLength(1);
    expect(cs[0].targets).toEqual([{ cartLine: { id: "gid://shopify/CartLine/1", quantity: 1 } }]);
    expect(cs[0].value).toEqual({ fixedAmount: { amount: 99.7, appliesToEachItem: true } });
  });

  test("a fixed-amount discount ignores the setting", () => {
    const result = run({
      config: { useCompareAtPrice: true, discountType: "fixedAmount", fixedAmount: 20, percentage: undefined },
      lines: [{ price: 799, compareAt: 999 }],
    });
    expect(candidates(result)[0].value).toEqual({ fixedAmount: { amount: 20, appliesToEachItem: false } });
  });
});
