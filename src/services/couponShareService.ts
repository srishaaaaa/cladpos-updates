import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { normalizePhone } from '../lib/phone'

// Sending still works when the coupon_sends table doesn't exist yet (migration 0029 not run):
// the WhatsApp chat opens as usual, it just isn't counted.
export const couponShareService = {
  /** coupon id -> how many customers it was sent to */
  async listSendCounts(): Promise<Record<number, number>> {
    if (!isSupabaseConfigured) return {}
    const { data, error } = await supabase.from('coupon_sends').select('coupon_id, phone').limit(20000)
    if (error || !data) return {}
    const seen: Record<number, Set<string>> = {}
    for (const row of data as { coupon_id: number; phone: string }[]) {
      ;(seen[row.coupon_id] ||= new Set()).add(row.phone)
    }
    return Object.fromEntries(Object.entries(seen).map(([id, phones]) => [Number(id), phones.size]))
  },

  async listSentPhones(couponId: number): Promise<Set<string>> {
    if (!isSupabaseConfigured) return new Set()
    const { data, error } = await supabase.from('coupon_sends').select('phone').eq('coupon_id', couponId)
    if (error || !data) return new Set()
    return new Set((data as { phone: string }[]).map((r) => r.phone))
  },

  /** Why this number may not use the coupon, or null when it may. */
  async sentOnlyError(coupon: { id: number; sent_only?: boolean | null }, phone: string): Promise<string | null> {
    if (!coupon.sent_only) return null
    const normalized = normalizePhone(phone || '')
    if (!normalized) return 'This coupon is only for customers it was sent to. Enter their mobile number first.'
    const sent = await this.listSentPhones(coupon.id)
    return sent.has(normalized) ? null : 'This coupon was not sent to this mobile number'
  },

  async recordSend(couponId: number, phone: string, name: string): Promise<void> {
    if (!isSupabaseConfigured) return
    const normalized = normalizePhone(phone)
    if (!normalized) return
    await supabase.from('coupon_sends').insert({ coupon_id: couponId, phone: normalized, customer_name: name.trim() })
  },
}
