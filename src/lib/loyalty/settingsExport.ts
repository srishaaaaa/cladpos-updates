import { MESSAGE_META, type LoyaltyConfig } from "./config";

/* The rows for Loyalty → Settings → Excel: the settings as saved (what billing is actually using), written
   out in words, followed by the history of changes. */

type Product = { id: string; name: string };
type Change = { when: string; who: string; reason: string };
type Row = (string | number)[];

const yes = (v: boolean) => (v ? "Yes" : "No");
const words = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).toLowerCase().replace(/^./, (c) => c.toUpperCase());

export function loyaltySettingsRows(c: LoyaltyConfig, products: Product[], history: Change[]): Row[] {
  const names = (ids: string[]) => ids.map((id) => products.find((p) => p.id === id)?.name ?? id).join(", ") || "None";
  const list = (v: string[]) => v.join(", ") || "None";
  const rows: Row[] = [["Section", "Setting", "Value"]];
  const add = (section: string, setting: string, value: string | number) => rows.push([section, setting, value]);

  add("Programme", "Loyalty programme is on", yes(c.enabled));

  add("Earning points", "Points for every ₹100 spent", c.earn.per100);
  add("Earning points", "Bills smaller than this earn nothing (₹)", c.earn.minBill);
  add("Earning points", "Part points are", c.earn.rounding === "ceil" ? "Rounded up" : c.earn.rounding === "round" ? "Rounded to nearest" : "Rounded down");
  add("Earning points", "Categories that earn no points", list(c.earn.excludedCategories));
  add("Earning points", "Items that earn no points", names(c.earn.excludedProductIds));

  add("Using points", "Customers can use points", yes(c.redeem.enabled));
  add("Using points", "One point is worth (₹)", c.redeem.pointValue);
  add("Using points", "Allowed with a coupon discount", yes(c.redeem.withCoupon));
  add("Using points", "Allowed with a manual discount", yes(c.redeem.withManual));
  add("Using points", "Allowed with a free-gift reward", yes(c.redeem.withReward));
  add("Using points", "Categories points can't pay for", list(c.redeem.excludedCategories));
  add("Using points", "Items points can't pay for", names(c.redeem.excludedProductIds));
  for (const r of c.redeem.ranges) {
    add("Points allowed by bill", r.to === null ? `Bill of ₹${r.from} and above` : `Bill of ₹${r.from} to ₹${r.to}`, `${r.min} to ${r.max} points`);
  }

  add("Free gifts", "Gifts unlocked with points", yes(c.gifts.points));
  add("Free gifts", "Gifts for total spending", yes(c.gifts.milestone));
  add("Free gifts", "Offers on the bill", yes(c.gifts.offers));
  add("Free gifts", "Spending rewards count older bills", yes(c.gifts.countOldBills));
  add("Free gifts", "Restock gifts when a bill is deleted", yes(c.gifts.restockOnVoid));
  add("Free gifts", "Spending reward valid for (days, 0 = always)", c.gifts.validityDays);

  add("Points expiry", "Points expire after (days, 0 = never)", c.expiry.days);
  add("Points expiry", "Warn before expiry (days)", c.expiry.warnDays);

  for (const [k, v] of Object.entries(c.crm)) add("Customer groups", words(k), v as number);

  add("Billing & receipts", "Loyalty box on receipts and invoice", yes(c.display.receiptSummary));
  add("Billing & receipts", "WhatsApp consent ticked by default", yes(c.display.defaultConsent));
  add("Billing & receipts", "Tidy deleted bills automatically", yes(c.display.autoTidy));

  add("WhatsApp messages", "Messages are on", yes(c.messages.enabled));
  for (const m of MESSAGE_META) {
    add("WhatsApp messages", `${m.label}: send`, yes(c.messages.events[m.key]));
    add("WhatsApp messages", `${m.label}: text`, c.messages.templates[m.key]);
  }

  rows.push([], ["Change history", "", ""], ["When", "Changed by", "Reason"]);
  if (history.length) for (const h of history) rows.push([h.when, h.who, h.reason || "—"]);
  else rows.push(["No changes have been saved yet", "", ""]);
  return rows;
}
