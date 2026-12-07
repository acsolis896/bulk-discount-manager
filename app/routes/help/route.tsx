import { HelpContent, SUPPORT_EMAIL } from "../../components/HelpContent";
import styles from "./styles.module.css";

export default function Help() {
  return (
    <div className={styles.wrapper}>
      <h1>Airtight Discount Code Rules: Help</h1>
      <p>
        Airtight lets you create reusable and bulk discount codes with rules Shopify&apos;s built-in discounts
        don&apos;t cover: who can use a code, how much it can take off, and which products it never applies to.
      </p>
      <p>
        Need a hand? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Support hours: Mon–Fri 9am–5pm EST,
        Sat–Sun 9am–12pm EST.
      </p>

      <HelpContent />

      <h2>Privacy</h2>
      <p>
        Our <a href="/privacy">privacy policy</a> explains what data the app handles.
      </p>
    </div>
  );
}
