// When to ask a merchant for a review with Shopify's own review modal (shopify.reviews.request()).
//
// The ask comes from the Home page, after the app has visibly done its job: at least
// REVIEW_MIN_ORDERS orders used the merchant's codes in the last 30 days (the same figure the Home page
// shows). It is never tied to a button click or to the first visit. Shopify itself shows the modal at
// most once per 60 days and three times per year, never in the first 24 hours and never on mobile, so
// the ask is kept for a moment the merchant has seen a result rather than spent early.

export const REVIEW_MIN_ORDERS = 3;

/** Wait a moment after the Home page opens, so the modal doesn't cover it while it is still loading. */
export const REVIEW_SHOW_DELAY_MS = 3000;

/** Every outcome the Reviews API reports, as a code. Anything else is recorded as "unknown". */
export const REVIEW_RESULT_CODES = [
  "success",
  "already-open",
  "already-reviewed",
  "annual-limit-reached",
  "cancelled",
  "cooldown-period",
  "merchant-ineligible",
  "mobile-app",
  "open-in-progress",
  "recently-installed",
] as const;

export type ReviewResultCode = (typeof REVIEW_RESULT_CODES)[number] | "unknown";

export function normalizeReviewResultCode(code: unknown): ReviewResultCode {
  return (REVIEW_RESULT_CODES as readonly string[]).includes(String(code)) ? (code as ReviewResultCode) : "unknown";
}

/**
 * The merchant has seen the app work: past setup, and at least REVIEW_MIN_ORDERS orders in the last 30
 * days. `setupDone` is whether the required setup steps are complete, not whether the Getting started
 * card happens to be showing (a test setting can keep that card on the page).
 */
export function isReviewWin(args: { isFirstVisit: boolean; setupDone: boolean; orders: number }): boolean {
  return !args.isFirstVisit && args.setupDone && args.orders >= REVIEW_MIN_ORDERS;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long to wait before trying again in this browser, so a code that can't show the modal isn't
 * retried (and logged) on every visit. Shopify enforces the real limits; this only avoids noise.
 */
export function nextReviewAttemptDelayMs(code: ReviewResultCode): number {
  switch (code) {
    case "success":
      return 60 * DAY_MS; // Shopify won't show it again for 60 days
    case "cooldown-period":
      return 7 * DAY_MS;
    case "annual-limit-reached":
      return 90 * DAY_MS;
    case "already-reviewed":
      return 3650 * DAY_MS; // never again
    case "merchant-ineligible":
      return 30 * DAY_MS;
    default:
      return DAY_MS; // mobile, recently installed, cancelled, already open, unknown
  }
}

/** True when no earlier attempt set a "not before" time that is still in the future. */
export function reviewAttemptDue(notBeforeMs: number | null, nowMs: number): boolean {
  return notBeforeMs === null || !Number.isFinite(notBeforeMs) || nowMs >= notBeforeMs;
}

const NOT_BEFORE_KEY = "bdm-review-not-before";

/** The saved "not before" time for this browser, or null if there is none (or storage is unavailable). */
export function readReviewNotBefore(): number | null | "unavailable" {
  try {
    const raw = localStorage.getItem(NOT_BEFORE_KEY);
    return raw === null ? null : Number(raw);
  } catch {
    return "unavailable"; // without storage the 1-day spacing can't be kept, so don't ask
  }
}

export function saveReviewNotBefore(code: ReviewResultCode, nowMs: number = Date.now()): void {
  try {
    localStorage.setItem(NOT_BEFORE_KEY, String(nowMs + nextReviewAttemptDelayMs(code)));
  } catch {
    /* ignore */
  }
}
