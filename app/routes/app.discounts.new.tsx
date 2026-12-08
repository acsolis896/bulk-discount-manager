import { useState, useCallback, useRef, useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { numericInputHandler } from "../numeric-input";
import { CSV_TOO_LARGE_ERROR, MAX_CSV_BYTES } from "../csv-upload";
import { BAD_FORM_ERROR, parseIdList } from "../form-ids";
import { MAX_DISCOUNTED_ITEMS_ENABLED, useCountryRestrictionEnabled } from "../feature-flags";
import { saveFunctionConfig, discountNodeId, configSizeProblem, splitCollections, expandCollectionProducts } from "../function-config.server";
import { CountryPicker } from "../components/CountryPicker";
import { UpgradeNote } from "../components/UpgradeNote";
import { CardTitle } from "../components/CardTitle";
import { FormStyles } from "../components/FormStyles";
import { parseAllowedCountries } from "../countries";
import { checkCodeQuota, getPlanFeatures } from "../billing.server";
import { isFeatureBlocked, featureBlockedMessage, type PlanFeature } from "../billing";
import { applyEligibility, listSegments } from "../eligibility.server";
import { parseMaxDiscountAmount } from "../discount-cap";
import { parseUseCompareAtPrice } from "../compare-at";
import { getShopCurrencyCode, getShopTimeZone } from "../shop.server";
import { endOfDayIso } from "../dates";
import { shouldRequestReviewAfterCreation } from "../review-prompt";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session, billing } = await authenticate.admin(request);
  const segments = await listSegments(admin);
  const features = await getPlanFeatures(billing, session.shop);
  const currencyCode = await getShopCurrencyCode(admin);
  return { segments, features, currencyCode };
};

type ParsedCode = { code: string; used: boolean };

