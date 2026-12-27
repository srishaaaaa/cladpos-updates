import { formatInvoiceNo } from './retail'
import { advanceMethodLabel } from './paymentModes'
import { BRAND_EN, BRAND_INSTAGRAM, BRAND_INSTAGRAM_URL, BRAND_PRIMARY_PHONE_DISPLAY, BRAND_PRODUCTION_DOMAIN } from './brand'

export type WhatsAppLineItem = {
  name: string
  qty: number
  unit: string
  unitType: 'unit' | 'weight' | 'volume' | 'bundle'
  rate: number
  lineTotal: number
}

export type BuildWhatsAppMessageInput = {
  customerName?: string
  phone?: string
  invoiceNumber: string
  invoiceDate?: string
  invoiceUrl?: string
  paymentMode?: string
  items?: WhatsAppLineItem[]
  subtotal?: number
  couponDiscount?: number
  manualDiscountAmount?: number
  shipping?: number
  gstAmount?: number
  total?: number
}

export type AdvanceDepositWhatsAppInput = {
  customerName?: string
  depositId: string
  productName: string
  totalAmount: number
  depositAmount: number
  remainingBalance: number
  expectedDeliveryDate: string
  paymentMethod?: string
  receiptUrl?: string
}

export const publicInvoiceUrl = (invoiceNumber: string) => {
  const formatted = formatInvoiceNo(invoiceNumber)
  const envUrl = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, '')
  const origin =
    envUrl ||
    (typeof window !== 'undefined' && window.location?.origin && !window.location.origin.includes('localhost')
      ? window.location.origin
      : BRAND_PRODUCTION_DOMAIN)
  return `${origin}/invoice/${encodeURIComponent(formatted)}`
}

/** Public link of a return / exchange note. */
export const publicReturnUrl = (returnNo: string) =>
  publicInvoiceUrl('INV-2026-00001').replace(/\/invoice\/.*$/, `/return/${encodeURIComponent(String(returnNo || '').trim())}`)

/** WhatsApp message for a return / exchange note, with its link. */
export const buildReturnWhatsAppMessage = (input: { customerName?: string; returnNo: string; invoiceNo: string; refundTotal: number; refundVia: string; exchange: boolean; exchangeInvoiceNo?: string }) => {
  const name = input.customerName?.trim() || 'Valued Customer'
  const amount = `₹${input.refundTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  return [
    `Hello ${name},`,
    '',
    input.exchange
      ? `Your exchange for bill *${input.invoiceNo}* has been recorded${input.exchangeInvoiceNo ? ` (new bill *${input.exchangeInvoiceNo}*)` : ''}.`
      : `Your return for bill *${input.invoiceNo}* has been processed.`,
    '',
    `🧾 ${input.exchange ? 'Exchange' : 'Return'} No: *${input.returnNo}*`,
    input.exchange ? '' : `💰 Refund: *${amount}* (${input.refundVia})`,
    '',
    `📄 View & download: ${publicReturnUrl(input.returnNo)}`,
    '',
    `Thank you for shopping with ${BRAND_EN}.`,
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n')
}

export const buildProfessionalWhatsAppMessage = (input: BuildWhatsAppMessageInput) => {
  const customerName = input.customerName?.trim() || 'Valued Customer'
  const invoiceUrl = input.invoiceUrl || publicInvoiceUrl(input.invoiceNumber)
  const formattedNo = formatInvoiceNo(input.invoiceNumber)
  const itemsText = input.items && input.items.length > 0
    ? input.items.map(item => `• ${item.name} (x${item.qty}) - ₹ ${Number(item.lineTotal || 0).toFixed(2)}`).join('\n')
    : ''

  return `✨ *${BRAND_EN}* ✨
🛍️ *Official Purchase Invoice & Receipt* 🛍️

Dear ${customerName},

Thank you for shopping at ${BRAND_EN}! We truly appreciate your patronage.

🧾 *INVOICE DETAILS*
📌 *Invoice No:* #${formattedNo}
${input.invoiceDate ? `📅 *Date:* ${new Date(input.invoiceDate).toLocaleDateString('en-IN')}\n` : ''}${input.paymentMode ? `💳 *Payment Mode:* ${input.paymentMode}\n` : ''}${input.total !== undefined ? `💰 *Total Amount:* ₹ ${Number(input.total || 0).toFixed(2)}\n` : ''}
${itemsText ? `📦 *ITEMS ORDERED:*\n${itemsText}\n\n` : ''}📄 *View & Download Digital Invoice / PDF:*
👉 ${invoiceUrl}

📞 *Shop Contact:* ${BRAND_PRIMARY_PHONE_DISPLAY}
📷 *Follow us on Instagram:* ${BRAND_INSTAGRAM_URL}

Thank you, and visit us again! ✨`
}

export const buildAdvanceDepositWhatsAppMessage = (input: AdvanceDepositWhatsAppInput) => {
  const customerName = input.customerName?.trim() || 'Valued Customer'
  const deliveryDateFormatted = input.expectedDeliveryDate
    ? (() => {
        try {
          return new Date(`${input.expectedDeliveryDate}T00:00:00`).toLocaleDateString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
          })
        } catch {
          return input.expectedDeliveryDate
        }
      })()
    : '-'

  const receiptUrl = input.receiptUrl || publicInvoiceUrl(input.depositId)

  return `✨ *Thank You for Your Advance Order with ${BRAND_EN}!* ✨

Dear ${customerName},

We have successfully received your initial advance payment!

🧾 *Advance Order Details* 👇
📦 Deposit ID: #${input.depositId}
👔 Product: ${input.productName}
💵 Total Order Amount: ₹${input.totalAmount}
💰 Advance Paid: ₹${input.depositAmount}${input.paymentMethod ? ` (${advanceMethodLabel(input.paymentMethod)})` : ''}
🔴 Balance to Pay on Delivery: ₹${input.remainingBalance}
📅 Due Date: ${deliveryDateFormatted}

🧾 *View & Download Advance Receipt:*
👉 ${receiptUrl}

Your garments are being prepared with utmost care. We will have everything ready on or before ${deliveryDateFormatted}!

📞 *Shop Contact:* ${BRAND_PRIMARY_PHONE_DISPLAY}
📷 *Instagram:* @${BRAND_INSTAGRAM}`
}
