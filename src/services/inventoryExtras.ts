import { supabase } from '../lib/supabase'

/* "Shown in billing" and the per-size alert limit live in columns added by migration 0044. They are read and
   written on their own so that a database without them keeps working: everything is then shown in billing and
   every size uses its product's limit. */

export const EXTRAS_MISSING_HINT = 'Run supabase/migrations/20261209_0044_inventory_billing_visibility.sql in Supabase to save "Show in Billing" and size alert limits.'

export async function fetchHiddenProductIds(): Promise<Set<string>> {
  const { data, error } = await supabase.from('products').select('id').eq('show_in_billing', false)
  return new Set(error ? [] : (data || []).map((r) => String(r.id)))
}

export async function fetchVariantAlerts(): Promise<Map<string, number>> {
  const { data, error } = await supabase.from('product_variants').select('id, low_stock_alert').gt('low_stock_alert', 0)
  return new Map(error ? [] : (data || []).map((r) => [String(r.id), Number(r.low_stock_alert)]))
}

/** Returns false when the column is not there yet. */
export async function saveShowInBilling(productId: number, shown: boolean): Promise<boolean> {
  const { error } = await supabase.from('products').update({ show_in_billing: shown }).eq('id', productId)
  return !error
}

export async function saveVariantAlert(variantId: string, limit: number | null): Promise<boolean> {
  const { error } = await supabase.from('product_variants').update({ low_stock_alert: limit }).eq('id', variantId)
  return !error
}
