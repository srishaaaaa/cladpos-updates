import React, { useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from '../../lib/supabase'
import { BRAND_ADDRESS, BRAND_EMAIL, BRAND_EN, BRAND_INSTAGRAM, BRAND_PRIMARY_PHONE_DISPLAY, BRAND_TAGLINE } from '../../lib/brand'
import { LOGO_MARK_BASE64 } from '../../lib/logoMarkBase64'
import { amountInWords } from '../../lib/invoiceTax'
import { formatCurrency, formatInvoiceNo } from '../../lib/retail'
import { formatPhone } from '../../lib/phone'
import { returnExchangeRows, returnTotalRows } from '../../lib/returnRows'
import { isExchange, refundMethodText, type OrderReturn } from '../../lib/returns'

type BillInfo = { subtotal: number; coupon_code: string | null; discount_amount: number; manual_discount_amount: number; total_gst: number; delivery_charge: number; total: number }
const num = (v: unknown) => Number(v) || 0

const line = (label: string, value: string, tone = 'text-zinc-600') => (
  <div key={label} className={`flex items-center justify-between gap-3 ${tone}`}>
    <span>{label}</span>
    <span className="whitespace-nowrap font-mono font-medium tabular-nums">{value}</span>
  </div>
)
const heading = (text: string) => <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">{text}</div>

/** The return (credit note) or exchange note, laid out like the invoice. */
export const ReturnInvoice: React.FC<{ ret: OrderReturn }> = ({ ret }) => {
  const exchange = isExchange(ret)
  const [bills, setBills] = useState<Record<string, BillInfo>>({})
  // coupon / discount details live on the bills themselves: the original bill and (for exchanges) the new one
  useEffect(() => {
    const ids = [ret.order_id, ret.exchange_order_id].filter(Boolean) as string[]
    if (!isSupabaseConfigured || ids.length === 0) return
    let live = true
    void supabase.from('orders').select('id, subtotal, coupon_code, discount_amount, manual_discount_amount, total_gst, delivery_charge, total').in('id', ids).then(({ data }) => {
      if (!live || !data) return
      const map: Record<string, BillInfo> = {}
      for (const r of data as Record<string, unknown>[]) {
        map[String(r.id)] = {
          subtotal: num(r.subtotal), coupon_code: r.coupon_code ? String(r.coupon_code) : null, discount_amount: num(r.discount_amount),
          manual_discount_amount: num(r.manual_discount_amount), total_gst: num(r.total_gst), delivery_charge: num(r.delivery_charge), total: num(r.total),
        }
      }
      setBills(map)
    })
    return () => { live = false }
  }, [ret.order_id, ret.exchange_order_id])
  const original = bills[ret.order_id]
  const fresh = ret.exchange_order_id ? bills[ret.exchange_order_id] : undefined
  const dateStr = new Date(ret.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
  // invoices show only the gold C, on a transparent background
  const logo = LOGO_MARK_BASE64

  return (
    <div id="invoice-print-root" className="mx-auto box-border w-full max-w-[210mm] rounded-lg border border-zinc-200 bg-white p-3.5 font-sans text-black sm:p-8 print:m-0 print:max-w-full print:border-none print:p-0">
      <div className="invoice-header flex flex-col items-start justify-between gap-4 border-b border-zinc-200 pb-5 sm:flex-row">
        <div>
          <img src={logo} alt={BRAND_EN} className="block h-20 w-auto max-w-[240px] object-contain object-left" />
          <h1 className="mt-1.5 text-xl font-black uppercase tracking-tight text-zinc-900">{BRAND_EN}</h1>
          {BRAND_TAGLINE && <p className="text-xs italic text-zinc-500">{BRAND_TAGLINE}</p>}
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-600">{BRAND_ADDRESS}</p>
          <p className="mt-1 text-xs font-medium text-zinc-600">Phone: {BRAND_PRIMARY_PHONE_DISPLAY}</p>
          {BRAND_EMAIL && <p className="text-xs font-medium text-zinc-600">Email: {BRAND_EMAIL}</p>}
          <p className="text-xs font-medium text-zinc-600">Instagram: @{BRAND_INSTAGRAM}</p>
        </div>
        <div className="shrink-0 sm:text-right">
          <span className="inline-block rounded border border-rose-300 bg-rose-50 px-3 py-1 text-xs font-black uppercase tracking-wider text-rose-700">
            {exchange ? 'EXCHANGE CREDIT NOTE' : 'RETURN INVOICE'}
          </span>
          <p className="mt-2 font-mono text-xs font-bold text-zinc-700">#{ret.return_no}</p>
          <p className="mt-0.5 text-xs text-zinc-500">{dateStr}</p>
          <p className="mt-0.5 text-xs uppercase text-zinc-500">Original bill: #{formatInvoiceNo(ret.invoice_no)}</p>
        </div>
      </div>

      <div className="invoice-meta flex flex-col items-start justify-between gap-4 border-b border-zinc-200 py-4 text-xs sm:flex-row">
        <div className="min-w-0 break-words">
          {heading('Billed To')}
          <div className="text-sm font-semibold text-zinc-900">{ret.customer_name?.trim() || 'Counter Customer'}</div>
          {ret.phone ? <div className="mt-0.5 font-mono text-xs text-zinc-600">{formatPhone(ret.phone)}</div> : <div className="mt-0.5 text-xs italic text-zinc-400">Walk-in Counter Sale</div>}
        </div>
        <div className="text-xs sm:text-right">
          {heading('Place of Supply')}
          <div className="font-semibold text-slate-900">Tamil Nadu (33)</div>
        </div>
      </div>

      <div className="py-4">
        <div className="divide-y divide-zinc-200 border-y border-zinc-200 sm:hidden print:hidden">
          {ret.items.map((item, i) => (
            <div key={i} className="space-y-1.5 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words text-xs font-semibold leading-snug text-zinc-900">{i + 1}. {item.name}</span>
                <span className="whitespace-nowrap font-mono text-xs font-bold tabular-nums text-zinc-900">{formatCurrency(item.base_total)}</span>
              </div>
              <div className="flex items-center justify-between font-mono text-[11px] text-zinc-600">
                <span>Qty: {item.quantity}</span>
                <span className="tabular-nums">Rate: {formatCurrency(item.unit_price)}</span>
              </div>
              <div className={`text-[10px] ${item.restocked ? 'text-emerald-700' : 'text-zinc-500'}`}>{item.is_manual ? 'Manual item' : item.restocked ? 'Added back to stock' : 'Not added to stock'}</div>
            </div>
          ))}
        </div>
        <table className="hidden w-full table-fixed border-collapse text-left text-xs sm:table print:table">
          <thead>
            <tr className="border-b border-zinc-200 bg-gray-50/50 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
              <th className="w-[7%] px-1 py-2.5 text-center sm:px-2">#</th>
              <th className="w-[41%] px-1 py-2.5 text-left sm:px-2">Returned Item</th>
              <th className="w-[12%] px-1 py-2.5 text-center sm:px-2">Qty</th>
              <th className="w-[19%] px-1 py-2.5 text-right sm:px-2">Rate (₹)</th>
              <th className="w-[21%] px-1 py-2.5 text-right sm:px-2">Total (₹)</th>
            </tr>
          </thead>
          <tbody>
            {ret.items.map((item, i) => (
              <tr key={i} className="border-b border-zinc-100 align-top">
                <td className="px-1 py-2.5 text-center font-mono text-zinc-400 sm:px-2">{i + 1}</td>
                <td className="break-words px-1 py-2.5 sm:px-2">
                  <div className="font-medium text-zinc-900">{item.name}</div>
                  <div className={`text-[10px] ${item.restocked ? 'text-emerald-700' : 'text-zinc-500'}`}>{item.is_manual ? 'Manual item' : item.restocked ? 'Added back to stock' : 'Not added to stock'}</div>
                </td>
                <td className="px-1 py-2.5 text-center font-medium text-zinc-800 sm:px-2">{item.quantity}</td>
                <td className="break-words px-1 py-2.5 text-right font-mono tabular-nums text-zinc-600 sm:px-2">{formatCurrency(item.unit_price)}</td>
                <td className="break-words px-1 py-2.5 text-right font-mono font-semibold tabular-nums text-zinc-900 sm:px-2">{formatCurrency(item.base_total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="invoice-totals flex flex-col items-start justify-between gap-6 border-t border-zinc-200 pt-4 text-xs sm:flex-row sm:gap-8 print:flex-row">
        <div className="order-2 w-full min-w-0 max-w-sm flex-1 space-y-3.5 sm:order-1">
          <div>
            {heading('Amount in Words')}
            <div className="break-words text-xs font-semibold italic leading-relaxed text-slate-900">{amountInWords(ret.refund_total)}</div>
          </div>
          <div className="space-y-1.5 border-t border-zinc-100 pt-2">
            <div className="flex justify-between gap-3"><span className="font-medium text-slate-600">{exchange ? 'Settled As:' : 'Refunded As:'}</span><span className="text-right font-mono font-medium">{refundMethodText(ret)}</span></div>
            {ret.reason && <div className="flex justify-between gap-3"><span className="font-medium text-slate-600">Reason:</span><span className="break-words text-right font-medium">{ret.reason}</span></div>}
            {ret.confirmed_by && <div className="flex justify-between gap-3"><span className="font-medium text-slate-600">Approved By:</span><span className="text-right font-medium">{ret.confirmed_by}</span></div>}
          </div>
          {exchange && (
            <div className="space-y-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-2 text-[11px]">
              <div className="mb-1 text-[10px] font-black uppercase tracking-wider">Exchange</div>
              {returnExchangeRows(ret).map(([label, value]) => line(label, value, 'text-zinc-700'))}
              {fresh && (
                <div className="space-y-1 border-t border-dashed border-accent/40 pt-1">
                  {line('New items', formatCurrency(fresh.subtotal))}
                  {fresh.discount_amount > 0 && line(`Coupon${fresh.coupon_code ? ` ${fresh.coupon_code}` : ''}`, `-${formatCurrency(fresh.discount_amount)}`, 'text-accent-dark')}
                  {fresh.manual_discount_amount > 0 && line('Discount', `-${formatCurrency(fresh.manual_discount_amount)}`, 'text-accent-dark')}
                  {fresh.total_gst > 0 && line('GST', `+${formatCurrency(fresh.total_gst)}`)}
                  {fresh.delivery_charge > 0 && line('Delivery', `+${formatCurrency(fresh.delivery_charge)}`)}
                </div>
              )}
            </div>
          )}
          <div className="space-y-0.5 border-t border-zinc-100 pt-2 text-[11px] leading-relaxed text-slate-500">
            <p className="mb-0.5 font-semibold text-slate-700">Terms &amp; Notes:</p>
            <p>• This is a credit note for the original bill #{formatInvoiceNo(ret.invoice_no)}{exchange ? ' and records an exchange' : ''}.</p>
            <p>• Thank you for choosing {BRAND_EN}.</p>
          </div>
        </div>

        <div className="order-1 w-full shrink-0 space-y-2 text-xs sm:order-2 sm:w-72 print:w-64">
          {ret.discount_share > 0 && original && original.discount_amount > 0 && original.coupon_code &&
            line(`Coupon ${original.coupon_code} (on original bill)`, `-${formatCurrency(original.discount_amount)}`, 'text-accent-dark')}
          {returnTotalRows(ret).map(([label, value]) => line(label, value, value.startsWith('-') ? 'text-accent-dark' : 'text-zinc-600'))}
          <div className="mt-2 flex items-baseline justify-between gap-3 border-t-2 border-accent-dark py-2">
            <span className="text-sm font-black uppercase tracking-wider text-accent-dark">{exchange ? 'Credit from returns' : 'Refund Total'}</span>
            <span className="whitespace-nowrap font-mono text-base font-black tabular-nums text-accent-dark">{formatCurrency(ret.refund_total)}</span>
          </div>
          {ret.delivery_charge_kept > 0 && (
            <div className="text-right text-[10px] text-amber-700">Delivery charge {formatCurrency(ret.delivery_charge_kept)} is not refunded.</div>
          )}
        </div>
      </div>

      <div className="invoice-footer mt-8 border-t border-zinc-300 pt-3 text-center text-[10px] text-zinc-500">
        © {new Date().getFullYear()} {BRAND_EN} • Powered by Cenexa Systems
      </div>
    </div>
  )
}
