import { memberHeaderLines, type MemberReceipt } from './memberReceipt'
import { gstBreakup } from './invoiceTax'
import type { LoyaltyReceipt } from './loyaltyReceipt'
import { BRAND_ADDRESS, BRAND_EMAIL, BRAND_EN, BRAND_GSTIN, BRAND_INSTAGRAM, BRAND_LOGO, BRAND_PRIMARY_PHONE_DISPLAY } from './brand'
import { LOGO_BASE64 } from './logoBase64'
import { formatCurrency, formatInvoiceNo } from './retail'
import { formatPhone } from './phone'
import { isExchange, refundMethodText, type OrderReturn } from './returns'
import { returnExchangeRows, returnTotalRows } from './returnRows'

export interface ThermalReceiptData {
  /** replaces INVOICE / TAX INVOICE */
  title?: string
  /** replaces the usual payment lines */
  payRows?: Array<{ label: string; value: string; strong?: boolean }>
  invoiceNo: string
  date: string
  customerName?: string
  phone?: string
  items: Array<{
    name: string
    qty: number
    unit?: string
    price: number
    line_total?: number
  }>
  subtotal: number
  shipping: number
  couponDiscount?: number
  manualDiscount?: number
  totalGst?: number
  gstInclusiveRate?: number
  paymentMode?: string
  membershipFee?: number
  loyalty?: LoyaltyReceipt | null
  member?: MemberReceipt | null
  total: number
  storeName?: string
  storePhone?: string
  storeAddress?: string
  storeEmail?: string
}

// names and notes are typed by people: never let them become markup
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
const row = (l: string, v: string, cls = '') => `<div class="row ${cls}"><span>${esc(l)}</span><span class="v">${esc(v)}</span></div>`
const dash = '<div class="dash"></div>'
const dbl = '<div class="dbl"></div>'
const logo = () => (BRAND_LOGO.startsWith('data:') ? BRAND_LOGO : LOGO_BASE64)

const stamp = (value: string) => {
  const d = new Date(value)
  const when = Number.isNaN(d.getTime()) ? new Date() : d
  return {
    date: `${String(when.getDate()).padStart(2, '0')}-${String(when.getMonth() + 1).padStart(2, '0')}-${when.getFullYear()}`,
    time: when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase(),
  }
}

const shopHeader = (data: Partial<ThermalReceiptData>, gstin: boolean) => `
  <div class="center">
    <img src="${logo()}" style="display:block;margin:0 auto 4px;max-height:20mm;max-width:70%;object-fit:contain" alt="" />
    <p class="strong" style="font-size:1.3em;text-transform:uppercase">${esc(data.storeName || BRAND_EN)}</p>
    <p>${esc(data.storeAddress || BRAND_ADDRESS)}</p>
    <p>Ph: ${esc(data.storePhone || BRAND_PRIMARY_PHONE_DISPLAY)}</p>
    <p style="word-break:break-all">${esc(data.storeEmail || BRAND_EMAIL)}</p>
    ${gstin && BRAND_GSTIN ? `<p>GSTIN: ${esc(BRAND_GSTIN)}</p>` : ''}
  </div>`

const footer = () => `${dash}<div class="center"><p class="strong">thank you — come again</p><p>Instagram: @${esc(BRAND_INSTAGRAM)}</p><p>* * *</p></div>`

