import { memberDiscountLabel, memberHeaderLines, type MemberReceipt } from './memberReceipt'
import { amountInWords, gstBreakup, invoiceTerms } from './invoiceTax'
import type { LoyaltyReceipt } from './loyaltyReceipt'
import { jsPDF } from 'jspdf'
import html2canvas from 'html2canvas'
import { BRAND_ADDRESS, BRAND_EMAIL, BRAND_EN, BRAND_GSTIN, BRAND_LOGO, BRAND_PHONE_DISPLAY, BRAND_ACCENT } from './brand'
import { formatCurrency, formatQuantityDisplay, normalizeStructuredOrderItem, formatInvoiceNo } from './retail'
import { formatPhone } from './phone'
import { LOGO_BASE64 } from './logoBase64'

export type InvoicePdfData = {
  invoiceNo: string
  date: string
  customerName: string
  phone: string
  address: string
  items: Array<Record<string, unknown>>
  subtotal: number
  shipping: number
  total: number
  discountAmount?: number
  manualDiscountAmount?: number
  gstAmount?: number
  gstInclusiveRate?: number
  membershipFee?: number
  loyalty?: LoyaltyReceipt | null
  member?: MemberReceipt | null
  couponCode?: string | null
  paymentMode?: string
}

// jsPDF's built-in Helvetica font does not include the ₹ Unicode glyph (U+20B9).
// In ISO-8859-1 (WinAnsiEncoding), \u20B9 maps to character code 185 (0xB9), which renders
// as the superscript 1 (¹) glyph. Replacing with "Rs. " ensures clean and proper PDF formatting.
const money = (value: number): string => {
  const formatted = formatCurrency(Number(value || 0)).replace(/\s+/g, ' ')
  return formatted.replace(/^[₹\u20b9]\s*/, 'Rs. ')
}

