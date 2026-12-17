import { describe, test, expect } from "vitest";
import {
  REVIEW_MIN_ORDERS,
  isReviewWin,
  normalizeReviewResultCode,
  nextReviewAttemptDelayMs,
  reviewAttemptDue,
} from "./review-prompt";

const DAY = 24 * 60 * 60 * 1000;

describe("isReviewWin", () => {
  test("needs a finished setup and enough recent orders", () => {
    expect(isReviewWin({ isFirstVisit: false, showChecklist: false, orders: REVIEW_MIN_ORDERS })).toBe(true);
    expect(isReviewWin({ isFirstVisit: false, showChecklist: false, orders: 50 })).toBe(true);
  });

  test("not on the first visit, while setup is unfinished, or with too few orders", () => {
    expect(isReviewWin({ isFirstVisit: true, showChecklist: false, orders: 10 })).toBe(false);
    expect(isReviewWin({ isFirstVisit: false, showChecklist: true, orders: 10 })).toBe(false);
    expect(isReviewWin({ isFirstVisit: false, showChecklist: false, orders: REVIEW_MIN_ORDERS - 1 })).toBe(false);
    expect(isReviewWin({ isFirstVisit: false, showChecklist: false, orders: 0 })).toBe(false);
  });
});

describe("normalizeReviewResultCode", () => {
  test("keeps the codes Shopify documents and calls anything else unknown", () => {
    expect(normalizeReviewResultCode("cooldown-period")).toBe("cooldown-period");
    expect(normalizeReviewResultCode("success")).toBe("success");
    expect(normalizeReviewResultCode("something-new")).toBe("unknown");
    expect(normalizeReviewResultCode(undefined)).toBe("unknown");
    expect(normalizeReviewResultCode("<script>")).toBe("unknown");
  });
});

describe("nextReviewAttemptDelayMs", () => {
  test("waits out Shopify's own limits and retries soft failures after a day", () => {
    expect(nextReviewAttemptDelayMs("success")).toBe(60 * DAY);
    expect(nextReviewAttemptDelayMs("cooldown-period")).toBe(7 * DAY);
    expect(nextReviewAttemptDelayMs("annual-limit-reached")).toBe(90 * DAY);
    expect(nextReviewAttemptDelayMs("merchant-ineligible")).toBe(30 * DAY);
    expect(nextReviewAttemptDelayMs("mobile-app")).toBe(DAY);
    expect(nextReviewAttemptDelayMs("recently-installed")).toBe(DAY);
    expect(nextReviewAttemptDelayMs("unknown")).toBe(DAY);
  });

  test("an existing review means never ask again", () => {
    expect(nextReviewAttemptDelayMs("already-reviewed")).toBeGreaterThan(3000 * DAY);
  });
});

describe("reviewAttemptDue", () => {
  test("due when nothing is saved or the saved time has passed", () => {
    expect(reviewAttemptDue(null, 1000)).toBe(true);
    expect(reviewAttemptDue(500, 1000)).toBe(true);
    expect(reviewAttemptDue(1000, 1000)).toBe(true);
  });

  test("not due before the saved time", () => {
    expect(reviewAttemptDue(2000, 1000)).toBe(false);
  });

  test("a garbled saved value doesn't block asking forever", () => {
    expect(reviewAttemptDue(Number("abc"), 1000)).toBe(true);
  });
});