/** Prints a slip on a 58 mm or 80 mm roll, with the page cut to the length of the slip. */
function printSlip(title: string, body: string, width: 58 | 80) {
  try {
    // Create an isolated print iframe protected from third-party extension observers.
    // iOS Safari refuses to render/print an iframe that has zero width/height or
    // visibility:hidden, so it is pushed off-screen with real dimensions instead.
    const iframe = document.createElement('iframe')
    iframe.style.cssText = `position:fixed;left:-9999px;top:0;width:${width === 58 ? 220 : 302}px;height:600px;border:0;`
    iframe.setAttribute('aria-hidden', 'true')
    iframe.setAttribute('tabindex', '-1')
    iframe.setAttribute('data-gramm', 'false')
    iframe.setAttribute('data-gramm_editor', 'false')
    iframe.setAttribute('data-enable-grammarly', 'false')
    iframe.setAttribute('spellcheck', 'false')
    document.body.appendChild(iframe)

    const doc = iframe.contentWindow?.document
    if (!doc) {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
      return
    }

    const html = `
      <!DOCTYPE html>
      <html lang="en" data-gramm="false" data-gramm_editor="false" data-enable-grammarly="false" spellcheck="false">
        <head>
          <meta charset="UTF-8">
          <meta name="grammarly" content="off">
          <meta name="robots" content="noindex,nofollow">
          <title>${esc(title)}</title>
        <style>
          * { box-sizing: border-box; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          body { margin: 0; width: ${width}mm; padding: 3mm ${width === 58 ? 5 : 4}mm; font-family: 'Courier New', Courier, monospace; font-size: ${width === 58 ? 10 : 11.5}px; font-weight: 700; line-height: 1.35; }
          p { margin: 0; }
          .center { text-align: center; }
          .row { display: flex; justify-content: space-between; gap: 8px; }
          .row > span:first-child { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
          .v { flex-shrink: 0; max-width: 65%; text-align: right; overflow-wrap: anywhere; }
          .dash { border-top: 1px dashed #000; margin: 4px 0; }
          .dbl { border-top: 3px double #000; margin: 4px 0; }
          .big { font-size: 1.35em; font-weight: 900; }
          .strong { font-weight: 900; }
          .title { letter-spacing: 3px; font-size: 1.1em; font-weight: 900; }
          table { width: 100%; border-collapse: collapse; }
          thead th { border-bottom: 1px dashed #000; padding-bottom: 3px; }
          th, td { padding: 1px 0 1px 3px; vertical-align: top; text-align: right; white-space: nowrap; }
          th:first-child, td:first-child { width: 100%; text-align: left; white-space: normal; overflow-wrap: anywhere; padding-left: 0; }
          th:nth-child(2), td:nth-child(2) { text-align: center; }
        </style>
      </head>
      <body>${body}</body>
    </html>
  `

    doc.open()
    doc.write(html)
    doc.close()

    const cleanup = () => {
      try {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe)
        }
      } catch {}
    }

    // Wait for resources to load, then print safely
    setTimeout(() => {
      try {
        if (iframe.contentWindow) {
          const length = Math.ceil((doc.body.scrollHeight * 25.4) / 96) + 8
          const pageStyle = doc.createElement('style')
          pageStyle.textContent = `@page { size: ${width}mm ${length}mm; margin: 0; }`
          doc.head.appendChild(pageStyle)
          iframe.contentWindow.onbeforeunload = null
          iframe.contentWindow.onunload = null
          iframe.contentWindow.onafterprint = cleanup
          iframe.contentWindow.focus()
          iframe.contentWindow.print()
        }
      } catch (printErr) {
        console.warn('[thermalPrint] Print execution error:', printErr)
      } finally {
        setTimeout(cleanup, 2000)
      }
    }, 250)
  } catch (err) {
    console.warn('[thermalPrint] Failed to print receipt:', err)
  }
}

