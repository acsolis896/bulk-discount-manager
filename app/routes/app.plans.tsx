import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { FEATURE_LOCKS_ENABLED, PLAN_LIMITS, blockedTypeLimitFor, type PlanTier } from "../billing";
import { getPlanUsage } from "../billing.server";
import db from "../db.server";
import { getRecentCodeStats } from "../home-stats.server";
import { formatMoney } from "../home-stats";
import { buildUsageRows, upgradePrompt } from "../plan-usage";
import { CardTitle } from "../components/CardTitle";
import { FormStyles } from "../components/FormStyles";

// Matches the app handle Shopify shows in admin.shopify.com URLs for this
// app (e.g. .../apps/bulk-discount-manager-7) — used to deep-link merchants
// straight to the native plan selection page.
const APP_HANDLE = "bulk-discount-manager-7";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, billing, session } = await authenticate.admin(request);
  const usage = await getPlanUsage(admin, billing, session.shop);
  const storeHandle = session.shop.replace(".myshopify.com", "");
  const pricingUrl = `https://admin.shopify.com/store/${storeHandle}/charges/${APP_HANDLE}/pricing_plans`;
  // A private plan (e.g. "Multi-store Pro") maps to a standard tier for its
  // limits but has its own price, so don't show it as the public tier.
  const isCustomPlan = usage.planName !== null && usage.planName.trim().toLowerCase() !== usage.tier.toLowerCase();
  const blockedUsed = await db.blockedProductType.count({ where: { shop: session.shop } });
  const blockedLimit = blockedTypeLimitFor(usage.tier);

  // The same last-30-days figures as the Home page. A failure here must not break the Plans page.
  let recent: { orders: number; sales: string | null } | null = null;
  try {
    const stats = await getRecentCodeStats(session.shop);
    recent = {
      orders: stats.orders,
      sales: stats.sales[0] ? formatMoney(stats.sales[0].total, stats.sales[0].currency) : null,
    };
  } catch (error) {
    console.error("Failed to load recent code stats for the Plans page", error);
  }

  return { ...usage, pricingUrl, isCustomPlan, blockedUsed, blockedLimit, recent };
};

const PRICES: Record<PlanTier, string> = {
  Free: "$0/month",
  Starter: "$19.99/month or $199.90/year",
  Pro: "$49.99/month or $499.90/year",
};

// Built from the same rules the app enforces, so this page can't drift from them.
function featuresFor(tier: PlanTier): string[] {
  const l = PLAN_LIMITS[tier];
  const list: string[] = [
    l.reusableCodes === null ? "Unlimited reusable codes" : `Up to ${l.reusableCodes} reusable codes`,
    l.bulkCodes === null ? "Unlimited active bulk codes" : `Up to ${l.bulkCodes.toLocaleString("en-US")} active bulk codes`,
    l.blockedProductTypes === null
      ? "Unlimited blocked product types"
      : `${l.blockedProductTypes} blocked product type${l.blockedProductTypes === 1 ? "" : "s"}`,
    FEATURE_LOCKS_ENABLED
      ? "Customer tag and segment targeting, collections and CSV import"
      : "Country restrictions, discount caps, per-customer limits, customer targeting, collections and CSV import",
  ];
  if (FEATURE_LOCKS_ENABLED) {
    if (l.features.countryRestriction) list.push("Country restrictions");
    if (l.features.discountCap) list.push("Maximum discount per order");
    if (l.features.usesPerCustomer) list.push("Limit uses per customer");
    if (l.features.maxCartItems) list.push("Maximum items in the cart");
  }
  if (l.prioritySupport) list.push("Priority support");
  return list;
}

const PLANS: PlanTier[] = ["Free", "Starter", "Pro"];

