import { BRAND_EN } from './brand'
import { makePayToken, payUrl } from './payLink'
import { toWhatsAppUrl } from './phone'
import type { UpiConfig } from './upiQr'

/** Opens WhatsApp with the payment link for `amount`. Returns false when there isn't enough to send one. */
export function sendUpiPayLink(cfg: UpiConfig | null, amount: number, name: string, phone: string): boolean {
  const to = (phone || '').replace(/\D/g, '').slice(-10)
  if (!cfg || amount <= 0 || to.length !== 10) return false
  const amt = `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`
  const first = (name || 'there').trim().split(' ')[0]
  const text = [
    `Hi ${first}! Your bill at ${BRAND_EN} is ${amt}.`,
    '',
    `Pay by UPI: ${payUrl(makePayToken(amount, name))}`,
    `Pay to: ${cfg.name || BRAND_EN}`,
    `UPI ID: ${cfg.id}`,
    ...(cfg.phone ? [`GPay number: ${cfg.phone.slice(0, 5)} ${cfg.phone.slice(5)}`] : []),
    `Amount: ${amt}`,
    '',
    'After paying, please show the confirmation at the counter.',
  ].join('\n')
  window.open(toWhatsAppUrl(to, text), '_blank', 'noopener,noreferrer')
  return true
}