export function printThermalReceipt(data: ThermalReceiptData, width: 58 | 80 = 80) {
  const num = (n: number) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const { date, time } = stamp(data.date)
  const coupon = data.couponDiscount || 0
  const manual = data.manualDiscount || 0
  const points = data.loyalty?.discount || 0
  const tax = gstBreakup(data.subtotal - coupon - manual - points, data.totalGst || 0, data.gstInclusiveRate || 0)
  const qty = data.items.reduce((n, i) => n + Number(i.qty || 0), 0)
  const summary = data.loyalty?.summary
  const payments = data.payRows
    ? data.payRows.map((r) => row(r.label, r.value, r.strong ? 'strong' : '')).join('')
    : `${data.paymentMode ? row('Paid Via:', data.paymentMode) : ''}${row('Amount Paid:', formatCurrency(data.total), 'strong')}${row('Balance Due:', formatCurrency(0), 'strong')}`

  const body = `
    ${shopHeader(data, !!tax)}
    ${dash}<p class="center title">${esc(data.title || (tax ? 'TAX INVOICE' : 'INVOICE'))}</p>${dash}
    <p>Bill No: ${esc(formatInvoiceNo(data.invoiceNo))}</p>
    ${row(`Date: ${date}`, time)}
    <p>Name: ${esc(data.customerName || 'Walk-in')}${data.phone ? ` · ${esc(formatPhone(data.phone))}` : ''}</p>
    ${memberHeaderLines(data.member).map((l) => `<p>${esc(l)}</p>`).join('')}
    ${dash}
    ${width === 58
      // a narrow roll has no room for four columns: name on one line, the figures under it
      ? data.items.map((i) => `<p style="overflow-wrap:anywhere">${esc(i.name)}</p>${row(`  ${i.qty} x ${num(i.price)}`, num(i.line_total ?? i.qty * i.price))}`).join('')
      : `<table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>
      ${data.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.qty)}</td><td>${num(i.price)}</td><td>${num(i.line_total ?? i.qty * i.price)}</td></tr>`).join('')}
    </tbody></table>`}
    ${dash}
    ${row(`Items: ${data.items.length}  Qty: ${Math.round(qty * 1000) / 1000}`, formatCurrency(data.subtotal))}
    ${manual > 0 ? row(data.member?.memberNo ? 'Member Discount' : 'Discount', `-${formatCurrency(manual)}`) : ''}
    ${coupon > 0 ? row('Coupon', `-${formatCurrency(coupon)}`) : ''}
    ${points > 0 ? row(`Loyalty (${data.loyalty?.usedPoints ?? 0} pts)`, `-${formatCurrency(points)}`) : ''}
    ${tax ? row(`CGST @ ${tax.rate / 2}%`, formatCurrency(tax.cgst)) + row(`SGST @ ${tax.rate / 2}%`, formatCurrency(tax.sgst)) : ''}
    ${(data.membershipFee || 0) > 0 ? row('Membership fee', formatCurrency(data.membershipFee || 0)) : ''}
    ${data.shipping > 0 ? row('Delivery', formatCurrency(data.shipping)) : ''}
    ${dbl}${row(tax ? tax.totalLabel : 'TOTAL', formatCurrency(data.total), 'big')}${dbl}
    ${payments}
    ${summary ? `${dash}<p>LOYALTY POINTS</p><p>Previous: ${summary.prev} · Earned: ${summary.earned}</p><p>Used: ${summary.used} · Balance: ${summary.balance}</p>` : ''}
    ${footer()}
  `
  printSlip(`Receipt - ${data.invoiceNo}`, body, width)
}

/** The same slip for a return or exchange credit note. */
export function printReturnReceipt(ret: OrderReturn, width: 58 | 80 = 80) {
  const { date, time } = stamp(ret.created_at)
  const exchange = isExchange(ret)
  const body = `
    ${shopHeader({}, false)}
    ${dash}<p class="center title">${exchange ? 'EXCHANGE NOTE' : 'RETURN INVOICE'}</p>${dash}
    <p>Return No: ${esc(ret.return_no)}</p>
    <p>Bill No: ${esc(formatInvoiceNo(ret.invoice_no))}</p>
    ${row(`Date: ${date}`, time)}
    <p>Name: ${esc(ret.customer_name || 'Walk-in')}${ret.phone ? ` · ${esc(formatPhone(ret.phone))}` : ''}</p>
    ${dash}
    ${ret.items.map((l) => row(`${l.name} x ${l.quantity}`, formatCurrency(l.base_total))).join('')}
    ${dash}
    ${returnTotalRows(ret).map(([l, v]) => row(l, v)).join('')}
    ${dbl}${row(exchange ? 'CREDIT' : 'REFUND TOTAL', formatCurrency(ret.refund_total), 'big')}${dbl}
    ${exchange ? returnExchangeRows(ret).map(([l, v]) => row(l, v)).join('') : ''}
    <p>${exchange ? 'Settled as' : 'Refunded as'}: ${esc(refundMethodText(ret))}</p>
    ${ret.reason ? `<p>Reason: ${esc(ret.reason)}</p>` : ''}
    ${footer()}
  `
  printSlip(`Return - ${ret.return_no}`, body, width)
}
