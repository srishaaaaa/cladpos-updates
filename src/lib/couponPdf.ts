import { BRAND_ACCENT, BRAND_ACCENT_DARK, BRAND_ACCENT_LIGHT } from './brand';

/** Premium black-and-gold coupon ticket PDF, shared by the public coupon page. Uses only built-in PDF fonts (no ₹ glyph, so "Rs."). */

export type CouponShop = { name: string; phone: string; address: string; instagram: string };
export type CouponPdfData = { code: string; percentage: number; minOrder: number; expiry: string | null; personal: boolean };

const PAGE = "#050505";
const INK = "#0E0E0E";
const PANEL = "#000000";
const MUTED = "#A1A1AA";

const fmtDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
const inr = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 0 });

/** Draws the coupon as a vector PDF ticket (210 × 105 mm). `logo` is a JPEG/PNG data URL or null. */
export function buildCouponPdf(JsPDF: typeof import("jspdf").jsPDF, shop: CouponShop, c: CouponPdfData, customerName: string, logo: string | null) {
  const doc = new JsPDF({ orientation: "landscape", unit: "mm", format: [210, 105] });
  const GOLD = BRAND_ACCENT;
  const GOLD_DEEP = BRAND_ACCENT_DARK;
  const GOLD_SOFT = BRAND_ACCENT_LIGHT;
  const W = 210;
  const H = 105;

  // Soft transparency for glows and engraving (the PDF "opacity" graphics state).
  const alpha = (o: number) => doc.setGState(new (doc as unknown as { GState: new (p: { opacity: number; "stroke-opacity": number }) => object }).GState({ opacity: o, "stroke-opacity": o }) as never);
  // jsPDF's centring ignores charSpace, so centre spaced text by hand.
  const spaced = (text: string, cx: number, y: number, space: number) => {
    const w = doc.getTextWidth(text) + space * (text.length - 1);
    doc.text(text, cx - w / 2, y, { charSpace: space });
  };
  const diamond = (x: number, y: number, r: number) => {
    doc.setFillColor(GOLD);
    doc.triangle(x - r, y, x, y - r, x + r, y, "F");
    doc.triangle(x - r, y, x, y + r, x + r, y, "F");
  };
  /** hairline with a small diamond in the middle */
  const ornament = (cx: number, y: number, half: number) => {
    doc.setDrawColor(GOLD_DEEP);
    doc.setLineWidth(0.2);
    doc.line(cx - half, y, cx - 2.4, y);
    doc.line(cx + 2.4, y, cx + half, y);
    diamond(cx, y, 0.9);
  };

  // Page, then a faint gold glow behind the ticket
  doc.setFillColor(PAGE);
  doc.rect(0, 0, W, H, "F");
  doc.setFillColor(GOLD);
  for (let r = 70; r >= 20; r -= 10) {
    alpha(0.018);
    doc.ellipse(W / 2, H / 2, r * 1.5, r * 0.8, "F");
  }
  alpha(1);

  // Ticket body with a double gold frame
  doc.setFillColor(INK);
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.8);
  doc.roundedRect(6, 6, W - 12, H - 12, 5, 5, "FD");
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.25);
  doc.roundedRect(8.2, 8.2, W - 16.4, H - 16.4, 3.8, 3.8, "S");

  // Engraved rosette pattern across the face
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.12);
  alpha(0.09);
  for (let x = 84; x <= W - 18; x += 14) {
    for (let y = 22; y <= H - 18; y += 14) {
      for (const r of [2.2, 4.4, 6.6]) doc.circle(x, y, r, "S");
    }
  }
  alpha(1);

  // Left panel
  const panelW = 66;
  doc.setFillColor(PANEL);
  doc.roundedRect(8.2, 8.2, panelW - 2.2, H - 16.4, 3.8, 3.8, "F");
  doc.rect(6 + panelW - 6, 8.2, 6, H - 16.4, "F");
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.3);
  doc.roundedRect(11, 11, panelW - 10, H - 22, 3, 3, "S");

  const cx = 6 + panelW / 2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(5.8);
  doc.setTextColor(GOLD);
  spaced("PRIVILEGE CARD", cx, 19, 1.1);
  ornament(cx, 22, 13);

  const logoY = 41;
  if (logo) {
    doc.setFillColor("#000000");
    doc.circle(cx, logoY, 17.5, "F");
    doc.addImage(logo, "JPEG", cx - 12, logoY - 12, 24, 24);
    doc.setDrawColor(GOLD);
    doc.setLineWidth(0.6);
    doc.circle(cx, logoY, 17.5, "S");
    doc.setLineWidth(0.2);
    doc.circle(cx, logoY, 19.2, "S");
  }
  doc.setTextColor(GOLD_SOFT);
  doc.setFont("times", "bold");
  const nameLines = doc.splitTextToSize(shop.name.toUpperCase(), panelW - 16);
  doc.setFontSize(nameLines.length > 1 ? 10.5 : 12);
  doc.text(nameLines, cx, 68, { align: "center", lineHeightFactor: 1.15 });
  const afterName = 68 + (nameLines.length - 1) * 4.6;
  ornament(cx, afterName + 4.2, 12);
  doc.setFont("times", "italic");
  doc.setFontSize(9.5);
  doc.setTextColor("#E9DDBF");
  if (customerName) {
    doc.text("Reserved for", cx, afterName + 10, { align: "center" });
    doc.setFont("times", "bolditalic");
    doc.setTextColor(GOLD_SOFT);
    doc.text(doc.splitTextToSize(customerName, panelW - 18)[0], cx, afterName + 15, { align: "center" });
  } else {
    doc.text("With our compliments", cx, afterName + 11, { align: "center" });
  }

  // Perforation with notches
  const cutX = 6 + panelW;
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.35);
  doc.setLineDashPattern([1.4, 1.4], 0);
  doc.line(cutX, 13, cutX, H - 13);
  doc.setLineDashPattern([], 0);
  doc.setFillColor(PAGE);
  doc.circle(cutX, 6, 4.2, "F");
  doc.circle(cutX, H - 6, 4.2, "F");
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.7);
  doc.circle(cutX, 6, 4.2, "S");
  doc.circle(cutX, H - 6, 4.2, "S");

  // Corner flourishes on the offer side
  const x0 = cutX + 10;
  const right = W - 15;
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.3);
  const corner = (x: number, y: number, dx: number, dy: number) => {
    doc.line(x, y, x + 4 * dx, y);
    doc.line(x, y, x, y + 4 * dy);
  };
  corner(x0 - 4, 13.5, 1, 1);
  corner(right + 4, 13.5, -1, 1);
  corner(x0 - 4, H - 13.5, 1, -1);
  corner(right + 4, H - 13.5, -1, -1);

  // Offer
  doc.setTextColor(GOLD);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.text(c.personal ? "A PERSONAL PRIVILEGE" : "AN EXCLUSIVE PRIVILEGE", x0, 21, { charSpace: 1.4 });
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.2);
  doc.line(x0, 24, right, 24);
  diamond((x0 + right) / 2, 24, 0.9);

  doc.setFont("times", "bold");
  doc.setFontSize(46);
  doc.setTextColor(GOLD_DEEP); // engraved shadow
  doc.text(`${c.percentage}%`, x0 + 0.3, 42.3);
  doc.setTextColor(GOLD);
  doc.text(`${c.percentage}%`, x0, 42);
  const pctW = doc.getTextWidth(`${c.percentage}%`);
  doc.setFontSize(20);
  doc.setTextColor("#FFFFFF");
  doc.text("OFF", x0 + pctW + 3, 42, { charSpace: 2.4 });

  doc.setFont("times", "italic");
  doc.setTextColor("#CFC6B0");
  doc.setFontSize(10.5);
  doc.text(c.minOrder > 0 ? `on your purchase of Rs. ${inr(c.minOrder)} and above` : "on your next purchase with us", x0, 49.5);

  // Code box
  const boxY = 54;
  doc.setFillColor("#151515");
  doc.setDrawColor(GOLD);
  doc.setLineWidth(0.5);
  doc.setLineDashPattern([1.8, 1.2], 0);
  doc.roundedRect(x0, boxY, right - x0, 14, 2.5, 2.5, "FD");
  doc.setLineDashPattern([], 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6);
  doc.setTextColor(GOLD_DEEP);
  doc.text("PRIVILEGE CODE", x0 + 5, boxY + 4.8, { charSpace: 1 });
  doc.setFont("courier", "bold");
  doc.setFontSize(16);
  doc.setTextColor(GOLD_SOFT);
  doc.text(c.code, x0 + 5, boxY + 11.2, { charSpace: 1.6 });

  // Details row
  const rowY = 72;
  const cells: [string, string][] = [
    ["VALID TILL", c.expiry ? fmtDate(c.expiry) : "No expiry"],
    ["MINIMUM BILL", c.minOrder > 0 ? `Rs. ${inr(c.minOrder)}` : "None"],
    ["REDEEM AT", "Billing counter"],
  ];
  const cellW = (right - x0) / 3;
  doc.setDrawColor(GOLD_DEEP);
  doc.setLineWidth(0.2);
  doc.roundedRect(x0, rowY, right - x0, 10.5, 2, 2, "S");
  cells.forEach(([k, v], n) => {
    const mid = x0 + cellW * n + cellW / 2;
    if (n > 0) doc.line(x0 + cellW * n, rowY + 2, x0 + cellW * n, rowY + 8.5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.6);
    doc.setTextColor(GOLD_DEEP);
    spaced(k, mid, rowY + 4, 0.9);
    doc.setFontSize(8);
    doc.setTextColor("#F3EAD3");
    doc.text(v, mid, rowY + 8.3, { align: "center" });
  });

  // Terms + contact
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.2);
  doc.setTextColor(MUTED);
  const terms = `Present this code at the billing counter to redeem. ${c.personal ? "Valid only for the mobile number it was sent to." : "Cannot be combined with other offers."}`;
  doc.text(doc.splitTextToSize(terms, right - x0)[0], x0, 87);
  doc.setFontSize(6.6);
  doc.setTextColor("#D4D4D8");
  const contact = [shop.address, [shop.phone && `Ph: ${shop.phone}`, shop.instagram && `Instagram: @${shop.instagram}`].filter(Boolean).join("   ·   ")]
    .filter(Boolean)
    .map((l) => doc.splitTextToSize(l as string, right - x0)[0]);
  doc.text(contact, x0, 91.2, { lineHeightFactor: 1.4 });

  return doc;
}

export const couponPdfFileName = (shop: CouponShop, c: CouponPdfData) =>
  `${shop.name.replace(/[^A-Za-z0-9]+/g, "-")}-${c.code}.pdf`;