/** A4 invoice file in the same layout as the invoice screen (for download and WhatsApp). */
export function createInvoicePdf(data: InvoicePdfData): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const left = 14
  const right = 196
  const ink = '#18181b'
  const muted = '#71717a'
  const rule = '#e4e4e7'
  const text = (value: string | string[], x: number, y: number, size = 9, color = ink, bold = false, align: 'left' | 'right' | 'center' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    doc.setTextColor(color)
    doc.text(value, x, y, { align })
  }
  const hr = (y: number, x1 = left, x2 = right, color = rule, width = 0.2) => {
    doc.setDrawColor(color)
    doc.setLineWidth(width)
    doc.line(x1, y, x2, y)
  }
  const wrap = (value: string, width: number) => doc.splitTextToSize(value, width) as string[]

  const coupon = data.discountAmount || 0
  const manual = data.manualDiscountAmount || 0
  const points = data.loyalty?.discount || 0
  const offer = data.member?.offerAmount ?? 0
  const tax = gstBreakup(data.subtotal - coupon - manual - points, data.gstAmount || 0, data.gstInclusiveRate || 0)

  // Header
  try {
    doc.addImage(BRAND_LOGO.startsWith('data:') ? BRAND_LOGO : LOGO_BASE64, 'PNG', left, 12, 18, 18)
  } catch { /* an unreadable logo just leaves the space empty */ }
  text(BRAND_EN.toUpperCase(), left, 37, 14, ink, true)
  const addressLines = wrap(BRAND_ADDRESS, 95)
  text(addressLines, left, 42, 8, muted)
  let y = 42 + addressLines.length * 3.6
  for (const line of [`Phone: ${BRAND_PHONE_DISPLAY}`, BRAND_EMAIL ? `Email: ${BRAND_EMAIL}` : '', tax && BRAND_GSTIN ? `GSTIN: ${BRAND_GSTIN}` : '']) {
    if (!line) continue
    text(line, left, y, 8, muted)
    y += 3.8
  }
  text(tax ? 'TAX INVOICE' : 'INVOICE', right, 16, 11, BRAND_ACCENT, true, 'right')
  text(`#${formatInvoiceNo(data.invoiceNo)}`, right, 22, 9, ink, true, 'right')
  text(new Date(data.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), right, 27, 8, muted, false, 'right')
  if (data.paymentMode) text(`MODE: ${data.paymentMode.toUpperCase().replace(/·/g, '-')}`, right, 32, 8, muted, false, 'right')

  // Billed to
  y += 1
  hr(y)
  y += 6
  text('BILLED TO', left, y, 7, muted, true)
  text('PLACE OF SUPPLY', right, y, 7, muted, true, 'right')
  y += 5
  const nameLines = wrap(String(data.customerName || 'Counter Customer').trim(), 110)
  text(nameLines, left, y, 10, ink, true)
  text('Tamil Nadu (33)', right, y, 9, ink, true, 'right')
  y += nameLines.length * 4.4
  const details = [data.phone ? formatPhone(data.phone) : 'Walk-in Counter Sale', ...(data.address ? wrap(data.address, 100) : []), ...memberHeaderLines(data.member).map((l) => l.replace(/·/g, '-'))]
  for (const line of details) {
    text(line, left, y, 8, muted)
    y += 4
  }

  // Items
  y += 2
  hr(y)
  const head = () => {
    y += 6
    text('#', left + 2, y, 7, muted, true)
    text('ITEM DESCRIPTION', left + 12, y, 7, muted, true)
    text('QTY', 128, y, 7, muted, true, 'right')
    text('RATE', 160, y, 7, muted, true, 'right')
    text('TOTAL', right - 2, y, 7, muted, true, 'right')
    y += 3
    hr(y)
    y += 6
  }
  head()
  data.items.forEach((raw, index) => {
    const item = normalizeStructuredOrderItem(raw)
    const lines = wrap(item.name || 'Item', 95)
    if (y + lines.length * 4 > 270) { doc.addPage(); y = 14; head() }
    text(String(index + 1), left + 2, y, 8, muted)
    text(lines, left + 12, y, 8.5, ink)
    text(String(formatQuantityDisplay(item.quantity, item.unit, item.unit_type)), 128, y, 8.5, ink, false, 'right')
    text(money(item.base_price), 160, y, 8.5, muted, false, 'right')
    text(money(item.line_total), right - 2, y, 8.5, ink, true, 'right')
    y += lines.length * 4 + 2
    hr(y - 1)
    y += 3
  })

  // Totals (right) with words, payment and terms (left)
  if (y > 200) { doc.addPage(); y = 20 }
  const top = y + 4
  const rows: Array<[string, string, string]> = [['Subtotal', money(data.subtotal), ink]]
  if (manual - offer > 0) rows.push([memberDiscountLabel(data.member, 'Manual Discount').replace(/·/g, '-'), `-${money(manual - offer)}`, BRAND_ACCENT])
  if (offer > 0) rows.push(['Additional member offer', `-${money(offer)}`, BRAND_ACCENT])
  if (coupon > 0) rows.push([`Coupon${data.couponCode ? ` (${data.couponCode})` : ''}`, `-${money(coupon)}`, BRAND_ACCENT])
  if (points > 0) rows.push([`Loyalty points (${data.loyalty?.usedPoints ?? 0} pts)`, `-${money(points)}`, BRAND_ACCENT])
  if (tax) {
    rows.push(['Taxable Amount', money(tax.taxable), muted], [`GST @ ${tax.rate}% (${tax.mode})`, money(tax.gst), muted])
    rows.push([`CGST @ ${tax.rate / 2}%`, money(tax.cgst), muted], [`SGST @ ${tax.rate / 2}%`, money(tax.sgst), muted])
  } else rows.push(['GST', 'Non-GST bill', muted])
  if ((data.membershipFee || 0) > 0) rows.push(['Membership fee', money(data.membershipFee || 0), ink])
  if ((data.shipping || 0) > 0) rows.push(['Delivery', money(data.shipping), ink])
  let ry = top
  for (const [label, value, color] of rows) {
    text(label, 124, ry, 8.5, color)
    text(value, right - 2, ry, 8.5, color, false, 'right')
    ry += 5.5
  }
  hr(ry - 2, 124, right, BRAND_ACCENT, 0.7)
  ry += 5
  text(tax ? tax.totalLabel : 'TOTAL', 124, ry, 10, BRAND_ACCENT, true)
  text(money(data.total), right - 2, ry, 12, BRAND_ACCENT, true, 'right')

  let ly = top
  text('AMOUNT IN WORDS', left, ly, 7, muted, true)
  ly += 5
  const words = wrap(amountInWords(data.total), 92)
  text(words, left, ly, 8.5, ink, true)
  ly += words.length * 4 + 3
  const pay: Array<[string, string]> = [['Amount Paid:', money(data.total)], ['Balance Due:', money(0)]]
  if (data.paymentMode) pay.unshift(['Paid Via:', data.paymentMode.replace(/·/g, '-')])
  for (const [k, v] of pay) {
    text(k, left, ly, 8, muted)
    text(v, left + 92, ly, 8, ink, true, 'right')
    ly += 4.5
  }
  if (data.member?.offer) {
    text(wrap(`Member offer: ${data.member.offer}`, 92), left, ly + 1, 8, ink, true)
    ly += 6
  }
  const summary = data.loyalty?.summary
  if (summary) {
    ly += 2
    text('LOYALTY POINTS', left, ly, 7, BRAND_ACCENT, true)
    for (const [k, v] of [['Previous balance', summary.prev], ['Earned on this bill', summary.earned], ['Used on this bill', summary.used], ['Balance now', summary.balance]] as const) {
      ly += 4.2
      text(k, left, ly, 8, muted)
      text(`${v} pts`, left + 92, ly, 8, ink, false, 'right')
    }
  }
  ly += 7
  text('Terms & Notes:', left, ly, 8, ink, true)
  for (const term of invoiceTerms(BRAND_EN)) {
    ly += 4
    text(`- ${term}`, left, ly, 7.5, muted)
  }

  hr(282)
  text(`(c) ${new Date().getFullYear()} ${BRAND_EN} - Powered by Cenexa Systems`, 105, 287, 7.5, muted, false, 'center')
  return doc.output('blob')
}