function parseCSVCodes(text: string): ParsedCode[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim().replace(/^["']|["']$/g, "").toLowerCase());
  const codeIdx = headers.indexOf("code");
  if (codeIdx === -1) return [];
  const statusIdx = headers.indexOf("status");
  return lines
    .slice(1)
    .map((line) => {
      const cols = line.split(",");
      const code = cols[codeIdx]?.trim().replace(/^["']|["']$/g, "").toUpperCase() ?? "";
      const status = statusIdx >= 0 ? cols[statusIdx]?.trim().replace(/^["']|["']$/g, "").toLowerCase() : "";
      return code ? { code, used: status === "used" } : null;
    })
    .filter((c): c is ParsedCode => c !== null);
}

export const action = async ({ request }: ActionFunctionArgs) => {
  try {
    const { admin, session, billing } = await authenticate.admin(request);
    const formData = await request.formData();

    const title = String(formData.get("title") || "Bulk Discount");
    const discountType = String(formData.get("discountType") || "percentage") === "fixedAmount" ? "fixedAmount" : "percentage";
    const percentage = Number(formData.get("percentage") || 0);
    const fixedAmount = Number(formData.get("fixedAmount") || 0);
    const oncePerOrder = formData.get("oncePerOrder") !== "0";
    const maxItemsRaw = String(formData.get("maxDiscountedItems") || "").trim();
    const parsedMaxItems = !oncePerOrder && maxItemsRaw ? Number(maxItemsRaw) : null;
    if (parsedMaxItems !== null && (!Number.isFinite(parsedMaxItems) || parsedMaxItems < 1)) {
      return { error: "Max items discounted must be a whole number of 1 or more." };
    }
    const maxDiscountedItems = parsedMaxItems !== null ? Math.floor(parsedMaxItems) : null;
    const capResult = parseMaxDiscountAmount(String(formData.get("maxDiscountAmount") || ""), discountType);
    if ("error" in capResult) return { error: capResult.error };
    const maxDiscountAmount = capResult.amount;
    const compareAtResult = parseUseCompareAtPrice(String(formData.get("useCompareAtPrice") || ""), discountType, maxDiscountAmount !== null);
    if ("error" in compareAtResult) return { error: compareAtResult.error };
    const useCompareAtPrice = compareAtResult.value;
    const countriesResult = parseAllowedCountries(String(formData.get("allowedCountries") || ""));
    if ("error" in countriesResult) return { error: countriesResult.error };
    const allowedCountries = countriesResult.countries;
    const codeMode = String(formData.get("codeMode") || "generate");
    const endsAtRaw = String(formData.get("endsAt") || "");
    // The chosen date is the end of that day in the store's own time zone.
    const endsAt = endsAtRaw ? endOfDayIso(endsAtRaw, await getShopTimeZone(admin)) : null;
    if (endsAtRaw && !endsAt) return { error: "The expiration date isn't a valid date." };
    const usageLimitOne = formData.get("usageLimitOne") === "1";
    const oncePerCustomer = formData.get("oncePerCustomer") === "1";
    const combinesWithProduct = formData.get("combinesWithProduct") === "1";
    const combinesWithOrder = formData.get("combinesWithOrder") === "1";
    const combinesWithShipping = formData.get("combinesWithShipping") === "1";
    const eligibilityMode = (["all", "tags", "segment"] as const).includes(String(formData.get("eligibilityMode")) as "all" | "tags" | "segment")
      ? (String(formData.get("eligibilityMode")) as "all" | "tags" | "segment")
      : "all";
    const requiredTag = String(formData.get("requiredTag") || "").trim();
    const blockedTag = String(formData.get("blockedTag") || "").trim();
    const selectedSegmentId = String(formData.get("segmentId") || "").trim();
    const productIds = parseIdList(formData.get("productIds"));
    const collectionIds = parseIdList(formData.get("collectionIds"));
    if (!productIds || !collectionIds) return { error: BAD_FORM_ERROR };

    if (discountType === "percentage") {
      if (!percentage || percentage < 1 || percentage > 100) {
        return { error: "Percentage must be between 1 and 100." };
      }
    } else {
      if (!fixedAmount || fixedAmount <= 0) {
        return { error: "Fixed amount must be greater than 0." };
      }
    }
    if (productIds.length === 0 && collectionIds.length === 0) {
      return { error: "Select at least one eligible product or collection." };
    }

    // Build the codes list
    let finalCodes: string[];

    let preUsedCodes: string[] = [];

    if (codeMode === "import") {
      const csvFile = formData.get("csvFile");
      if (!csvFile || typeof csvFile === "string") {
        return { error: "Please upload a CSV file." };
      }
      if ((csvFile as File).size > MAX_CSV_BYTES) return { error: CSV_TOO_LARGE_ERROR };
      const text = await (csvFile as File).text();
      const parsed = parseCSVCodes(text);
      if (parsed.length === 0) {
        return { error: 'No codes found. Make sure the CSV has a column named "Code".' };
      }
      if (parsed.length > 5000) {
        return { error: "Maximum 5,000 codes per import." };
      }
      preUsedCodes = parsed.filter((c) => c.used).map((c) => c.code);
      finalCodes = parsed.filter((c) => !c.used).map((c) => c.code);
      if (finalCodes.length === 0) {
        return { error: "No unused codes found in the CSV — all codes are marked as Used." };
      }
    } else {
      const prefix = String(formData.get("prefix") || "")
        .toUpperCase()
        .replace(/[^A-Z0-9\-_]/g, "")
        .replace(/^[\-_]+|[\-_]+$/g, "");
      const codeCount = Math.min(Math.max(Number(formData.get("codeCount") || 100), 1), 5000);
      const codeLength = Math.min(Math.max(Number(formData.get("codeLength") || 6), 4), 12);

      if (!prefix) return { error: "Code prefix is required." };

      const randomSuffix = () => {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        let s = "";
        for (let i = 0; i < codeLength; i++) s += chars[Math.floor(Math.random() * chars.length)];
        return s;
      };
      const codeSet = new Set<string>();
      while (codeSet.size < codeCount) codeSet.add(`${prefix}-${randomSuffix()}`);
      finalCodes = Array.from(codeSet);
    }

    const quota = await checkCodeQuota(admin, billing, session.shop, finalCodes.length);
    if (!quota.allowed) {
      return {
        error: `Your ${quota.tier} plan allows up to ${quota.limit} active bulk codes (currently using ${quota.current}). Upgrade on the Plans page to create more.`,
      };
    }

    // Features that need a paid plan (existing codes are never affected; this only applies when creating).
    const lockedFeatures: [PlanFeature, boolean][] = [
      ["countryRestriction", allowedCountries.length > 0],
      ["discountCap", maxDiscountAmount !== null],
    ];
    for (const [feature, isSet] of lockedFeatures) {
      if (isFeatureBlocked(quota.tier, session.shop, feature, { isSet, wasSet: false })) {
        return { error: featureBlockedMessage(feature, quota.tier) };
      }
    }

    // Up to 100 collections are matched live at checkout, so the config stores only their IDs (a
    // long product list can pass the 10,000-byte limit Shopify applies to what a Function can read).
    // Over 100, Shopify can't take them as a list variable, so list the products in them instead.
    const { liveCollectionIds, expandCollectionIds } = splitCollections(collectionIds);
    let resolvedProductIds = [...productIds];
    if (expandCollectionIds.length > 0) {
      const expanded = await expandCollectionProducts(admin, expandCollectionIds);
      if (expanded.error) return { error: expanded.error };
      resolvedProductIds = [...new Set([...resolvedProductIds, ...expanded.productIds])];
    }
    if (resolvedProductIds.length === 0 && liveCollectionIds.length === 0) {
      return {
        error: expandCollectionIds.length > 0
          ? "No products found in the selected collections. If you just created or edited them, wait a few minutes for Shopify to finish updating, then try again."
          : "Select at least one eligible product or collection.",
      };
    }

    const sizeProblem = configSizeProblem(resolvedProductIds);
    if (sizeProblem) return { error: sizeProblem };

    // Step 1: create the discount — try each code until one isn't a duplicate
    let discountId: string | null = null;
    let firstCodeIndex = 0;
    for (let i = 0; i < finalCodes.length; i++) {
      const createRes = await admin.graphql(
        `#graphql
        mutation CreateBulkCodeDiscount($input: DiscountCodeAppInput!) {
          discountCodeAppCreate(codeAppDiscount: $input) {
            codeAppDiscount { discountId }
            userErrors { field message }
          }
        }`,
        {
          variables: {
            input: {
              title,
              functionHandle: "discount-rejection-function-js",
              startsAt: new Date().toISOString(),
              ...(endsAt ? { endsAt } : {}),
              appliesOncePerCustomer: oncePerCustomer,
              ...(usageLimitOne ? { usageLimit: 1 } : {}),
              code: finalCodes[i],
              discountClasses: ["PRODUCT"],
              combinesWith: {
                productDiscounts: combinesWithProduct,
                orderDiscounts: combinesWithOrder,
                shippingDiscounts: combinesWithShipping,
              },
            },
          },
        }
      );
      const createData = await createRes.json();
      const createErrors = createData.data?.discountCodeAppCreate?.userErrors ?? [];
      const isDuplicate = createErrors.some((e: { message: string }) => e.message.toLowerCase().includes("unique"));
      if (isDuplicate) continue;
      if (createErrors.length > 0) {
        return { error: `Creating discount: ${createErrors.map((e: { message: string }) => e.message).join(", ")}` };
      }
      discountId = createData.data?.discountCodeAppCreate?.codeAppDiscount?.discountId ?? null;
      firstCodeIndex = i;
      break;
    }
    if (!discountId) return { error: "Failed to create discount — all codes may already be in use in other discount sets." };
    const firstCode = finalCodes[firstCodeIndex];

    // Fetch this shop's blocked product types to bake into metafield
    const blockedRows = await db.blockedProductType.findMany({
      where: { shop: session.shop },
      select: { productType: true },
    });
    const blockedProductTypes = blockedRows.length > 0
      ? blockedRows.map((r: { productType: string }) => r.productType)
      : ["GWP"]; // default fallback

    // Step 2: save function configuration metafield
    const saved = await saveFunctionConfig(admin, {
      ownerId: discountId,
      readId: discountNodeId(discountId),
      value: JSON.stringify({
        productIds: resolvedProductIds,
        collectionIds,
        ...(liveCollectionIds.length > 0 ? { liveCollectionIds } : {}),
        discountType,
        ...(discountType === "fixedAmount" ? { fixedAmount } : { percentage }),
        oncePerOrder,
        ...(maxDiscountedItems !== null ? { maxDiscountedItems } : {}),
        ...(maxDiscountAmount !== null ? { maxDiscountAmount } : {}),
        ...(useCompareAtPrice ? { useCompareAtPrice } : {}),
        ...(allowedCountries.length > 0 ? { allowedCountries } : {}),
        blockedProductTypes,
      }),
    });
    if (!saved.ok) {
      // Don't leave a discount behind that exists but can never apply.
      try {
        await admin.graphql(
          `#graphql
          mutation DeleteUnconfiguredDiscount($id: ID!) {
            discountCodeDelete(id: $id) { userErrors { message } }
          }`,
          { variables: { id: discountNodeId(discountId) } }
        );
      } catch { /* best effort */ }
      return { error: `Saving configuration: ${saved.message}. Nothing was created, please try again.` };
    }

    let eligibilityWarning: string | null = null;
    if (eligibilityMode !== "all") {
      eligibilityWarning = await applyEligibility(
        admin,
        discountId,
        `${title} Eligible`,
        eligibilityMode,
        requiredTag,
        blockedTag,
        selectedSegmentId
      );
    }

    // Step 3: bulk-add remaining codes in batches of 250 (skip the one used for creation)
    const remainingCodes = finalCodes
      .filter((_, i) => i !== firstCodeIndex)
      .map((code) => ({ code }));
    for (let i = 0; i < remainingCodes.length; i += 250) {
      const batch = remainingCodes.slice(i, i + 250);
      const bulkRes = await admin.graphql(
        `#graphql
        mutation AddBulkCodes($discountId: ID!, $codes: [DiscountRedeemCodeInput!]!) {
          discountRedeemCodeBulkAdd(discountId: $discountId, codes: $codes) {
            bulkCreation { id codesCount }
            userErrors { field message }
          }
        }`,
        { variables: { discountId, codes: batch } }
      );

      const bulkData = await bulkRes.json();
      const bulkErrors = (bulkData.data?.discountRedeemCodeBulkAdd?.userErrors ?? [])
        .filter((e: { message: string }) => !e.message.toLowerCase().includes("unique"));
      if (bulkErrors.length > 0) {
        return {
          error: `Adding codes: ${bulkErrors.map((e: { message: string }) => e.message).join(", ")}`,
          discountId,
        };
      }
    }

    // Save historically used codes to DB so they show on the details page
    if (preUsedCodes.length > 0) {
      // Remove any stale records for these codes (from a previously deleted set)
      await db.preUsedCode.deleteMany({
        where: { shop: session.shop, code: { in: preUsedCodes } },
      });
      await db.preUsedCode.createMany({
        data: preUsedCodes.map((code) => ({
          shop: session.shop,
          discountId,
          code,
        })),
      });
    }

    // Record active codes with their creation date, so exports can show
    // which codes were added when (Shopify doesn't expose this itself).
    await db.issuedCode.createMany({
      data: finalCodes.map((code) => ({ shop: session.shop, discountId, code })),
      skipDuplicates: true,
    });

    return {
      discountId,
      title,
      discountType,
      percentage,
      fixedAmount,
      codeCount: finalCodes.length,
      preUsedCount: preUsedCodes.length,
      firstCode,
      eligibilityWarning,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { error: `Unexpected error: ${message}` };
  }
};

type SelectedItem = { id: string; title: string };

export default function CreateBulkDiscount() {
  const countryRestrictionEnabled = useCountryRestrictionEnabled();
  const { segments, features, currencyCode } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState("Bulk Discount");
  const [discountType, setDiscountType] = useState<"percentage" | "fixedAmount">("percentage");
  const [percentage, setPercentage] = useState("20");
  const [fixedAmount, setFixedAmount] = useState("10");
  const [oncePerOrder, setOncePerOrder] = useState(true);
  const [maxDiscountedItems, setMaxDiscountedItems] = useState("");
  const [maxDiscountAmount, setMaxDiscountAmount] = useState("");
  const [useCompareAtPrice, setUseCompareAtPrice] = useState(false);
  const [allowedCountries, setAllowedCountries] = useState<string[]>([]);
  const [eligibilityMode, setEligibilityMode] = useState<"all" | "tags" | "segment">("all");
  const [requiredTag, setRequiredTag] = useState("");
  const [blockedTag, setBlockedTag] = useState("");
  const navigate = useNavigate();
  const [selectedSegmentId, setSelectedSegmentId] = useState("");
  const [codeMode, setCodeMode] = useState<"generate" | "import">("generate");
  const [endsAt, setEndsAt] = useState("");
  const [usageLimitOne, setUsageLimitOne] = useState(true);
  const [oncePerCustomer, setOncePerCustomer] = useState(true);
  const [combinesWithProduct, setCombinesWithProduct] = useState(false);
  const [combinesWithOrder, setCombinesWithOrder] = useState(false);
  const [combinesWithShipping, setCombinesWithShipping] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [codeCount, setCodeCount] = useState("100");
  const [codeLength, setCodeLength] = useState("6");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreview, setCsvPreview] = useState<{ count: number; sample: string } | null>(null);
  const [selectionType, setSelectionType] = useState<"product" | "collection">("product");
  const [selectedItems, setSelectedItems] = useState<SelectedItem[]>([]);

  const isLoading = fetcher.state !== "idle";
  const result = fetcher.data as Record<string, unknown> | undefined;
  const hasError = result && "error" in result;
  const hasSuccess = result && "discountId" in result && !hasError;

  // The banner lives at the bottom of the page next to the Create button, but
  // on a long form / short viewport it can still end up below the fold, and
  // we can't reliably auto-scroll to it (Shopify resizes the embedded iframe
  // to fit its content, so the actual scrolling happens on the outer admin
  // page, which a cross-origin iframe can't scroll programmatically). A toast
  // shows up regardless of scroll position since it's rendered by the admin
  // shell itself, so it carries the key info directly.
  const lastToastedResult = useRef<unknown>(null);
  useEffect(() => {
    if (!result || result === lastToastedResult.current) return;
    lastToastedResult.current = result;
    if (hasSuccess) {
      const valueSummary = result.discountType === "fixedAmount"
        ? `$${result.fixedAmount} off eligible products`
        : `${result.percentage}% off eligible products`;
      shopify.toast.show(
        `${result.codeCount} discount codes created • e.g. ${result.firstCode} • ${valueSummary}`
      );
      // Ask at the end of a successful workflow, per Shopify's guidance, but
      // only from the 2nd creation onward — the native modal still governs
      // its own eligibility/rate limiting on top of this.
      if (shouldRequestReviewAfterCreation()) {
        shopify.reviews.request().catch(() => {});
      }
    } else if (hasError) {
      shopify.toast.show(result.error as string, { isError: true, duration: 8000 });
    }
  }, [result, hasSuccess, hasError, shopify]);

  const handlePickItems = useCallback(async () => {
    const selected = await shopify.resourcePicker({
      type: selectionType,
      multiple: true,
      selectionIds: selectedItems.map((p) => ({ id: p.id })),
    });
    if (selected) {
      setSelectedItems(selected.map((p: { id: string; title: string }) => ({ id: p.id, title: p.title })));
    }
  }, [shopify, selectionType, selectedItems]);

  const handleSelectionTypeChange = useCallback((type: "product" | "collection") => {
    setSelectionType(type);
    setSelectedItems([]);
  }, []);

  const handleFileChange = useCallback(async (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0] ?? null;
    setCsvFile(file);
    if (!file) { setCsvPreview(null); return; }
    const text = await file.text();
    const codes = parseCSVCodes(text);
    setCsvPreview(codes.length > 0 ? { count: codes.length, sample: codes[0]?.code ?? "" } : null);
    if (codes.length === 0) setCsvFile(null);
  }, []);

  const handleSubmit = useCallback(() => {
    const formData = new FormData();
    formData.set("title", title);
    formData.set("discountType", discountType);
    formData.set("percentage", percentage);
    formData.set("fixedAmount", fixedAmount);
    formData.set("oncePerOrder", oncePerOrder ? "1" : "0");
    formData.set("maxDiscountedItems", maxDiscountedItems);
    formData.set("maxDiscountAmount", maxDiscountAmount);
    formData.set("useCompareAtPrice", useCompareAtPrice ? "1" : "0");
    formData.set("allowedCountries", JSON.stringify(allowedCountries));
    formData.set("codeMode", codeMode);
    formData.set("endsAt", endsAt);
    formData.set("usageLimitOne", usageLimitOne ? "1" : "0");
    formData.set("oncePerCustomer", oncePerCustomer ? "1" : "0");
    formData.set("combinesWithProduct", combinesWithProduct ? "1" : "0");
    formData.set("combinesWithOrder", combinesWithOrder ? "1" : "0");
    formData.set("combinesWithShipping", combinesWithShipping ? "1" : "0");
    formData.set("eligibilityMode", eligibilityMode);
    formData.set("requiredTag", requiredTag);
    formData.set("blockedTag", blockedTag);
    formData.set("segmentId", selectedSegmentId);
    if (codeMode === "import" && csvFile) {
      formData.set("csvFile", csvFile);
    } else {
      formData.set("prefix", prefix);
      formData.set("codeCount", codeCount);
      formData.set("codeLength", codeLength);
    }
    if (selectionType === "product") {
      formData.set("productIds", JSON.stringify(selectedItems.map((p) => p.id)));
      formData.set("collectionIds", JSON.stringify([]));
    } else {
      formData.set("collectionIds", JSON.stringify(selectedItems.map((p) => p.id)));
      formData.set("productIds", JSON.stringify([]));
    }
    fetcher.submit(formData, { method: "POST", encType: "multipart/form-data" });
  }, [fetcher, title, discountType, percentage, fixedAmount, oncePerOrder, maxDiscountedItems, maxDiscountAmount, useCompareAtPrice, allowedCountries, endsAt, usageLimitOne, oncePerCustomer, combinesWithProduct, combinesWithOrder, combinesWithShipping, eligibilityMode, requiredTag, blockedTag, selectedSegmentId, codeMode, csvFile, prefix, codeCount, codeLength, selectionType, selectedItems]);

  const handleReset = useCallback(() => {
    setTitle("Bulk Discount");
    setPercentage("20");
    setCodeMode("generate");
    setEndsAt("");
    setUsageLimitOne(true);
    setOncePerCustomer(true);
    setPrefix("");
    setCodeCount("100");
    setCodeLength("6");
    setCsvFile(null);
    setCsvPreview(null);
    setSelectedItems([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
    fetcher.load("/app/discounts/new");
  }, [fetcher]);

  const sanitizedPrefix = prefix.toUpperCase().replace(/[^A-Z0-9\-_]/g, "").replace(/^[\-_]+|[\-_]+$/g, "");
  const previewSuffix = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".slice(0, Number(codeLength) || 6);
  const previewCode = sanitizedPrefix ? `${sanitizedPrefix}-${previewSuffix}` : "";

  const canSubmit =
    (discountType === "percentage" ? !!percentage : !!fixedAmount) &&
    selectedItems.length > 0 &&
    (codeMode === "import" ? !!csvFile && !!csvPreview : !!prefix);

  return (
    <s-page heading="Create Bulk Discount Codes">
      <FormStyles />
      <s-section>
        <CardTitle>Discount set</CardTitle>
        <s-text-field
          label="Title"
          value={title}
          onInput={(e: InputEvent) => setTitle((e.target as HTMLInputElement).value)}
          details="The discount set title will be shown in the Shopify admin, not visible to customers at checkout"
        />

        <div style={{ marginTop: "24px", paddingTop: "24px", borderTop: "1px solid #e1e3e5" }}>
          <div style={{ fontSize: "14px", fontWeight: 600, marginBottom: "12px" }}>Codes</div>
          <s-stack direction="block" gap="base">
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {(["generate", "import"] as const).map((mode) => (
                <s-button
                  key={mode}
                  variant={codeMode === mode ? "primary" : "secondary"}
                  onClick={() => setCodeMode(mode)}
                >
                  {mode === "generate" ? "Generate randomly" : "Import from CSV"}
                </s-button>
              ))}
            </div>

            {codeMode === "generate" && (
              <s-form-layout>
                <s-text-field
                  label="Code prefix"
                  value={prefix}
                  onInput={(e: InputEvent) => setPrefix((e.target as HTMLInputElement).value)}
                  details={previewCode ? `Preview: ${previewCode}` : "Letters and numbers only, e.g. WELCOME — a dash and random characters will be added automatically"}
                />
                <div style={{ marginTop: "16px" }}>
                  <s-number-field
                    label="Number of codes"
                    inputMode="numeric"
                    value={codeCount}
                    min={1}
                    max={5000}
                    onInput={numericInputHandler("integer", setCodeCount)}
                    details="Maximum 5,000 per batch"
                  />
                </div>
                <div style={{ marginTop: "16px" }}>
                  <s-number-field
                    label="Code length"
                    inputMode="numeric"
                    value={codeLength}
                    min={4}
                    max={12}
                    onInput={numericInputHandler("integer", setCodeLength)}
                    details="Number of random characters after the prefix (4–12)"
                  />
                </div>
              </s-form-layout>
            )}

            {codeMode === "import" && (
              <s-stack direction="block" gap="base">
                <s-paragraph>
                  Upload a CSV file with a header row and a column named <strong>Code</strong> — each row becomes
                  one discount code, converted to uppercase automatically. Maximum 5,000 codes per file.
                </s-paragraph>
                <s-paragraph style={{ fontSize: "13px", color: "#6d7175" }}>
                  Optional: add a <strong>Status</strong> column and mark rows "Used" to record them as
                  already-redeemed instead of active codes.
                </s-paragraph>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange as unknown as React.ChangeEventHandler<HTMLInputElement>}
                  style={{ fontSize: "14px" }}
                />
                {csvPreview && (
                  <s-banner tone="success" title={`${csvPreview.count} codes detected`}>
                    <s-paragraph>First code: {csvPreview.sample}. Codes marked "Used" will be uploaded to Shopify and flagged as previously used in the app.</s-paragraph>
                  </s-banner>
                )}
                {csvFile && !csvPreview && (
                  <s-banner tone="critical" title='No "Code" column found'>
                    <s-paragraph>Make sure the CSV has a header row with a column named exactly "Code".</s-paragraph>
                  </s-banner>
                )}
              </s-stack>
            )}
          </s-stack>
        </div>
      </s-section>

      <s-section>
        <CardTitle>Discount value</CardTitle>
        <s-stack direction="block" gap="small">
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {(["percentage", "fixedAmount"] as const).map((type) => (
              <s-button
                key={type}
                variant={discountType === type ? "primary" : "secondary"}
                onClick={() => setDiscountType(type)}
              >
                {type === "percentage" ? "Percentage" : "Fixed amount"}
              </s-button>
            ))}
          </div>
          {discountType === "percentage" ? (
            <>
              <s-number-field
                label="Percentage off"
                inputMode="decimal"
                value={percentage}
                min={1}
                max={100}
                suffix="%"
                onInput={numericInputHandler("decimal", setPercentage)}
              />
              {features.discountCap ? (
                <s-number-field
                  label={`Maximum discount per order${currencyCode ? ` (${currencyCode})` : ""} (optional)`}
                  inputMode="decimal"
                  value={maxDiscountAmount}
                  min={0.01}
                  step={0.01}
                  placeholder="No cap"
                  details="Leave blank for no cap. If the percentage comes to more than this amount on an order, the discount is limited to this amount. Enter it in your store's currency."
                  onInput={numericInputHandler("decimal", setMaxDiscountAmount)}
                />
              ) : (
                <UpgradeNote feature="discountCap" />
              )}
              <s-checkbox
                label="Take the percentage off the compare-at price when there is one"
                checked={useCompareAtPrice}
                onChange={(e: { target: { checked: boolean } }) => setUseCompareAtPrice(e.target.checked)}
                details="For stores whose market catalogs already reduce prices. On an item with a compare-at (original) price, the discount is worked out so the customer pays that percentage less than the original price, not less than the sale price. Items with no compare-at price get the plain percentage. Can't be combined with a maximum discount per order."
              />
            </>
          ) : (
            <s-number-field
              label="Amount off"
              inputMode="decimal"
              value={fixedAmount}
              min={0.01}
              step={0.01}
              prefix="$"
              onInput={numericInputHandler("decimal", setFixedAmount)}
            />
          )}
        </s-stack>

        <div style={{ marginTop: "24px", paddingTop: "24px", borderTop: "1px solid #e1e3e5" }}>
          <s-stack direction="block" gap="base">
            <div style={{ fontSize: "14px", fontWeight: 600 }}>Eligible items</div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {(["product", "collection"] as const).map((type) => (
                <s-button
                  key={type}
                  variant={selectionType === type ? "primary" : "secondary"}
                  onClick={() => handleSelectionTypeChange(type)}
                >
                  {type === "product" ? "Products" : "Collections"}
                </s-button>
              ))}
            </div>
            <s-button onClick={handlePickItems}>
              {selectedItems.length > 0
                ? `${selectedItems.length} ${selectionType}${selectedItems.length > 1 ? "s" : ""} selected — change`
                : `Select ${selectionType}s`}
            </s-button>
            {selectedItems.length > 0 && (
              <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
                <s-stack direction="block" gap="small">
                  {selectedItems.map((p) => (
                    <s-text key={p.id}>{p.title}</s-text>
                  ))}
                </s-stack>
              </s-box>
            )}
          </s-stack>
        </div>

        <div style={{ marginTop: "24px", paddingTop: "24px", borderTop: "1px solid #e1e3e5" }}>
          <s-checkbox
            label="Only apply discount once per order"
            checked={oncePerOrder}
            onChange={(e: { target: { checked: boolean } }) => setOncePerOrder(e.target.checked)}
            details={
              oncePerOrder
                ? "Applies to the highest-priced eligible item in the cart — 1 unit only."
                : maxDiscountedItems.trim()
                  ? `The discount will be taken off up to ${maxDiscountedItems.trim()} eligible items in the cart, highest-priced first.`
                  : "The discount will be taken off every eligible item in the cart."
            }
          />
          {MAX_DISCOUNTED_ITEMS_ENABLED && !oncePerOrder && (
            <div style={{ marginTop: "12px", marginLeft: "22px", paddingLeft: "12px", borderLeft: "2px solid #c9cccf" }}>
              <s-number-field
                label="Max items discounted (optional)"
                inputMode="numeric"
                min={1}
                step={1}
                value={maxDiscountedItems}
                placeholder="All eligible items"
                details="Leave blank to discount every eligible item. Set a number to cap how many items get the discount per order — the highest-priced items are discounted first."
                onInput={numericInputHandler("integer", setMaxDiscountedItems)}
              />
            </div>
          )}
        </div>
      </s-section>

      <s-section>
        <CardTitle>Customer eligibility</CardTitle>
        <div>
          <s-stack direction="block" gap="small">
            <div style={{ fontSize: "14px", fontWeight: 600 }}>Customers</div>
            <s-paragraph>Choose which customers can use these discount codes.</s-paragraph>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {(["all", "tags", "segment"] as const)
              .map((mode) => (
                <s-button
                  key={mode}
                  variant={eligibilityMode === mode ? "primary" : "secondary"}
                  onClick={() => setEligibilityMode(mode)}
                >
                  {mode === "all" ? "All customers" : mode === "tags" ? "Customer tags" : "Existing segment"}
                </s-button>
              ))}
            </div>

            {eligibilityMode === "tags" && (
              <s-form-layout>
                <s-text-field
                  label="Required customer tag"
                  value={requiredTag}
                  placeholder="e.g. VIP"
                  details="Customers must have this tag to use any of these codes"
                  onInput={(e: InputEvent) => setRequiredTag((e.target as HTMLInputElement).value)}
                />
                <s-text-field
                  label="Blocked customer tag (optional)"
                  value={blockedTag}
                  placeholder="e.g. VIP-USED"
                  details="Customers with this tag will be excluded"
                  onInput={(e: InputEvent) => setBlockedTag((e.target as HTMLInputElement).value)}
                />
              </s-form-layout>
            )}

            {eligibilityMode === "segment" && (
              <s-select
                label="Customer segment"
                placeholder="Select a segment…"
                value={selectedSegmentId}
                onChange={(e: InputEvent) => setSelectedSegmentId((e.target as HTMLSelectElement).value)}
              >
                {segments.map((s: { id: string; name: string }) => (
                  <s-option key={s.id} value={s.id}>{s.name}</s-option>
                ))}
              </s-select>
            )}
          </s-stack>

          {countryRestrictionEnabled && (
            <div style={{ marginTop: "24px", paddingTop: "24px", borderTop: "1px solid #e1e3e5" }}>
              <s-stack direction="block" gap="small">
                <div style={{ fontSize: "14px", fontWeight: 600 }}>Countries</div>
                {features.countryRestriction ? (
                  <CountryPicker value={allowedCountries} onChange={setAllowedCountries} />
                ) : (
                  <UpgradeNote feature="countryRestriction" />
                )}
              </s-stack>
            </div>
          )}
        </div>
      </s-section>

      <s-section>
        <CardTitle>Maximum discount uses</CardTitle>
        <s-stack direction="block" gap="small">
          <s-checkbox
            label="Limit number of times each code can be used in total (1)"
            checked={usageLimitOne}
            onChange={(e: { target: { checked: boolean } }) => setUsageLimitOne(e.target.checked)}
          />
          <s-checkbox
            label="Limit to one use per customer"
            checked={oncePerCustomer}
            onChange={(e: { target: { checked: boolean } }) => setOncePerCustomer(e.target.checked)}
          />
        </s-stack>
      </s-section>

      <s-section>
        <CardTitle>Expiration</CardTitle>
        <s-date-field
          label="Expiration date"
          value={endsAt}
          onChange={(e: InputEvent) => setEndsAt((e.target as HTMLInputElement).value)}
          details="Optional — leave blank for no expiration"
        />
      </s-section>

      <s-section>
        <CardTitle>Combinations</CardTitle>
        <s-stack direction="block" gap="small">
          <s-paragraph>Choose whether this discount can be combined with other discount types.</s-paragraph>
          <s-checkbox
            label="Product discounts"
            checked={combinesWithProduct}
            onChange={(e: { target: { checked: boolean } }) => setCombinesWithProduct(e.target.checked)}
          />
          <s-checkbox
            label="Order discounts"
            checked={combinesWithOrder}
            onChange={(e: { target: { checked: boolean } }) => setCombinesWithOrder(e.target.checked)}
          />
          <s-checkbox
            label="Shipping discounts"
            checked={combinesWithShipping}
            onChange={(e: { target: { checked: boolean } }) => setCombinesWithShipping(e.target.checked)}
          />
        </s-stack>
      </s-section>

      <s-stack direction="inline" gap="base">
        <s-button
          variant="primary"
          onClick={handleSubmit}
          {...(isLoading ? { loading: true } : {})}
          disabled={!canSubmit}
        >
          Create discount codes
        </s-button>
        {hasSuccess && <s-button onClick={handleReset}>Create another</s-button>}
      </s-stack>

      {hasError && (
        <div style={{ marginTop: "16px" }}>
          <s-banner title="Something went wrong" tone="critical">
            <s-paragraph>{result.error as string}</s-paragraph>
          </s-banner>
        </div>
      )}

      {hasSuccess && (
        <div style={{ marginTop: "16px" }}>
        <s-banner title={`Discount created: ${result.title}`} tone="success" onDismiss={handleReset}>
          <s-paragraph>
            {result.codeCount} discount codes created • e.g. {result.firstCode as string} •{" "}
            {result.discountType === "fixedAmount"
              ? `$${result.fixedAmount} off eligible products`
              : `${result.percentage}% off eligible products`}
          </s-paragraph>
          {(result.codeCount as number) > 100 && (
            <s-paragraph style={{ fontSize: "13px", color: "#6d7175" }}>
              Large batches are processed in the background — if any codes are missing from the
              Discount sets page, check back in a minute.
            </s-paragraph>
          )}
          {(result.preUsedCount as number) > 0 && (
            <s-paragraph>
              {result.preUsedCount as number} previously used codes recorded for history.
            </s-paragraph>
          )}
          {result.eligibilityWarning ? (
            <s-paragraph>Customer eligibility warning: {result.eligibilityWarning as string}</s-paragraph>
          ) : null}
          {typeof result.discountId === "string" && (
            <s-button
              slot="secondary-actions"
              onClick={() => navigate(`/app/discounts/${(result.discountId as string).split("/").pop()}?from=app`)}
            >
              View
            </s-button>
          )}
        </s-banner>
        </div>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
