// The money lines of a return, shared by the screen, the thermal slip and the PDF.
import { formatCurrency, formatInvoiceNo } from './retail'
import type { OrderReturn } from './returns'

export type ReturnRow = [label: string, value: string]

const minus = (n: number) => `-${formatCurrency(n)}`

export const returnTotalRows = (ret: OrderReturn): ReturnRow[] => {
  const rows: ReturnRow[] = [['Returned items', formatCurrency(ret.items_total)]]
  if (ret.discount_share > 0) rows.push(['Less: bill discount share', minus(ret.discount_share)])
  if (ret.gst_share > 0) rows.push(['Add: GST share', `+${formatCurrency(ret.gst_share)}`])
  if (ret.adj_coupon_discount > 0) rows.push([`Less: coupon${ret.adj_coupon_code ? ` ${ret.adj_coupon_code}` : ''}`, minus(ret.adj_coupon_discount)])
  if (ret.adj_manual_discount > 0) rows.push(['Less: discount', minus(ret.adj_manual_discount)])
  if (ret.adj_gst > 0) rows.push(['Add: GST', `+${formatCurrency(ret.adj_gst)}`])
  if (ret.adj_delivery > 0) rows.push(['Less: delivery', minus(ret.adj_delivery)])
  return rows
}

export const returnExchangeRows = (ret: OrderReturn): ReturnRow[] => {
  const pay = Math.max(0, ret.exchange_total - ret.credit_applied)
  const back = Math.max(0, ret.refund_total - ret.credit_applied)
  const rows: ReturnRow[] = [
    [`New bill ${ret.exchange_invoice_no ? formatInvoiceNo(ret.exchange_invoice_no) : ''}`.trim(), formatCurrency(ret.exchange_total)],
    ['Credit used on new bill', formatCurrency(ret.credit_applied)],
  ]
  if (pay > 0) rows.push(['Customer paid difference', formatCurrency(pay)])
  if (back > 0) rows.push(['Paid back to customer', formatCurrency(back)])
  if (pay <= 0 && back <= 0) rows.push(['Even exchange', formatCurrency(0)])
  return rows
}