export function invoicePdfFile(data: InvoicePdfData): File {
  return new File([createInvoicePdf(data)], `Invoice-${formatInvoiceNo(data.invoiceNo)}.pdf`, { type: 'application/pdf' })
}

/** Captures the rendered invoice so the downloaded PDF matches the visible view and anchors footer to the bottom. */
export async function invoicePdfFileFromElement(
  element: HTMLElement,
  invoiceNo: string,
): Promise<File> {
  const formattedNo = formatInvoiceNo(invoiceNo)
  await document.fonts?.ready

  const invoiceRoot = (element.querySelector('#invoice-print-root') as HTMLElement) || element

  // Capture at real DOM size — do NOT force a minimum height that causes multi-page output
  const prevOverflow = (element as HTMLElement).style.overflow
  element.style.overflow = 'visible'

  try {
    const canvas = await html2canvas(element, {
      backgroundColor: '#ffffff',
      scale: 2,
      useCORS: true,
      logging: false,
      windowWidth: element.scrollWidth,
      windowHeight: element.scrollHeight,
    })

    // Compute real content height in mm at A4 width
    const pageWidthMm = 210
    const imageHeightMm = (canvas.height * pageWidthMm) / canvas.width

    // If the invoice fits within one A4 page (or is close), clamp it to A4
    // Otherwise, create a custom-height single page so it never cuts mid-content
    const pdfHeight = imageHeightMm <= 297 ? 297 : imageHeightMm

    const doc = new jsPDF({ unit: 'mm', format: [pageWidthMm, pdfHeight], orientation: 'portrait' })
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidthMm, imageHeightMm, undefined, 'FAST')

    return new File([doc.output('blob')], `Invoice-${formattedNo}.pdf`, { type: 'application/pdf' })
  } finally {
    element.style.overflow = prevOverflow
  }
}
