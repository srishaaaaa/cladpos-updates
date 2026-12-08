import { create } from 'zustand'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { setBrandExtras } from '../lib/brand'
import { useAlarmStore } from './alarmStore'
import { useShopSettingsStore } from './shopSettings'

export type TaxMode = 'inclusive' | 'exclusive'

export interface ShopPrefs {
  logoUrl: string
  businessType: string
  /** New bills start as GST invoices. */
  gstDefault: boolean
  /** Exclusive: GST added on top. Inclusive: GST is inside the price. */
  taxMode: TaxMode
  gstRate: number
  upiMessage: string
}

export const DEFAULT_UPI_MESSAGE = [
  'Hi {name}! Your bill at {shop} is ₹{amount}.',
  '',
  'Pay by UPI: {link}',
  'Pay to: {shop}',
  'UPI ID: {upi}',
  'GPay number: {gpay}',
  'Amount: ₹{amount}',
  '',
  'After paying, please show the confirmation at the counter.',
].join('\n')

const DEFAULTS: ShopPrefs = { logoUrl: '', businessType: '', gstDefault: false, taxMode: 'exclusive', gstRate: 5, upiMessage: DEFAULT_UPI_MESSAGE }

/** Fills the WhatsApp payment message. Lines whose value is empty (e.g. no GPay number) are dropped. */
export const fillUpiMessage = (template: string, v: { name: string; amount: number; shop: string; link: string; upi: string; gpay: string }) => {
  const values: Record<string, string> = {
    name: v.name.trim() || 'there',
    amount: v.amount.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(v.amount) ? 0 : 2, maximumFractionDigits: 2 }),
    shop: v.shop, link: v.link, upi: v.upi, gpay: v.gpay,
  }
  return template
    .split('\n')
    .filter((line) => [...line.matchAll(/\{(upi|gpay|link)\}/g)].every((m) => values[m[1]]))
    .join('\n')
    .replace(/\{(name|amount|shop|link|upi|gpay)\}/g, (_, k: string) => values[k])
}

/** GST contained in an amount whose price already includes it. */
export const includedGst = (amount: number, rate: number) =>
  rate > 0 && amount > 0 ? Math.round((amount * rate / (100 + rate)) * 100) / 100 : 0

const CACHE_KEY = 'clad_shop_prefs_v1'
const MISSING_HINT = 'Saved on this device only. Run supabase/migrations/20261209_0043_billing_defaults_and_profile.sql in Supabase to share these with other devices.'

const read = (): ShopPrefs => {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<ShopPrefs>) } : DEFAULTS
  } catch {
    return DEFAULTS
  }
}

const initial = read()
setBrandExtras(initial.logoUrl, initial.businessType)

interface PrefsState {
  prefs: ShopPrefs
  load: () => Promise<void>
  /** Saves on this device and in the database (together with the stock alert choices). */
  save: (next: ShopPrefs) => Promise<string | null>
}

export const useShopPrefsStore = create<PrefsState>((set, get) => {
  const apply = (prefs: ShopPrefs) => {
    const brandChanged = prefs.logoUrl !== get().prefs.logoUrl || prefs.businessType !== get().prefs.businessType
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(prefs)) } catch { /* private mode, or the logo is too big to cache */ }
    setBrandExtras(prefs.logoUrl, prefs.businessType)
    set({ prefs })
    // screens that show the logo re-render when the settings version moves
    if (brandChanged) useShopSettingsStore.setState((s) => ({ version: s.version + 1 }))
  }

  return {
    prefs: initial,

    load: async () => {
      if (!isSupabaseConfigured) return
      const { data, error } = await supabase.from('store_settings').select('*').eq('id', 1).maybeSingle()
      if (error || !data) return
      const row = data as Record<string, unknown>
      const cur = get().prefs
      apply({
        logoUrl: typeof row.logo_url === 'string' ? row.logo_url : cur.logoUrl,
        businessType: typeof row.business_type === 'string' ? row.business_type : cur.businessType,
        gstDefault: typeof row.gst_default === 'boolean' ? row.gst_default : cur.gstDefault,
        taxMode: row.tax_mode === 'inclusive' || row.tax_mode === 'exclusive' ? row.tax_mode : cur.taxMode,
        gstRate: row.gst_rate != null ? Number(row.gst_rate) : cur.gstRate,
        upiMessage: typeof row.upi_message === 'string' && row.upi_message.trim() ? row.upi_message : cur.upiMessage,
      })
      const alerts = useAlarmStore.getState()
      if (typeof row.low_stock_alarm === 'boolean') alerts.setNotifyEnabled(row.low_stock_alarm)
      if (typeof row.alarm_sound === 'boolean') alerts.setSoundEnabled(row.alarm_sound)
      if (row.low_stock_default != null) alerts.setDefaultLimit(Number(row.low_stock_default))
    },

    save: async (next) => {
      apply(next)
      if (!isSupabaseConfigured) return null
      const alerts = useAlarmStore.getState()
      const { error } = await supabase.from('store_settings').upsert({
        id: 1,
        logo_url: next.logoUrl,
        business_type: next.businessType.trim(),
        gst_default: next.gstDefault,
        tax_mode: next.taxMode,
        gst_rate: next.gstRate,
        upi_message: next.upiMessage,
        low_stock_alarm: alerts.notifyEnabled,
        alarm_sound: alerts.soundEnabled,
        low_stock_default: alerts.defaultLimit,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' })
      if (!error) return null
      return /column|schema cache/i.test(error.message) ? MISSING_HINT : error.message
    },
  }
})