export default function PlansPage() {
  const { tier, bulkLimit, bulkUsed, reusableLimit, reusableUsed, blockedUsed, blockedLimit, recent, pricingUrl, planName, isCustomPlan } =
    useLoaderData<typeof loader>();
  const usageRows = buildUsageRows({ reusableUsed, reusableLimit, bulkUsed, bulkLimit, blockedUsed, blockedLimit });
  const prompt = upgradePrompt(tier, usageRows);

  return (
    <s-page heading="Plans">
      <FormStyles />
      {prompt && (
        <s-banner tone={prompt.tone} heading={prompt.heading}>
          <s-paragraph>{prompt.message}</s-paragraph>
          <s-button slot="secondary-actions" href={pricingUrl} target="_top">
            See the {prompt.nextTier} plan
          </s-button>
        </s-banner>
      )}
      <s-section>
        <CardTitle>View or change plan</CardTitle>
        <s-stack direction="block" gap="base">
          <s-paragraph>
            You're on the <s-text emphasis="bold">{isCustomPlan ? planName : tier}</s-text> plan
            {isCustomPlan ? ` (${tier} features)` : ""}.
          </s-paragraph>
          <div>
            <s-button href={pricingUrl} target="_top" variant="primary">
              Change plan
            </s-button>
          </div>
        </s-stack>
      </s-section>

      <s-section>
        <CardTitle>Your usage</CardTitle>
        <s-stack direction="block" gap="base">
          {usageRows.map((row) => (
            <div key={row.key}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", marginBottom: "6px" }}>
                <s-text>{row.label}</s-text>
                <s-text emphasis="bold">
                  {row.limit === null ? `${row.used.toLocaleString("en-US")} (unlimited)` : `${row.used.toLocaleString("en-US")} / ${row.limit.toLocaleString("en-US")}`}
                </s-text>
              </div>
              {row.limit !== null && (
                <div style={{ height: "8px", borderRadius: "4px", background: "#e1e3e5", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      width: `${Math.min(100, Math.round((row.used / row.limit) * 100))}%`,
                      background: row.level === "at" ? "#d82c0d" : row.level === "near" ? "#b98900" : "#29845a",
                    }}
                  />
                </div>
              )}
            </div>
          ))}
          {recent && (
            <s-paragraph style={{ fontSize: "13px", color: "#6d7175" }}>
              {recent.orders === 0
                ? "No orders have used your codes in the last 30 days."
                : `In the last 30 days, ${recent.orders.toLocaleString("en-US")} order${recent.orders === 1 ? "" : "s"} used your codes${recent.sales ? ` (${recent.sales} in sales)` : ""}.`}
            </s-paragraph>
          )}
        </s-stack>
      </s-section>

      <s-section>
        <CardTitle>Compare plans</CardTitle>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "12px" }}>
          {PLANS.map((planTier) => {
            const isCurrent = !isCustomPlan && tier === planTier;
            return (
              <s-box
                key={planTier}
                padding="base"
                borderWidth={isCurrent ? "large" : "base"}
                borderColor={isCurrent ? "strong" : "subdued"}
                borderRadius="base"
                background="base"
              >
                <s-stack direction="block" gap="small">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                    <s-text emphasis="bold" style={{ fontSize: "16px" }}>{planTier}</s-text>
                    {isCurrent && <s-badge tone="success">Current plan</s-badge>}
                  </div>
                  <s-text emphasis="bold">{PRICES[planTier]}</s-text>
                  {featuresFor(planTier).map((line) => (
                    <s-paragraph key={line} style={{ fontSize: "13px", color: "#6d7175" }}>✓ {line}</s-paragraph>
                  ))}
                </s-stack>
              </s-box>
            );
          })}
          {isCustomPlan && (
            <s-box padding="base" borderWidth="large" borderColor="strong" borderRadius="base" background="base">
              <s-stack direction="block" gap="small">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                  <s-text emphasis="bold" style={{ fontSize: "16px" }}>{planName}</s-text>
                  <s-badge tone="success">Current plan</s-badge>
                </div>
                <s-text emphasis="bold">Custom plan</s-text>
                <s-paragraph style={{ fontSize: "13px", color: "#6d7175" }}>
                  {featuresFor(tier).join(" · ")}
                </s-paragraph>
              </s-stack>
            </s-box>
          )}
        </div>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (h) => boundary.headers(h);
