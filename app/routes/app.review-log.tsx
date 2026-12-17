import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { normalizeReviewResultCode } from "../review-prompt";

// Records what Shopify's review modal answered (shown, or why not), so we can tell whether merchants
// are actually seeing the ask. Only the shop and an outcome code are stored, and the code is checked
// against the known list, so nothing else can be written through here.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const code = normalizeReviewResultCode(formData.get("code"));
  try {
    await db.reviewPromptLog.create({ data: { shop: session.shop, code } });
  } catch (error) {
    // A logging failure must never surface to the merchant.
    console.error("Failed to record review prompt result", error);
  }
  return null;
};
