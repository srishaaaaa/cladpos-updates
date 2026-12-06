import { BRAND_PRODUCTION_DOMAIN } from './brand'

/* The link staff send a customer on WhatsApp to pay a bill by UPI: /pay/<token>. The token carries the amount and
   who it is for, and stops working after a while. Nothing is stored: the page rebuilds everything from the token.
   Nothing on the page confirms a payment; the counter checks the shop's UPI app. */

export type PayLink = { a: number; n: string; exp: number }
export const PAY_LINK_HOURS = 6

const toB64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64 = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))

export function makePayToken(amount: number, name: string, now = Date.now()): string {
  const p: PayLink = { a: Math.round(amount * 100) / 100, n: name.trim().slice(0, 40), exp: now + PAY_LINK_HOURS * 3_600_000 }
  return toB64(JSON.stringify(p))
}

export function readPayToken(token: string, now = Date.now()): { ok: true; link: PayLink } | { ok: false; expired: boolean } {
  try {
    const p = JSON.parse(fromB64(decodeURIComponent(token))) as PayLink
    if (!(typeof p.a === 'number' && p.a > 0 && p.a <= 10_000_000 && typeof p.exp === 'number')) return { ok: false, expired: false }
    if (p.exp < now) return { ok: false, expired: true }
    return { ok: true, link: { a: p.a, n: typeof p.n === 'string' ? p.n : '', exp: p.exp } }
  } catch {
    return { ok: false, expired: false }
  }
}

/** The public address of the payment page (the live site, never localhost, so the customer's phone can open it). */
export const payUrl = (token: string) => {
  const envUrl = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, '')
  const origin = envUrl || (typeof window !== 'undefined' && window.location?.origin && !window.location.origin.includes('localhost') ? window.location.origin : BRAND_PRODUCTION_DOMAIN)
  return `${origin}/pay/${encodeURIComponent(token)}`
}
