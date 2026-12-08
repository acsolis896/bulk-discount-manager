/**
 * Reads the "calculate from the compare-at price" setting of a percentage discount.
 * The setting only means something for a percentage discount, so a fixed-amount discount is always
 * off. It can't be combined with the per-order dollar cap (the Function doesn't apply the cap in this
 * mode), so asking for both is an error rather than a silently ignored cap.
 */
export function parseUseCompareAtPrice(
  raw: string,
  discountType: "percentage" | "fixedAmount",
  hasMaxDiscountAmount: boolean
): { value: boolean } | { error: string } {
  if (discountType !== "percentage" || raw !== "1") return { value: false };
  if (hasMaxDiscountAmount) {
    return { error: "Calculating from the compare-at price can't be combined with a maximum discount per order. Turn one of them off." };
  }
  return { value: true };
}
