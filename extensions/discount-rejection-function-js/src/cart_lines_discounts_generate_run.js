/**
 * @typedef {import("../generated/api").InputQuery} RunInput
 * @typedef {import("../generated/api").FunctionRunResult} CartLinesDiscountsGenerateRunResult
 */

/**
 * @param {RunInput} input
 * @returns {CartLinesDiscountsGenerateRunResult}
 */
export function cartLinesDiscountsGenerateRun(input) {
  const metafieldValue = input.discount?.metafield?.value;
  if (!metafieldValue) return { operations: [] };

  let config;
  try {
    config = JSON.parse(metafieldValue);
  } catch {
    return { operations: [] };
  }

  const { productIds, liveCollectionIds, percentage, fixedAmount, discountType, oncePerOrder, maxDiscountedItems, maxDiscountAmount, maxCartItems, allowedCountries, blockedProductTypes, blockedCustomerIds, usageCappedCustomerIds, useCompareAtPrice } = config;

  const rejectableCodes = () =>
    (input.enteredDiscountCodes ?? []).filter((c) => c.rejectable).map((c) => ({ code: c.code }));

  // A customer tagged as blocked (via the Rules page) or who has hit a
  // per-customer usage cap on this reusable code is rejected outright,
  // before any cart contents are even considered.
  const buyerCustomerId = input.cart.buyerIdentity?.customer?.id ?? null;
  if (buyerCustomerId) {
    const isBlocked = Array.isArray(blockedCustomerIds) && blockedCustomerIds.includes(buyerCustomerId);
    const isUsageCapped = Array.isArray(usageCappedCustomerIds) && usageCappedCustomerIds.includes(buyerCustomerId);
    if (isBlocked || isUsageCapped) {
      const codes = rejectableCodes();
      if (codes.length > 0) {
        return {
          operations: [
            {
              enteredDiscountCodesReject: {
                codes,
                message: isUsageCapped
                  ? "This discount code has reached its usage limit for your account."
                  : "This discount code isn't available for your account.",
              },
            },
          ],
        };
      }
      return { operations: [] };
    }
  }

  // Optional country restriction. cart.deliveryGroups is always empty in this
  // target (Shopify only fills it for delivery targets, which never see entered
  // codes), so the shipping address can't be read. The checkout's country
  // (localization) is used instead: Shopify updates it to the shipping country
  // when the buyer enters an address, which is also why prices switch currency.
  // Works for guests. If Shopify supplies no country, the code is allowed.
  if (Array.isArray(allowedCountries) && allowedCountries.length > 0) {
    const checkoutCountry = input.localization?.country?.isoCode;
    const outsideAllowed = Boolean(checkoutCountry) && !allowedCountries.includes(checkoutCountry);
    if (outsideAllowed) {
      const codes = rejectableCodes();
      if (codes.length > 0) {
        return {
          operations: [
            {
              enteredDiscountCodesReject: {
                codes,
                message: `This discount code is only valid for orders shipping to ${allowedCountries.join(", ")}.`,
              },
            },
          ],
        };
      }
      return { operations: [] };
    }
  }

  // Optional cap on the cart's total units (1 = single-item orders only). It counts every
  // line in the cart, not just the items this code applies to.
  if (Number.isInteger(maxCartItems) && maxCartItems > 0) {
    const cartUnits = input.cart.lines.reduce((sum, line) => sum + line.quantity, 0);
    if (cartUnits > maxCartItems) {
      const codes = rejectableCodes();
      if (codes.length > 0) {
        return {
          operations: [
            {
              enteredDiscountCodesReject: {
                codes,
                message:
                  maxCartItems === 1
                    ? "This discount code is only valid for single-item orders."
                    : `This discount code is only valid for orders with ${maxCartItems} items or fewer.`,
              },
            },
          ],
        };
      }
      return { operations: [] };
    }
  }

  const blocked = (Array.isArray(blockedProductTypes) ? blockedProductTypes : ["GWP"])
    .map((t) => (t ?? "").toUpperCase());

  const blockedLine = input.cart.lines.find((line) => {
    const productType = line.merchandise?.product?.productType;
    return productType != null && blocked.includes(productType.toUpperCase());
  });

  if (blockedLine) {
    const codes = rejectableCodes();
    if (codes.length > 0) {
      // Use the product's own casing (e.g. "Accessories") rather than the
      // stored ALL-CAPS value, so the message doesn't read as shouting.
      const matchedType = blockedLine.merchandise?.product?.productType;
      return {
        operations: [
          {
            enteredDiscountCodesReject: {
              codes,
              message: `This discount code can't be used with ${matchedType} items in your cart.`,
            },
          },
        ],
      };
    }
    return { operations: [] };
  }

  // "fixedAmount" is opt-in via discountType; absent/anything else defaults to
  // percentage to stay backward compatible with discounts created before this
  // field existed.
  const isFixedAmount = discountType === "fixedAmount";
  const hasValue = isFixedAmount ? Boolean(fixedAmount) : Boolean(percentage);

  // Eligibility comes from a stored product list when there is one (everything created
  // before this, including collection-based sets, which stored every product in the
  // collection), and otherwise from live collection membership (liveCollectionIds, at most
  // 100). A long product list can't be used for big collections: Shopify gives a Function
  // null for a metafield over 10,000 bytes, so new collection-based sets store no list.
  const hasProductList = Array.isArray(productIds) && productIds.length > 0;
  const hasCollections = Array.isArray(liveCollectionIds) && liveCollectionIds.length > 0;

  if ((!hasProductList && !hasCollections) || !hasValue) {
    return { operations: [] };
  }

  const numericIds = hasProductList ? productIds.map((id) => id.split("/").pop()) : [];

  const eligibleLines = input.cart.lines.filter((line) => {
    const product = line.merchandise?.product;
    if (!product?.id) return false;
    if (hasProductList) return numericIds.includes(product.id.split("/").pop());
    return product.inAnyCollection === true;
  });

  if (eligibleLines.length === 0) return { operations: [] };

  // oncePerOrder is absent on discounts created before this field existed —
  // default to true so their behavior (highest-priced eligible item, 1 unit
  // only) doesn't change.
  const applyOncePerOrder = oncePerOrder !== false;

  let targets;
  if (applyOncePerOrder) {
    const bestLine = eligibleLines.reduce((best, line) => {
      const price = parseFloat(line.cost.amountPerQuantity.amount);
      const bestPrice = parseFloat(best.cost.amountPerQuantity.amount);
      return price > bestPrice ? line : best;
    });
    targets = [{ cartLine: { id: bestLine.id, quantity: 1 } }];
  } else if (Number.isInteger(maxDiscountedItems) && maxDiscountedItems > 0) {
    // Discount at most maxDiscountedItems units across the eligible lines,
    // highest-priced first (same preference once-per-order uses).
    const byPriceDesc = [...eligibleLines].sort(
      (a, b) => parseFloat(b.cost.amountPerQuantity.amount) - parseFloat(a.cost.amountPerQuantity.amount)
    );
    let remaining = maxDiscountedItems;
    targets = [];
    for (const line of byPriceDesc) {
      if (remaining <= 0) break;
      const take = Math.min(line.quantity, remaining);
      targets.push({ cartLine: { id: line.id, quantity: take } });
      remaining -= take;
    }
  } else {
    targets = eligibleLines.map((line) => ({ cartLine: { id: line.id } }));
  }

  // Optional: take the percentage off the line's compare-at ("original") price instead of its current
  // price, for stores whose market catalogs already reduce prices. A line with a compare-at price above
  // its current price gets a flat amount off, worked out so the buyer ends up paying
  // compareAt * (1 - percentage/100); that is the current price minus that figure. A line with no
  // compare-at price gets the plain percentage, and a line already priced at or below the target gets
  // nothing, so the buyer never pays more than the current price. Each line has its own amount, so every
  // targeted line is its own candidate. The cap on a percentage discount isn't combined with this
  // (the forms refuse the pair), so it is not applied here.
  if (!isFixedAmount && useCompareAtPrice === true) {
    const pct = Number(percentage);
    const lineById = new Map(input.cart.lines.map((line) => [line.id, line]));
    const candidates = [];
    for (const target of targets) {
      const line = lineById.get(target.cartLine.id);
      const price = parseFloat(line.cost.amountPerQuantity.amount);
      const compareAt = parseFloat(line.cost.compareAtAmountPerQuantity?.amount);
      if (!Number.isFinite(compareAt) || compareAt <= price) {
        candidates.push({ message: pct + "% off", targets: [target], value: { percentage: { value: pct } } });
        continue;
      }
      const perItem = Math.round((price - compareAt * (1 - pct / 100)) * 100) / 100;
      if (perItem <= 0) continue;
      candidates.push({
        message: pct + "% off the original price",
        targets: [target],
        value: { fixedAmount: { amount: perItem, appliesToEachItem: true } },
      });
    }
    if (candidates.length === 0) return { operations: [] };
    return { operations: [{ productDiscountsAdd: { candidates, selectionStrategy: "ALL" } }] };
  }

  let value = isFixedAmount
    ? { fixedAmount: { amount: Number(fixedAmount), appliesToEachItem: !applyOncePerOrder } }
    : { percentage: { value: Number(percentage) } };

  let message = isFixedAmount
    ? "$" + Number(fixedAmount) + " off"
    : Number(percentage) + "% off";

  // Optional per-order cap on a percentage discount, set in the shop's currency. When the
  // percentage would come to more than the cap, a flat amount equal to the cap is applied
  // across the targeted items instead. Fixed amounts are in the cart's currency, so the cap
  // is converted with presentmentCurrencyRate (shop currency -> checkout currency).
  if (
    !isFixedAmount &&
    typeof maxDiscountAmount === "number" &&
    Number.isFinite(maxDiscountAmount) &&
    maxDiscountAmount > 0
  ) {
    const lineById = new Map(input.cart.lines.map((line) => [line.id, line]));
    const targetedTotal = targets.reduce((sum, target) => {
      const line = lineById.get(target.cartLine.id);
      const units = target.cartLine.quantity ?? line.quantity;
      return sum + parseFloat(line.cost.amountPerQuantity.amount) * units;
    }, 0);
    const rate = Number(input.presentmentCurrencyRate);
    const capInCartCurrency = maxDiscountAmount * (Number.isFinite(rate) && rate > 0 ? rate : 1);
    if (targetedTotal * (Number(percentage) / 100) > capInCartCurrency) {
      value = { fixedAmount: { amount: Math.round(capInCartCurrency * 100) / 100, appliesToEachItem: false } };
      message = Number(percentage) + "% off (up to " + maxDiscountAmount + ")";
    }
  }

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: [{ message, targets, value }],
          selectionStrategy: "FIRST",
        },
      },
    ],
  };
}
