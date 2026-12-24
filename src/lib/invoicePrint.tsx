// One description of a bill (InvoiceProps) drives the screen, the thermal slip and the sheet print.
import { Invoice, type InvoiceItem, type InvoiceProps } from '../components/Invoice'
import { loyaltyFromOrderRow, manualWithoutLoyalty } from './loyaltyReceipt'
import { memberFromOrderRow } from './memberReceipt'
import { orderPaymentLabel } from './paymentModes'
import { askPrint } from './printSettings'
import { normalizeStructuredOrderItem } from './retail'
import { printThermalReceipt } from './thermalPrint'

export const thermalFromInvoice = (p: InvoiceProps) => ({
  title: p.title,
  payRows: p.payRows,
  invoiceNo: p.invoiceNo,
  date: p.date,
  customerName: p.customerName,
  phone: p.phone,
  items: p.items.map((item) => {
    const n = normalizeStructuredOrderItem(item as unknown as Record<string, unknown>)
    return { name: n.name, qty: n.quantity, unit: n.unit, price: n.base_price, line_total: n.line_total }
  }),
  subtotal: p.subtotal,
  shipping: p.deliveryCharge || p.shipping || 0,
  couponDiscount: p.discountAmount || 0,
  couponCode: p.couponCode,
  manualDiscount: p.manualDiscountAmount || 0,
  totalGst: p.gstAmount || 0,
  gstInclusiveRate: p.gstInclusiveRate,
  paymentMode: p.paymentMode,
  membershipFee: p.membershipFee,
  loyalty: p.loyalty,
  member: p.member,
  remarks: p.remarks,
  total: p.total,
})

/** Asks "thermal roll or sheet?" and prints the bill. */
export const printInvoice = (props: InvoiceProps) =>
  askPrint({
    thermal: (width) => printThermalReceipt(thermalFromInvoice(props), width),
    sheet: () => <Invoice {...props} />,
  })

/** A saved row of the orders table, as the invoice shows it. */
export const invoicePropsFromRow = (row: Record<string, unknown>): InvoiceProps => {
  const n = (v: unknown) => Number(v ?? 0) || 0
  const items = (Array.isArray(row.items) ? row.items : []) as unknown as InvoiceItem[]
  const subtotal = items.reduce((sum, item) => sum + normalizeStructuredOrderItem(item as unknown as Record<string, unknown>).line_total, 0)
  const gst = n(row.total_gst) || n(row.gst_amount)
  const loyalty = loyaltyFromOrderRow(row)
  const total = n(row.total) > 0
    ? n(row.total)
    : subtotal + n(row.delivery_charge) + gst - n(row.discount_amount) - n(row.manual_discount_amount)
  return {
    invoiceNo: String(row.invoice_no || row.id || ''),
    date: String(row.created_at || new Date().toISOString()),
    customerName: String(row.customer_name || ''),
    phone: String(row.phone || ''),
    address: String(row.address || ''),
    remarks: row.remarks ? String(row.remarks) : undefined,
    items,
    subtotal,
    shipping: n(row.delivery_charge),
    discountAmount: n(row.discount_amount),
    manualDiscountAmount: manualWithoutLoyalty(n(row.manual_discount_amount), loyalty),
    loyalty,
    member: memberFromOrderRow(row),
    gstAmount: gst,
    gstInclusiveRate: n(row.gst_inclusive_rate),
    couponCode: row.coupon_code ? String(row.coupon_code) : undefined,
    total,
    status: row.status ? String(row.status) : 'completed',
    paymentMode: orderPaymentLabel(String(row.payment_mode || row.payment_method || ''), row.split_details as Record<string, unknown> | null) || undefined,
  }
}
