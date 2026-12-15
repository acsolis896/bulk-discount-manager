import { PLAN_LIMITS } from "../billing";
import styles from "./HelpContent.module.css";

export const SUPPORT_EMAIL = "support@asp-development.com";

const fmt = (n: number | null) => (n === null ? "Unlimited" : n.toLocaleString("en-US"));

/**
 * The help topics, shared by the in-app Help & Contact page and the public /help page.
 * Plain HTML on purpose (no Polaris components) so it renders the same in both places.
 * Plan limits come from PLAN_LIMITS so they can't drift from what the app enforces.
 */
export function HelpContent() {
  const { Free, Starter, Pro } = PLAN_LIMITS;
  return (
    <div className={styles.help}>
      <details open>
        <summary>Getting started</summary>
        <p>The sidebar has these pages:</p>
        <ul>
          <li><strong>Create bulk discounts</strong>: many unique, single-use codes at once.</li>
          <li><strong>Create reusable codes</strong>: one code that many customers can use.</li>
          <li><strong>View discount sets</strong>: all your codes, with usage.</li>
          <li><strong>Blocked products</strong>: product types your codes never discount.</li>
          <li><strong>Plans</strong>: your plan and what it includes.</li>
          <li><strong>Help &amp; Contact</strong>: this page.</li>
        </ul>
        <p>
          Codes you create here also appear in your Shopify admin under Discounts. Customers enter them at checkout
          as usual.
        </p>
      </details>

      <details>
        <summary>Reusable codes</summary>
        <p>Open <strong>Create reusable codes</strong>. The form has these sections:</p>
        <ul>
          <li><strong>Discount code</strong>: the code customers type, such as SPRING20.</li>
          <li>
            <strong>Discount value</strong>: a percentage or a fixed amount. For a percentage you can set a
            <strong> maximum discount per order</strong>, so &quot;20% off&quot; never takes more than, say, $50.
            If your store uses market catalogs with reduced prices, you can instead take the percentage off the
            <strong> compare-at price</strong> (the original price) when an item has one.
          </li>
          <li>
            <strong>Customer eligibility</strong>: require customers to have a certain tag, block customers with a
            certain tag, or limit the code to a customer segment.
          </li>
          <li><strong>Cart requirements</strong>: a maximum number of items in the cart.</li>
          <li>
            <strong>Countries</strong>: limit the code to customers checking out from certain countries. Leave it
            empty to allow every country.
          </li>
          <li><strong>Maximum discount uses</strong>: a total-uses limit and a per-customer limit.</li>
          <li><strong>Expiration</strong></li>
          <li><strong>Combinations</strong>: whether the code can stack with other discounts.</li>
        </ul>
        <p>A code&apos;s page shows how often it has been used, and lets you reset its usage counts.</p>
      </details>

      <details>
        <summary>Bulk codes</summary>
        <p>
          Open <strong>Create bulk discounts</strong>. This makes a set of unique single-use codes, such as one per
          influencer or one per email subscriber.
        </p>
        <ol>
          <li>
            Name the set and choose a <strong>code prefix</strong>, the <strong>number of codes</strong> and the
            <strong> code length</strong>. Or import your own list of codes from a CSV file.
          </li>
          <li>
            Choose the discount value. For a percentage set you can add a <strong>maximum discount per order</strong>,
            or take the percentage off the <strong>compare-at price</strong> when an item has one (not both).
          </li>
          <li>
            Choose the items, customer eligibility, countries, usage limits, expiration and combinations, as with
            reusable codes.
          </li>
          <li>Create the set.</li>
        </ol>
        <p>
          Each code works once. The set&apos;s page shows how many codes have been used. Later, on that page, you can
          change the set&apos;s discount value (the percentage or amount, not the type), its items, expiration and
          combinations, and add more codes. A new value applies to every code in the set, including ones you&apos;ve
          already shared.
        </p>
      </details>

      <details>
        <summary>Share links</summary>
        <p>
          A bulk set&apos;s page has a <strong>Share links</strong> section. A share link applies the code when the
          customer opens it, so they don&apos;t have to type anything.
        </p>
        <ul>
          <li><strong>Landing page (optional)</strong>: where the link sends the customer, such as a collection or a product.</li>
          <li><strong>Copy link</strong> on any code.</li>
          <li>
            <strong>Export all links (CSV)</strong> and <strong>Export unused links only</strong>, for pasting into your
            email tool.
          </li>
        </ul>
      </details>

      <details>
        <summary>Blocked products and free gifts</summary>
        <p>
          <strong>Blocked products</strong> lists product types that codes from this app never discount. The usual use is
          free-gift-with-purchase items, so a code can&apos;t be applied to a gift.
        </p>
        <ul>
          <li>If you haven&apos;t set anything up, the product type <strong>GWP</strong> is blocked by default.</li>
          <li>
            To protect an item, set its product type in Shopify to one on the list. Product types are set on the product
            in your Shopify admin.
          </li>
          <li><strong>Sync customer eligibility</strong> on the same page refreshes the data behind customer rules.</li>
        </ul>
      </details>

      <details>
        <summary>Bringing an existing Shopify code under these rules</summary>
        <p>The app can&apos;t change a code you created in the Shopify admin. To move one over:</p>
        <ol>
          <li>Delete the original code in the Shopify admin.</li>
          <li>Create a reusable code here with the same code name and the rules you want.</li>
        </ol>
        <p>Customers keep entering the same code, and now the new rules apply.</p>
      </details>

      <details>
        <summary>Plans and limits</summary>
        <table className={styles.table}>
          <thead>
            <tr><th></th><th>Free</th><th>Starter</th><th>Pro</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Reusable codes</td>
              <td>{fmt(Free.reusableCodes)}</td>
              <td>{fmt(Starter.reusableCodes)}</td>
              <td>{fmt(Pro.reusableCodes)}</td>
            </tr>
            <tr>
              <td>Unused bulk codes</td>
              <td>{fmt(Free.bulkCodes)}</td>
              <td>{fmt(Starter.bulkCodes)}</td>
              <td>{fmt(Pro.bulkCodes)}</td>
            </tr>
            <tr>
              <td>Blocked product types</td>
              <td>{fmt(Free.blockedProductTypes)}</td>
              <td>{fmt(Starter.blockedProductTypes)}</td>
              <td>{fmt(Pro.blockedProductTypes)}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Bulk codes that have been used don&apos;t count toward the limit. Reusable codes count until you delete them.
          Prices and plan changes are on the <strong>Plans</strong> page, and billing goes through Shopify.
        </p>
      </details>

      <details>
        <summary>A code isn&apos;t applying at checkout</summary>
        <ul>
          <li>Has it expired, or reached its total or per-customer limit?</li>
          <li>
            Does the cart meet the rules, such as the maximum number of items?
          </li>
          <li>Is the product&apos;s type on the Blocked products list?</li>
          <li>
            If the code has a <strong>Countries</strong> list, it only applies when the checkout country is on it. The
            app reads the country from the customer&apos;s checkout, so it follows your Shopify Markets setup. If your
            store sells in a single market, test the restriction with a real checkout before relying on it.
          </li>
          <li>
            Customer tag and segment rules only apply to customers Shopify can identify, so test while signed in to a
            customer account.
          </li>
          <li>Does the code combine with the discount already in the cart? Check its Combinations setting.</li>
        </ul>
        <p>Test with the same kind of cart and customer account that had the problem.</p>
      </details>

      <details>
        <summary>I&apos;m at my plan limit</summary>
        <p>
          Reusable codes you delete no longer count. If the count looks wrong, reload the Plans page, then contact us
          and we&apos;ll check it.
        </p>
      </details>

      <details>
        <summary>A bulk set says &quot;This set has no saved settings&quot;</summary>
        <p>
          The set&apos;s rules weren&apos;t saved with it, so the page can&apos;t show or edit them. The codes themselves
          are unchanged. Contact us and we&apos;ll help.
        </p>
      </details>
    </div>
  );
}
