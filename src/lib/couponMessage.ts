import { BRAND_ADDRESS, BRAND_EN, BRAND_PRIMARY_PHONE_DISPLAY, BRAND_PRODUCTION_DOMAIN, BRAND_TAGLINE } from './brand'

export interface CouponForMessage {
  code: string
  percentage: number
  min_order_value?: number | null
  expiry_date?: string | null
  image_url?: string | null
  sent_only?: boolean | null
}

const formatExpiry = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Public coupon page (the live site, never localhost); the customer can save it as a PDF there. */
export const couponUrl = (code: string, customerName?: string): string => {
  const envUrl = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, '')
  const origin = envUrl || (typeof window !== 'undefined' && window.location?.origin && !window.location.origin.includes('localhost') ? window.location.origin : BRAND_PRODUCTION_DOMAIN)
  const name = (customerName || '').trim().slice(0, 40)
  return `${origin}/coupon/${encodeURIComponent(code)}${name ? `?n=${encodeURIComponent(name)}` : ''}`
}

/**
 * The WhatsApp text for a coupon. WhatsApp links can only carry text, so the coupon picture goes
 * as a link on its own line: WhatsApp shows it as an image preview in the chat.
 */
export const buildCouponMessage = (coupon: CouponForMessage, customerName?: string): string => {
  const who = (customerName || '').trim()
  const minOrder = Number(coupon.min_order_value || 0)
  const expiry = coupon.expiry_date ? formatExpiry(coupon.expiry_date) : ''

  const lines = [`👑 *${BRAND_EN.toUpperCase()}* 👑`]
  if (BRAND_TAGLINE) lines.push(`_${BRAND_TAGLINE}_`)
  lines.push(
    '━━━━━━━━━━━━━━━',
    '',
    who ? `Dear *${who}*,` : 'Dear Valued Customer,',
    coupon.sent_only ? 'An exclusive privilege, reserved only for you.' : 'An exclusive privilege, curated for you.',
    '',
    `🎩 *${coupon.percentage}% OFF*${minOrder > 0 ? ` on purchases above ₹${minOrder.toLocaleString('en-IN')}` : ' on your next purchase'}`,
    `🔑 Privilege Code: *${coupon.code}*`,
  )
  if (expiry) lines.push(`⏳ Valid till *${expiry}*`)
  if (coupon.sent_only) lines.push('🔒 Valid only for this mobile number')
  lines.push('', '✨ *View & download your coupon:*', couponUrl(coupon.code, who))
  if (coupon.image_url) lines.push('', coupon.image_url)
  lines.push('', '━━━━━━━━━━━━━━━', 'Present this code at our billing counter to redeem.')
  if (BRAND_ADDRESS) lines.push('', `📍 ${BRAND_ADDRESS}`)
  if (BRAND_PRIMARY_PHONE_DISPLAY) lines.push(`📞 ${BRAND_PRIMARY_PHONE_DISPLAY}`)
  return lines.join('\n')
}

/** Only some browsers can share image files through the share sheet. */
export const canShareCouponImage = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
