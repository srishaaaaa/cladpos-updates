import { memberDiscountLabel, memberHeaderLines, type MemberReceipt } from '../lib/memberReceipt'
import { amountInWords, gstBreakup, invoiceTerms } from '../lib/invoiceTax'
import type { LoyaltyReceipt } from '../lib/loyaltyReceipt'
import React from 'react'
import { BRAND_ADDRESS, BRAND_EMAIL, BRAND_EN, BRAND_GSTIN, BRAND_INSTAGRAM, BRAND_PRIMARY_PHONE_DISPLAY, BRAND_TAGLINE } from '../lib/brand'
import { LOGO_MARK_BASE64 } from '../lib/logoMarkBase64'
import { formatCurrency, formatQuantityDisplay, normalizeStructuredOrderItem, formatInvoiceNo } from '../lib/retail'
import { formatPhone } from '../lib/phone'

export interface InvoiceItem {
  id: string | number
  name: string
  nameTa?: string
  qty: number
  quantity?: number
  unit?: string
  unit_type?: 'unit' | 'piece' | 'weight' | 'volume' | 'bundle'
  base_quantity?: number
  base_price?: number
  price: number
  offerPrice?: number | null
  line_total?: number
  lineTotal?: number
}

/** A payment line under the amount in words (advance receipts show deposit and balance). */
export type PayRow = { label: string; value: string; strong?: boolean; tone?: 'good' | 'bad' }

export interface InvoiceProps {
  /** replaces the INVOICE / TAX INVOICE badge */
  title?: string
  /** replaces the usual Paid Via / Amount Paid / Balance Due lines */
  payRows?: PayRow[]
  invoiceNo: string
  date: string
  customerName?: string
  phone?: string
  address?: string
  items: InvoiceItem[]
  subtotal: number
  shipping?: number
  deliveryCharge?: number
  discountAmount?: number
  manualDiscountAmount?: number
  gstAmount?: number
  /** GST already inside the prices (inclusive bills): shown for information only. */
  gstInclusiveRate?: number
  /** membership fee charged on this bill (never discounted or taxed) */
  membershipFee?: number
  /** loyalty points used on this bill, and the points summary box */
  loyalty?: LoyaltyReceipt | null
  /** membership on this bill: member id and plan, member discount, offer */
  member?: MemberReceipt | null
  couponCode?: string
  /** remarks typed on the bill */
  remarks?: string
  total: number
  status?: string
  userId?: string
  paymentMode?: string
  onPrintReceipt?: () => void
}

