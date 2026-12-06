import { create } from 'zustand'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { UPI_ID_FORMAT, type UpiConfig } from '../lib/upiQr'

const CACHE_KEY = 'clad_upi_settings_v1'
const MISSING_HINT = 'UPI settings are not set up yet. Run supabase/migrations/20261121_0040_upi_settings.sql in the Supabase SQL editor.'

const EMPTY: UpiConfig = { id: '', name: '', phone: '', minutes: 5 }

const read = (): UpiConfig => {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<UpiConfig>) } : EMPTY
  } catch {
    return EMPTY
  }
}
const write = (c: UpiConfig) => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)) } catch { /* private mode */ } }

interface UpiState {
  upi: UpiConfig
  loaded: boolean
  load: () => Promise<void>
  save: (next: UpiConfig) => Promise<string | null>
}

export const useUpiStore = create<UpiState>((set) => ({
  upi: read(),
  loaded: false,
  load: async () => {
    if (!isSupabaseConfigured) return
    const { data, error } = await supabase.from('store_settings').select('upi_id, upi_name, upi_phone, upi_qr_minutes').eq('id', 1).maybeSingle()
    if (error) return // keep the cached values
    const row = (data ?? {}) as Record<string, unknown>
    const minutes = Number(row.upi_qr_minutes)
    const upi: UpiConfig = { id: String(row.upi_id ?? ''), name: String(row.upi_name ?? ''), phone: String(row.upi_phone ?? ''), minutes: minutes >= 1 ? minutes : 5 }
    write(upi)
    set({ upi, loaded: true })
  },
  save: async (next) => {
    const id = next.id.trim().replace(/\s+/g, '')
    if (id && !UPI_ID_FORMAT.test(id)) return "That doesn't look like a UPI ID. It looks like name@bank, e.g. 9876543210@okaxis."
    const phone = next.phone.replace(/\D/g, '')
    if (phone && phone.length < 10) return 'The GPay number should be 10 digits.'
    const minutes = Math.round(Number(next.minutes))
    const upi: UpiConfig = { id, name: next.name.trim().slice(0, 40), phone: phone.slice(-10), minutes: minutes >= 1 && minutes <= 60 ? minutes : 5 }
    if (isSupabaseConfigured) {
      const { error } = await supabase.from('store_settings').upsert(
        { id: 1, upi_id: upi.id, upi_name: upi.name, upi_phone: upi.phone, upi_qr_minutes: upi.minutes, updated_at: new Date().toISOString() },
        { onConflict: 'id' },
      )
      if (error) return /upi_|schema cache|column/i.test(error.message) ? MISSING_HINT : error.message
    }
    write(upi)
    set({ upi, loaded: true })
    return null
  },
}))

/** The UPI details when a valid UPI ID is set, otherwise null (the QR stays off). */
export const useUpiConfig = (): UpiConfig | null => {
  const upi = useUpiStore((s) => s.upi)
  return UPI_ID_FORMAT.test(upi.id) ? upi : null
}
