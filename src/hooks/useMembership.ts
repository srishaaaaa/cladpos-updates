/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useState } from 'react'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { EMPTY_OVERVIEW, type Overview } from '../lib/membershipTypes'
import { membershipOverviewAction } from '../services/membershipActions'
import type { BillRow } from '../components/membership/MembershipPanel'
import type { DatedSalesBill } from '../components/membership/MembershipAnalytics'

type Row = Record<string, unknown>
const num = (v: unknown) => Number(v ?? 0) || 0
const last10 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10)
/** The bill's items as name, quantity and unit price, for the member's purchase history. */
const billItems = (raw: unknown): { name: string; qty: number; price: number }[] => {
  let list: unknown = raw
  if (typeof raw === 'string') { try { list = JSON.parse(raw) } catch { list = [] } }
  if (!Array.isArray(list)) return []
  return list.filter((i): i is Row => typeof i === 'object' && i !== null).map((i) => ({
    name: String(i.name || i.product_name || 'Item') + (i.variant_name ? ` (${String(i.variant_name)})` : ''),
    qty: num(i.quantity ?? i.qty) || 1,
    price: num(i.base_price ?? i.price),
  }))
}
const isDone = (status: unknown) => ['completed', 'paid'].includes(String(status || '').trim().toLowerCase())

/**
 * Memberships plus the bills they are measured against (eligibility, analytics, purchase history).
 * Kept separate from the dashboard's own order list so a missing membership column can never break it.
 */
export function useMembership() {
  const [data, setData] = useState<Overview>(EMPTY_OVERVIEW)
  const [bills, setBills] = useState<BillRow[]>([])
  const [sales, setSales] = useState<DatedSalesBill[]>([])
  const [error, setError] = useState('')

  const loadBills = useCallback(async () => {
    if (!isSupabaseConfigured) return
    const base = 'id, invoice_no, customer_name, phone, created_at, status, subtotal, total, discount_amount, manual_discount_amount, items, payment_mode'
    const ask = (cols: string) => supabase.from('orders').select(cols).order('created_at', { ascending: false }).limit(5000)
    let res = await ask(`${base}, member_no`)
    if (res.error) res = await ask(base) // before the membership migration
    const rows = (res.data ?? []) as unknown as Row[]
    setBills(rows.map((r) => ({
      id: String(r.invoice_no || r.id), phone: last10(r.phone), name: String(r.customer_name || ''), subtotal: num(r.subtotal),
      discount: num(r.discount_amount) + num(r.manual_discount_amount), completed: isDone(r.status), date: String(r.created_at || ''), total: num(r.total), refund: 0,
      items: billItems(r.items), payment: r.payment_mode ? String(r.payment_mode) : undefined,
    })))
    setSales(rows.filter((r) => isDone(r.status)).map((r) => ({
      phone: last10(r.phone), total: num(r.total), discount: num(r.discount_amount) + num(r.manual_discount_amount),
      memberNo: r.member_no ? String(r.member_no) : null, loyaltyDiscount: 0, date: String(r.created_at || ''),
    })))
  }, [])

  const reload = useCallback(async () => {
    try {
      setData(await membershipOverviewAction())
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load memberships.')
    }
    await loadBills()
  }, [loadBills])

  useEffect(() => { void reload() }, [reload])

  return { data, setData, bills, sales, error, reload }
}