export const Invoice: React.FC<InvoiceProps> = ({
  remarks,
  title,
  payRows,
  invoiceNo,
  date,
  customerName,
  phone,
  address,
  items,
  subtotal,
  shipping = 0,
  deliveryCharge = 0,
  discountAmount = 0,
  manualDiscountAmount = 0,
  gstAmount = 0,
  gstInclusiveRate = 0,
  membershipFee = 0,
  loyalty = null,
  member = null,
  couponCode,
  total,
  status = 'completed',
  userId,
  paymentMode,
}) => {
  const formattedInvoiceNo = formatInvoiceNo(invoiceNo)
  const when = new Date(date)
  const dateStr = (Number.isNaN(when.getTime()) ? new Date() : when).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  const delivery = deliveryCharge || shipping
  const offerAmount = member?.offerAmount ?? 0
  const goods = subtotal - discountAmount - manualDiscountAmount - (loyalty?.discount || 0)
  const tax = gstBreakup(goods, gstAmount, gstInclusiveRate)
  const done = status === 'completed'
  // invoices show only the gold C, on a transparent background
  const logo = LOGO_MARK_BASE64

  const line = (text: string, value: string, tone = 'text-zinc-600', key?: string) => (
    <div key={key || text} className={`flex justify-between items-center gap-3 ${tone}`}>
      <span>{text}</span>
      <span className="font-mono font-medium tabular-nums whitespace-nowrap">{value}</span>
    </div>
  )

  return (
    <div id="invoice-print-root" className="w-full max-w-[210mm] mx-auto bg-white p-3.5 sm:p-8 font-sans text-black box-border border border-zinc-200 rounded-lg print:border-none print:p-0 print:m-0 print:max-w-full">
      {/* Header */}
      <div className="invoice-header flex flex-col sm:flex-row justify-between items-start gap-4 border-b border-zinc-200 pb-5">
        <div>
          <img src={logo} alt={BRAND_EN} className="block h-20 w-auto max-w-[240px] object-contain object-left" />
          <h1 className="mt-1.5 text-xl font-black tracking-tight text-zinc-900 uppercase">{BRAND_EN}</h1>
          {BRAND_TAGLINE && <p className="text-xs text-zinc-500 italic">{BRAND_TAGLINE}</p>}
          <p className="text-xs text-zinc-600 max-w-sm mt-1 leading-relaxed">{BRAND_ADDRESS}</p>
          <p className="text-xs text-zinc-600 mt-1 font-medium">Phone: {BRAND_PRIMARY_PHONE_DISPLAY}</p>
          {BRAND_EMAIL && <p className="text-xs text-zinc-600 font-medium">Email: {BRAND_EMAIL}</p>}
          <p className="text-xs text-zinc-600 font-medium">Instagram: @{BRAND_INSTAGRAM}</p>
          {tax && BRAND_GSTIN && <p className="text-xs text-zinc-800 font-semibold mt-1">GSTIN: {BRAND_GSTIN}</p>}
        </div>
        <div className="sm:text-right shrink-0">
          <span className="inline-block px-3 py-1 text-xs font-black rounded uppercase tracking-wider bg-accent/10 border border-accent/40 text-accent-dark">
            {title || (tax ? 'TAX INVOICE' : 'INVOICE')}
          </span>
          <p className="text-xs font-mono font-bold text-zinc-700 mt-2">#{formattedInvoiceNo}</p>
          <p className="text-xs text-zinc-500 mt-0.5">{dateStr}</p>
          {paymentMode && <p className="text-xs text-zinc-500 mt-0.5 uppercase">Mode: {paymentMode}</p>}
          {!done && !payRows && <p className={`text-xs font-black mt-0.5 uppercase ${status === 'cancelled' ? 'text-rose-600' : 'text-amber-600'}`}>{status}</p>}
          {userId && <p className="text-[10px] text-zinc-400 mt-0.5">User ID: {userId}</p>}
        </div>
      </div>

      {/* Billed to */}
      <div className="invoice-meta py-4 border-b border-zinc-200 flex flex-col sm:flex-row justify-between items-start gap-4 text-xs">
        <div className="min-w-0 break-words">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Billed To</div>
          <div className="text-sm font-semibold text-zinc-900">{customerName?.trim() || 'Counter Customer'}</div>
          {phone ? <div className="text-xs text-zinc-600 font-mono mt-0.5">{formatPhone(phone)}</div> : <div className="text-xs text-zinc-400 italic mt-0.5">Walk-in Counter Sale</div>}
          {address && <div className="text-xs text-zinc-600 mt-0.5 max-w-[240px]">{address}</div>}
          {memberHeaderLines(member).map((text) => <div key={text} className="text-xs font-bold text-accent-dark mt-0.5">{text}</div>)}
        </div>
        <div className="sm:text-right text-xs">
          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Place of Supply</div>
          <div className="font-semibold text-slate-900">Tamil Nadu (33)</div>
        </div>
      </div>

      {/* Items */}
      <div className="py-4">
        {/* On a phone the items are stacked so amounts never break */}
        <div className="sm:hidden print:hidden divide-y divide-zinc-200 border-t border-b border-zinc-200">
          {items.map((item, idx) => {
            const n = normalizeStructuredOrderItem(item as unknown as Record<string, unknown>)
            return (
              <div key={idx} className="py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-xs text-zinc-900 leading-snug break-words min-w-0">{idx + 1}. {n.name}</span>
                  <span className="font-mono font-bold text-xs text-zinc-900 tabular-nums whitespace-nowrap">{formatCurrency(n.line_total)}</span>
                </div>
                <div className="flex justify-between items-center text-[11px] text-zinc-600 font-mono">
                  <span>Qty: <strong className="text-zinc-800 font-medium">{formatQuantityDisplay(n.quantity, n.unit, n.unit_type)}</strong></span>
                  <span className="tabular-nums">Rate: {formatCurrency(n.base_price)}</span>
                </div>
              </div>
            )
          })}
        </div>
        <table className="hidden sm:table print:table w-full text-left text-xs border-collapse table-fixed">
          <thead>
            <tr className="border-b border-zinc-200 text-[10px] font-bold text-zinc-500 uppercase tracking-wider bg-gray-50/50">
              <th className="py-2.5 px-1 sm:px-2 text-center w-[7%]">#</th>
              <th className="py-2.5 px-1 sm:px-2 text-left w-[41%]">Item Description</th>
              <th className="py-2.5 px-1 sm:px-2 text-center w-[12%]">Qty</th>
              <th className="py-2.5 px-1 sm:px-2 text-right w-[19%]">Rate (₹)</th>
              <th className="py-2.5 px-1 sm:px-2 text-right w-[21%]">Total (₹)</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, idx) => {
              const n = normalizeStructuredOrderItem(item as unknown as Record<string, unknown>)
              const second = n.tamil_name || item.nameTa
              return (
                <tr key={idx} className="border-b border-zinc-100 align-top">
                  <td className="py-2.5 px-1 sm:px-2 text-center text-zinc-400 font-mono">{idx + 1}</td>
                  <td className="py-2.5 px-1 sm:px-2 break-words">
                    <div className="font-medium text-zinc-900">{n.name}</div>
                    {second && second !== n.name && <div className="text-[10px] text-zinc-500">{second}</div>}
                    {item.offerPrice && item.price !== item.offerPrice ? <div className="text-[10px] text-zinc-400 line-through">MRP ₹{item.price}</div> : null}
                  </td>
                  <td className="py-2.5 px-1 sm:px-2 text-center text-zinc-800 font-medium">{formatQuantityDisplay(n.quantity, n.unit, n.unit_type)}</td>
                  <td className="py-2.5 px-1 sm:px-2 text-right font-mono tabular-nums text-zinc-600 break-words">{formatCurrency(n.base_price)}</td>
                  <td className="py-2.5 px-1 sm:px-2 text-right font-mono font-semibold tabular-nums text-zinc-900 break-words">{formatCurrency(n.line_total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Words, payment and terms on the left; money on the right */}
      <div className="invoice-totals border-t border-zinc-200 pt-4 flex flex-col sm:flex-row print:flex-row justify-between items-start gap-6 sm:gap-8 text-xs">
        <div className="space-y-3.5 max-w-sm flex-1 w-full min-w-0 order-2 sm:order-1">
          <div>
            <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">Amount in Words</div>
            <div className="text-xs font-semibold italic text-slate-900 leading-relaxed break-words">{amountInWords(total)}</div>
          </div>
          {payRows && (
            <div className="space-y-1.5 pt-2 border-t border-zinc-100">
              {payRows.map((row) => (
                <div key={row.label} className="flex justify-between gap-3">
                  <span className="text-slate-600 font-medium">{row.label}</span>
                  <span className={`font-mono text-right ${row.strong ? 'font-bold' : 'font-medium'} ${row.tone === 'good' ? 'text-emerald-600' : row.tone === 'bad' ? 'text-rose-600' : 'text-slate-900'}`}>{row.value}</span>
                </div>
              ))}
            </div>
          )}
          {done && !payRows && (
            <div className="space-y-1.5 pt-2 border-t border-zinc-100">
              {paymentMode && <div className="flex justify-between gap-3"><span className="text-slate-600 font-medium">Paid Via:</span><span className="font-mono font-medium text-right">{paymentMode}</span></div>}
              <div className="flex justify-between gap-3"><span className="text-slate-600 font-medium">Amount Paid:</span><span className="font-mono font-bold">{formatCurrency(total)}</span></div>
              <div className="flex justify-between gap-3"><span className="text-slate-600 font-medium">Balance Due:</span><span className="font-mono font-bold text-emerald-600">{formatCurrency(0)}</span></div>
            </div>
          )}
          {loyalty?.summary && (
            <div className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-2">
              <div className="text-[10px] font-black uppercase tracking-wider mb-1">Loyalty points</div>
              {([['Previous balance', loyalty.summary.prev], ['Earned on this bill', loyalty.summary.earned], ['Used on this bill', loyalty.summary.used], ['Balance now', loyalty.summary.balance]] as const).map(([k, v]) => (
                <div key={k} className="flex justify-between text-[11px]"><span className="text-zinc-600">{k}</span><span className="font-bold">{v} pts</span></div>
              ))}
            </div>
          )}
          {remarks?.trim() && (
            <div className="rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-2">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-600 mb-0.5">Remarks</div>
              <p className="whitespace-pre-wrap break-words text-[12px] text-slate-800">{remarks.trim()}</p>
            </div>
          )}
          <div className="text-[11px] text-slate-500 leading-relaxed pt-2 space-y-0.5 border-t border-zinc-100">
            <p className="font-semibold text-slate-700 mb-0.5">Terms &amp; Notes:</p>
            {invoiceTerms(BRAND_EN).map((term) => <p key={term}>• {term}</p>)}
          </div>
        </div>

        <div className="w-full sm:w-72 print:w-64 shrink-0 space-y-2 text-xs order-1 sm:order-2">
          {line('Subtotal', formatCurrency(subtotal))}
          {manualDiscountAmount - offerAmount > 0 && line(memberDiscountLabel(member, 'Manual Discount'), `-${formatCurrency(manualDiscountAmount - offerAmount)}`, 'text-accent-dark')}
          {offerAmount > 0 && line('Additional member offer', `-${formatCurrency(offerAmount)}`, 'text-accent-dark')}
          {discountAmount > 0 && line(`Coupon Discount${couponCode ? ` (${couponCode})` : ''}`, `-${formatCurrency(discountAmount)}`, 'text-accent-dark')}
          {loyalty && loyalty.discount > 0 && line(`Loyalty points (${loyalty.usedPoints} pts)`, `-${formatCurrency(loyalty.discount)}`, 'text-accent-dark')}
          {tax ? (
            <div className="space-y-2 text-[11px]">
              {line('Taxable Amount', formatCurrency(tax.taxable), 'text-zinc-500')}
              {line(`GST @ ${tax.rate}% (${tax.mode})`, formatCurrency(tax.gst), 'text-zinc-500')}
              {line(`CGST @ ${tax.rate / 2}%`, formatCurrency(tax.cgst), 'text-zinc-500')}
              {line(`SGST @ ${tax.rate / 2}%`, formatCurrency(tax.sgst), 'text-zinc-500')}
            </div>
          ) : line('GST', 'Non-GST bill', 'text-zinc-500 text-[11px]')}
          {membershipFee > 0 && line('Membership fee', formatCurrency(membershipFee))}
          {member?.offer && line('Member offer', member.offer, 'text-emerald-700')}
          {delivery > 0 && line('Delivery', formatCurrency(delivery))}
          <div className="border-t-2 border-accent-dark py-2 mt-2 flex justify-between items-baseline gap-3">
            <span className="text-sm font-black uppercase tracking-wider text-accent-dark">{tax ? tax.totalLabel : 'TOTAL'}</span>
            <span className="font-mono font-black text-base text-accent-dark tabular-nums whitespace-nowrap">{formatCurrency(total)}</span>
          </div>
        </div>
      </div>

      <div className="invoice-footer mt-8 pt-3 border-t border-zinc-300 text-center text-[10px] text-zinc-500">
        © {new Date().getFullYear()} {BRAND_EN} • Powered by Cenexa Systems
      </div>
    </div>
  )
}
