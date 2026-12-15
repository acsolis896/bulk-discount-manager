/**
 * Reads the new value for an existing discount: a percentage (1 to 100) or a fixed amount (more than 0,
 * rounded to cents). The discount's type is never changed here, only the number inside it.
 */
export function parseDiscountValue(
  raw: string,
  discountType: "percentage" | "fixedAmount"
): { value: number } | { error: string } {
  const value = Number(raw.trim() || NaN);
  if (discountType === "percentage") {
    if (!Number.isFinite(value) || value < 1 || value > 100) return { error: "Percentage must be between 1 and 100." };
    return { value };
  }
  if (!Number.isFinite(value) || value <= 0) return { error: "Fixed amount must be greater than 0." };
  return { value: Math.round(value * 100) / 100 };
}
