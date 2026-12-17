import { describe, test, expect } from "vitest";
import { buildUsageRows, nextTier, quietLimitNotice, upgradePrompt, usageLevel } from "./plan-usage";

const rows = (over: Partial<Parameters<typeof buildUsageRows>[0]> = {}) =>
  buildUsageRows({
    reusableUsed: 0, reusableLimit: 2,
    bulkUsed: 0, bulkLimit: 50,
    blockedUsed: 0, blockedLimit: 1,
    ...over,
  });

describe("usageLevel", () => {
  test("unlimited, ok, near (80% and up) and at (limit or over)", () => {
    expect(usageLevel(500, null)).toBe("unlimited");
    expect(usageLevel(0, 50)).toBe("ok");
    expect(usageLevel(39, 50)).toBe("ok");
    expect(usageLevel(40, 50)).toBe("near");
    expect(usageLevel(49, 50)).toBe("near");
    expect(usageLevel(50, 50)).toBe("at");
    expect(usageLevel(60, 50)).toBe("at");
    expect(usageLevel(1, 2)).toBe("ok");
    expect(usageLevel(2, 2)).toBe("at");
  });
});

describe("nextTier", () => {
  test("Free to Starter to Pro, and Pro has nowhere to go", () => {
    expect(nextTier("Free")).toBe("Starter");
    expect(nextTier("Starter")).toBe("Pro");
    expect(nextTier("Pro")).toBeNull();
  });
});

describe("upgradePrompt", () => {
  test("nothing when nothing is close to a limit", () => {
    expect(upgradePrompt("Free", rows())).toBeNull();
    expect(upgradePrompt("Free", rows({ reusableUsed: 1, bulkUsed: 10 }))).toBeNull();
  });

  test("nothing on Pro, even with big numbers", () => {
    const proRows = rows({ reusableLimit: null, bulkLimit: null, blockedLimit: null, reusableUsed: 99, bulkUsed: 9999 });
    expect(upgradePrompt("Pro", proRows)).toBeNull();
  });

  test("at a limit: warning that names what the next plan allows", () => {
    const p = upgradePrompt("Free", rows({ reusableUsed: 2 }));
    expect(p?.tone).toBe("warning");
    expect(p?.heading).toBe("You've reached a limit on the Free plan");
    expect(p?.nextTier).toBe("Starter");
    expect(p?.message).toBe(
      "You're using all of your 2 reusable codes. Starter allows 10 reusable codes. Your existing codes keep working either way."
    );
  });

  test("several limits reached are listed together", () => {
    const p = upgradePrompt("Free", rows({ reusableUsed: 2, bulkUsed: 50 }));
    expect(p?.message).toContain("all of your 2 reusable codes and 50 active bulk codes");
    expect(p?.message).toContain("Starter allows 10 reusable codes and 5,000 active bulk codes");
  });

  test("close to a limit: info, with how much is used", () => {
    const p = upgradePrompt("Free", rows({ bulkUsed: 42 }));
    expect(p?.tone).toBe("info");
    expect(p?.heading).toBe("You're close to a limit on the Free plan");
    expect(p?.message).toContain("42 of your 50 active bulk codes");
  });

  test("a limit reached wins over one that is only close", () => {
    const p = upgradePrompt("Free", rows({ reusableUsed: 2, bulkUsed: 45 }));
    expect(p?.tone).toBe("warning");
    expect(p?.message).not.toContain("active bulk codes");
  });

  test("on Starter, the next plan is Pro and unlimited is said plainly", () => {
    const p = upgradePrompt("Starter", rows({ reusableLimit: 10, reusableUsed: 10, bulkLimit: 5000, blockedLimit: 5 }));
    expect(p?.nextTier).toBe("Pro");
    expect(p?.message).toContain("Pro allows unlimited reusable codes");
  });

  test("no prompt when the next plan wouldn't raise the limit that was hit", () => {
    // A goodwill allowance above Starter's 10 (say 12) is at its limit, but Starter's 10 is lower.
    const p = upgradePrompt("Free", rows({ reusableLimit: 12, reusableUsed: 12 }));
    expect(p).toBeNull();
  });
});

describe("quietLimitNotice", () => {
  test("a Free store at a limit gets one plain sentence", () => {
    expect(quietLimitNotice("Free", rows({ reusableUsed: 2 }))).toBe("You're using all of your 2 reusable codes on the Free plan.");
    expect(quietLimitNotice("Free", rows({ reusableUsed: 2, bulkUsed: 50 }))).toBe(
      "You're using all of your 2 reusable codes and 50 active bulk codes on the Free plan."
    );
  });

  test("nothing when merely close to a limit, or with room to spare", () => {
    expect(quietLimitNotice("Free", rows({ bulkUsed: 45 }))).toBeNull();
    expect(quietLimitNotice("Free", rows())).toBeNull();
  });

  test("nothing on a paid plan, even at a limit", () => {
    expect(quietLimitNotice("Starter", rows({ reusableLimit: 10, reusableUsed: 10 }))).toBeNull();
    expect(quietLimitNotice("Pro", rows({ reusableLimit: null, reusableUsed: 500 }))).toBeNull();
  });

  test("nothing when the next plan wouldn't raise the limit that was hit", () => {
    expect(quietLimitNotice("Free", rows({ reusableLimit: 12, reusableUsed: 12 }))).toBeNull();
  });
});
