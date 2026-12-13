import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { FileText, X } from 'lucide-react'
import { formatCurrency, formatInvoiceNo, normalizeOrderMode, normalizeStructuredOrderItem, toNumber } from '../../lib/retail'
import { formatPhone } from '../../lib/phone'
import { gstBreakup } from '../../lib/invoiceTax'
import { orderPaymentLabel } from '../../lib/paymentModes'

export interface OrderDetailsData {
  id: string
  invoice_no: string
  customer_name: string
  phone: string
  address: string
  created_at: string
  total: number
  status: string
  order_mode: string
  order_type: string
  items: unknown
  coupon_code: string
  discount_amount: number
  manual_discount_amount: number
  delivery_charge: number
  total_gst: number
  payment_mode: string
  remarks?: string
  reference_number?: string
  split_details?: Record<string, unknown>
}

const parseItems = (items: unknown): Record<string, unknown>[] => {
  if (Array.isArray(items)) return items.filter((e): e is Record<string, unknown> => typeof e === 'object' && e !== null)
  if (typeof items === 'string') { try { const p = JSON.parse(items); return Array.isArray(p) ? p : [] } catch { return [] } }
  return []
}

const fmtQty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, ''))

/** Full order details in a popup: customer, items and the money breakdown. */
export function OrderDetailsModal({ order, total, inclusiveRate = 0, onClose, onOpenInvoice }: {
  order: OrderDetailsData
  /** grand total as the list shows it */
  total: number
  /** GST rate already inside the price, for inclusive bills */
  inclusiveRate?: number
  onClose: () => void
  onOpenInvoice?: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const items = parseItems(order.items).map(normalizeStructuredOrderItem)
  const subtotal = items.reduce((s, i) => s + i.line_total, 0)
  const coupon = toNumber(order.discount_amount, 0)
  const manual = toNumber(order.manual_discount_amount, 0)
  const delivery = toNumber(order.delivery_charge, 0)
  const tax = gstBreakup(subtotal - coupon - manual, toNumber(order.total_gst, 0), inclusiveRate)
  const source = normalizeOrderMode(order.order_mode) === 'online' ? 'ONLINE' : 'OFFLINE'
  const payment = orderPaymentLabel(order.payment_mode, order.split_details)
  const status = String(order.status || '').trim().toLowerCase()
  const done = status === 'completed' || status === 'paid'

  const field = (label: string, value: React.ReactNode) => (
    <div className="min-w-0">
      <p className="text-[11px] font-black uppercase tracking-wider text-black">{label}</p>
      <div className="mt-1.5 break-words text-[15px] text-black">{value}</div>
    </div>
  )
  const line = (label: string, value: string, cls = '') => (
    <div className={`flex items-baseline justify-between gap-4 ${cls}`}>
      <span>{label}</span>
      <span className="font-bold tabular-nums">{value}</span>
    </div>
  )

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3 backdrop-blur-xs sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="order-details-title"
        className="flex max-h-[92dvh] w-full max-w-[840px] flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-black/10 px-6 py-5 sm:px-8 sm:py-6">
          <div className="min-w-0">
            <h3 id="order-details-title" className="text-2xl font-black text-black">Order Details</h3>
            <p className="mt-1 font-mono text-sm font-bold tracking-wider text-accent-dark">{formatInvoiceNo(order.invoice_no) || order.id}</p>
          </div>
          <button type="button" onClick={onClose} title="Close (Esc)"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-black/10 text-black transition-colors hover:bg-black/5">
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-8">
          <div className="grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2">
            {field('Customer Name', order.customer_name || 'Guest')}
            {field('Contact Number', formatPhone(order.phone) || '—')}
            {field('Order Source', source)}
            {field('Bill Type', <span className="inline-block rounded-md bg-accent/10 px-2.5 py-1 text-xs font-black uppercase text-black">{tax ? 'GST Invoice' : 'Non-GST'}</span>)}
            {field('Date & Time', new Date(order.created_at).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }))}
            {payment && field('Payment', payment)}
            {field('Status', <span className={`inline-block rounded-md px-2.5 py-1 text-xs font-black uppercase ${done ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{done ? 'Completed' : 'Pending'}</span>)}
            {order.reference_number && field('Reference No', order.reference_number)}
            {order.remarks && field('Remarks', order.remarks)}
          </div>

          <p className="mt-8 border-b border-black/10 pb-3 text-[12px] font-black uppercase tracking-[0.15em] text-black">Order Items</p>
          <div className="divide-y divide-black/5">
            {items.length === 0 && <p className="py-4 text-sm text-gray-500">No items recorded.</p>}
            {items.map((it, idx) => (
              <div key={idx} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-black">{it.name}</p>
                  {it.variant_name && <p className="text-xs text-gray-500">{it.variant_name}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-base font-bold tabular-nums text-black">{formatCurrency(it.line_total)}</p>
                  <p className="text-[11px] tabular-nums text-black">{fmtQty(it.quantity)} x {formatCurrency(it.base_price)}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-2 space-y-3 border-t border-black/10 pt-5 text-[15px] text-black">
            {line('Subtotal', formatCurrency(subtotal))}
            {coupon > 0 && line(`Coupon Discount${order.coupon_code ? ` (${order.coupon_code})` : ''}`, `-${formatCurrency(coupon)}`)}
            {manual > 0 && line('Manual Discount', `-${formatCurrency(manual)}`)}
            {tax && line(`Taxable Amount (${tax.mode === 'added' ? 'before GST' : 'excl. GST'})`, formatCurrency(tax.taxable))}
            {tax && line(`GST @ ${tax.rate}% (${tax.mode})`, `${tax.mode === 'added' ? '+' : ''}${formatCurrency(tax.gst)}`)}
            {delivery > 0 && line('Delivery', `+${formatCurrency(delivery)}`)}
            <div className="flex items-baseline justify-between gap-4 border-t-2 border-black pt-3 text-lg font-black">
              <span>{tax ? tax.totalLabel : 'TOTAL'}</span>
              <span className="tabular-nums text-accent-dark">{formatCurrency(total)}</span>
            </div>
          </div>
        </div>

        {onOpenInvoice && (
          <div className="shrink-0 border-t border-black/10 px-6 py-4 sm:px-8">
            <button type="button" onClick={onOpenInvoice}
              className="ml-auto flex cursor-pointer items-center gap-2 rounded-xl bg-accent-dark px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:brightness-110">
              <FileText size={14} /> View invoice
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
