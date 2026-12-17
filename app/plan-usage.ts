// What a shop is using against its plan, and when to suggest the next plan. Pure, so the rules can be
// tested without a database. Nothing here blocks anything: the limits themselves are enforced where
// codes are created (app/billing.server.ts); this only describes them and points to an upgrade.

import { PLAN_LIMITS, type PlanTier } from "./billing";

export type UsageLevel = "unlimited" | "ok" | "near" | "at";
export type ResourceKey = "reusable" | "bulk" | "blocked";

/** A limit counts as "near" once this fraction of it is used. */
export const NEAR_LIMIT_FRACTION = 0.8;

export function usageLevel(used: number, limit: number | null): UsageLevel {
  if (limit === null) return "unlimited";
  if (used >= limit) return "at";
  if (limit > 0 && used / limit >= NEAR_LIMIT_FRACTION) return "near";
  return "ok";
}

export function nextTier(tier: PlanTier): PlanTier | null {
  if (tier === "Free") return "Starter";
  if (tier === "Starter") return "Pro";
  return null;
}

export interface UsageRow {
  key: ResourceKey;
  label: string;
  /** Singular and plural nouns, for sentences. */
  noun: string;
  used: number;
  limit: number | null;
  level: UsageLevel;
}

export function buildUsageRows(args: {
  reusableUsed: number;
  reusableLimit: number | null;
  bulkUsed: number;
  bulkLimit: number | null;
  blockedUsed: number;
  blockedLimit: number | null;
}): UsageRow[] {
  const row = (key: ResourceKey, label: string, noun: string, used: number, limit: number | null): UsageRow => ({
    key,
    label,
    noun,
    used,
    limit,
    level: usageLevel(used, limit),
  });
  return [
    row("reusable", "Reusable codes", "reusable codes", args.reusableUsed, args.reusableLimit),
    row("bulk", "Active bulk codes", "active bulk codes", args.bulkUsed, args.bulkLimit),
    row("blocked", "Blocked product types", "blocked product types", args.blockedUsed, args.blockedLimit),
  ];
}

function nextLimit(key: ResourceKey, tier: PlanTier): number | null {
  const l = PLAN_LIMITS[tier];
  return key === "reusable" ? l.reusableCodes : key === "bulk" ? l.bulkCodes : l.blockedProductTypes;
}

const fmt = (n: number) => n.toLocaleString("en-US");

const joinAnd = (parts: string[]) =>
  parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

export interface UpgradePrompt {
  tone: "warning" | "info";
  heading: string;
  message: string;
  nextTier: PlanTier;
}

/**
 * Which limits are reached or close, and of those, the ones the next plan would actually raise. A
 * limit the next plan doesn't raise (say a goodwill allowance above Starter's) is left out, so a
 * suggestion never promises more than the upgrade gives.
 */
function flaggedLimits(tier: PlanTier, rows: UsageRow[]) {
  const upgradeTo = nextTier(tier);
  if (!upgradeTo) return null;
  const at = rows.filter((r) => r.level === "at");
  const near = rows.filter((r) => r.level === "near");
  const flagged = at.length > 0 ? at : near;
  const raised = flagged.filter((r) => {
    const target = nextLimit(r.key, upgradeTo);
    return target === null || (r.limit !== null && target > r.limit);
  });
  if (raised.length === 0) return null;
  return { upgradeTo, atLimit: at.length > 0, raised };
}

/**
 * The suggestion to show at the top of the Plans page, or null. It appears only when a limit is reached
 * ("at") or close ("near"), and only when there is a bigger plan to move to.
 */
export function upgradePrompt(tier: PlanTier, rows: UsageRow[]): UpgradePrompt | null {
  const found = flaggedLimits(tier, rows);
  if (!found) return null;
  const { upgradeTo, atLimit, raised } = found;

  // At a limit, one "all of your" covers the whole list; near a limit, each item says how much is used.
  const usingText = atLimit
    ? `all of your ${joinAnd(raised.map((r) => `${fmt(r.limit as number)} ${r.noun}`))}`
    : joinAnd(raised.map((r) => `${fmt(r.used)} of your ${fmt(r.limit as number)} ${r.noun}`));
  const allowText = joinAnd(
    raised.map((r) => {
      const target = nextLimit(r.key, upgradeTo);
      return `${target === null ? "unlimited" : fmt(target)} ${r.noun}`;
    })
  );

  return {
    tone: atLimit ? "warning" : "info",
    heading: atLimit ? `You've reached a limit on the ${tier} plan` : `You're close to a limit on the ${tier} plan`,
    message: `You're using ${usingText}. ${upgradeTo} allows ${allowText}. Your existing codes keep working either way.`,
    nextTier: upgradeTo,
  };
}

/**
 * The one quiet line for the Home page: only for the Free plan, and only when a limit has actually been
 * reached (not merely close). Returns the sentence without a link, or null.
 */
export function quietLimitNotice(tier: PlanTier, rows: UsageRow[]): string | null {
  if (tier !== "Free") return null;
  const found = flaggedLimits(tier, rows);
  if (!found || !found.atLimit) return null;
  return `You're using all of your ${joinAnd(found.raised.map((r) => `${fmt(r.limit as number)} ${r.noun}`))} on the Free plan.`;
}
