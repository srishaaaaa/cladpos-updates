import { jsPDF } from 'jspdf'
import { BRAND_ADDRESS, BRAND_EMAIL, BRAND_EN, BRAND_LOGO, BRAND_PHONE_DISPLAY, BRAND_ACCENT } from './brand'
import { amountInWords } from './invoiceTax'
import { returnExchangeRows, returnTotalRows } from './returnRows'
import { formatCurrency, formatInvoiceNo } from './retail'
import { formatPhone } from './phone'
import { LOGO_BASE64 } from './logoBase64'
import { isExchange, refundMethodText, type OrderReturn } from './returns'

// jsPDF's built-in font has no rupee glyph, so amounts are written as "Rs. 1,234.00" (same as the sales invoice).
const money = (value: number): string => formatCurrency(Number(value || 0)).replace(/\s+/g, ' ').replace(/^[₹₹]\s*/, 'Rs. ')

/** A4 return invoice (credit note), laid out like the sales invoice. */
export function createReturnInvoicePdf(ret: OrderReturn): Blob {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const exchange = isExchange(ret)
  const left = 14
  const right = 196
  const ink = '#18181b'
  const muted = '#71717a'
  const rose = '#be123c'
  const text = (value: string | string[], x: number, y: number, size = 9, color = ink, bold = false, align: 'left' | 'right' | 'center' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal')
    doc.setFontSize(size)
    doc.setTextColor(color)
    doc.text(value, x, y, { align })
  }
  const hr = (y: number, x1 = left, x2 = right, color = '#e4e4e7', width = 0.2) => {
    doc.setDrawColor(color)
    doc.setLineWidth(width)
    doc.line(x1, y, x2, y)
  }
  const wrap = (value: string, width: number) => doc.splitTextToSize(value, width) as string[]
  const plain = (value: string) => value.replace(/₹\s*/g, 'Rs. ').replace(/·/g, '-')

  try {
    doc.addImage(BRAND_LOGO.startsWith('data:') ? BRAND_LOGO : LOGO_BASE64, 'PNG', left, 12, 18, 18)
  } catch { /* an unreadable logo just leaves the space empty */ }
  text(BRAND_EN.toUpperCase(), left, 37, 14, ink, true)
  const address = wrap(BRAND_ADDRESS, 95)
  text(address, left, 42, 8, muted)
  let y = 42 + address.length * 3.6
  for (const info of [`Phone: ${BRAND_PHONE_DISPLAY}`, BRAND_EMAIL ? `Email: ${BRAND_EMAIL}` : '']) {
    if (!info) continue
    text(info, left, y, 8, muted)
    y += 3.8
  }
  text(exchange ? 'EXCHANGE CREDIT NOTE' : 'RETURN INVOICE', right, 16, 11, rose, true, 'right')
  text(`#${ret.return_no}`, right, 22, 9, ink, true, 'right')
  text(new Date(ret.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }), right, 27, 8, muted, false, 'right')
  text(`ORIGINAL BILL: #${formatInvoiceNo(ret.invoice_no)}`, right, 32, 8, muted, false, 'right')

  y += 1
  hr(y)
  y += 6
  text('BILLED TO', left, y, 7, muted, true)
  text('PLACE OF SUPPLY', right, y, 7, muted, true, 'right')
  y += 5
  text(String(ret.customer_name || 'Counter Customer'), left, y, 10, ink, true)
  text('Tamil Nadu (33)', right, y, 9, ink, true, 'right')
  y += 4.5
  text(ret.phone ? formatPhone(ret.phone) : 'Walk-in Counter Sale', left, y, 8, muted)
  y += 5
  hr(y)

  const head = () => {
    y += 6
    text('#', left + 2, y, 7, muted, true)
    text('RETURNED ITEM', left + 12, y, 7, muted, true)
    text('QTY', 128, y, 7, muted, true, 'right')
    text('RATE', 160, y, 7, muted, true, 'right')
    text('TOTAL', right - 2, y, 7, muted, true, 'right')
    y += 3
    hr(y)
    y += 6
  }
  head()
  ret.items.forEach((item, index) => {
    const lines = wrap(item.name || 'Item', 95)
    if (y + lines.length * 4 > 265) { doc.addPage(); y = 14; head() }
    text(String(index + 1), left + 2, y, 8, muted)
    text(lines, left + 12, y, 8.5, ink)
    text(String(item.quantity), 128, y, 8.5, ink, false, 'right')
    text(money(item.unit_price), 160, y, 8.5, muted, false, 'right')
    text(money(item.base_total), right - 2, y, 8.5, ink, true, 'right')
    text(item.is_manual ? 'Manual item' : item.restocked ? 'Added back to stock' : 'Not added to stock', left + 12, y + lines.length * 4, 7, muted)
    y += lines.length * 4 + 5
    hr(y - 1)
    y += 4
  })

  if (y > 200) { doc.addPage(); y = 20 }
  const top = y + 4
  let ry = top
  for (const [label, value] of returnTotalRows(ret)) {
    const color = value.startsWith('-') ? BRAND_ACCENT : ink
    text(label, 120, ry, 8.5, color)
    text(plain(value), right - 2, ry, 8.5, color, false, 'right')
    ry += 5.5
  }
  hr(ry - 2, 120, right, BRAND_ACCENT, 0.7)
  ry += 5
  text(exchange ? 'CREDIT FROM RETURNS' : 'REFUND TOTAL', 120, ry, 10, BRAND_ACCENT, true)
  text(money(ret.refund_total), right - 2, ry, 12, BRAND_ACCENT, true, 'right')
  if (ret.delivery_charge_kept > 0) {
    text(`Delivery charge ${money(ret.delivery_charge_kept)} is not refunded.`, right - 2, ry + 6, 7, '#b45309', false, 'right')
  }

  let ly = top
  text('AMOUNT IN WORDS', left, ly, 7, muted, true)
  ly += 5
  const words = wrap(amountInWords(ret.refund_total), 92)
  text(words, left, ly, 8.5, ink, true)
  ly += words.length * 4 + 3
  const info: Array<[string, string]> = [[exchange ? 'Settled As:' : 'Refunded As:', plain(refundMethodText(ret))]]
  if (ret.reason) info.push(['Reason:', ret.reason])
  if (ret.confirmed_by) info.push(['Approved By:', ret.confirmed_by])
  if (exchange) info.push(...returnExchangeRows(ret).map(([k, v]): [string, string] => [`${k}:`, plain(v)]))
  for (const [k, v] of info) {
    text(k, left, ly, 8, muted)
    const value = wrap(v, 55)
    text(value, left + 92, ly, 8, ink, true, 'right')
    ly += value.length * 4 + 0.5
  }
  ly += 6
  text('Terms & Notes:', left, ly, 8, ink, true)
  text(`- This is a credit note for the original bill #${formatInvoiceNo(ret.invoice_no)}.`, left, ly + 4, 7.5, muted)
  text(`- Thank you for choosing ${BRAND_EN}.`, left, ly + 8, 7.5, muted)

  hr(282)
  text(`(c) ${new Date().getFullYear()} ${BRAND_EN} - Powered by Cenexa Systems`, 105, 287, 7.5, muted, false, 'center')
  return doc.output('blob')
}

export const returnInvoicePdfFile = (ret: OrderReturn): File =>
  new File([createReturnInvoicePdf(ret)], `Return-${ret.return_no}.pdf`, { type: 'application/pdf' })
