/**
 * Reads the "maximum discount per order" a percentage discount can be capped at.
 * Blank means no cap, and a fixed-amount discount never has one. Returns the amount rounded to
 * cents, or an error message when the entry isn't a positive number.
 */
export function parseMaxDiscountAmount(
  raw: string,
  discountType: "percentage" | "fixedAmount"
): { amount: number | null } | { error: string } {
  const text = raw.trim();
  if (discountType !== "percentage" || !text) return { amount: null };
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return { error: "Maximum discount amount must be greater than 0." };
  return { amount: Math.round(value * 100) / 100 };
}
