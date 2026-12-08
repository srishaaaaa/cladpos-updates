import React, { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { isSupabaseConfigured, supabase } from '../../lib/supabase'
import { formatCurrency } from '../../lib/retail'
import { couponShareService } from '../../services/couponShareService'
import { computeBill, type ExchangeBillState } from '../../lib/exchangeBill'

const labelCls = 'mb-1 flex h-5 items-center text-[10px] font-black text-[#0A0A0A] tracking-wider uppercase'
const inputCls = 'w-full min-w-0 h-8 px-2.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-[#111111] focus:outline-none focus:border-[#0A0A0A]'
const selectCls = 'appearance-none h-8 bg-white border border-gray-300 rounded-lg pl-2.5 pr-7 text-xs font-black text-[#111111] focus:outline-none focus:border-[#0A0A0A]'

/** Compact coupon, manual discount, GST and delivery fields for the new bill of an exchange (or to adjust a refund). */
export const ExchangeBillPanel: React.FC<{
  subtotal: number
  state: ExchangeBillState
  onChange: (next: ExchangeBillState) => void
  /** refund mode: delivery is deducted from the refund */
  refund?: boolean
  /** customer's mobile number, for coupons limited to the people they were sent to */
  phone?: string
}> = ({ subtotal, state, onChange, refund = false, phone = '' }) => {
  const [couponInput, setCouponInput] = useState('')
  const [couponError, setCouponError] = useState('')
  const [couponLoading, setCouponLoading] = useState(false)
  const calc = computeBill(subtotal, state, refund ? -1 : 1)
  const set = (patch: Partial<ExchangeBillState>) => onChange({ ...state, ...patch })

  const applyCoupon = async () => {
    const code = couponInput.trim().toUpperCase()
    if (!code) return setCouponError('Enter a coupon code')
    if (!isSupabaseConfigured) return setCouponError('Coupon validation requires a live connection')
    setCouponLoading(true)
    setCouponError('')
    try {
      const { data, error } = await supabase.from('coupons').select('*').eq('is_active', true).ilike('code', code).single()
      if (error || !data) return setCouponError('Invalid or expired coupon code')
      if (data.expiry_date && new Date(data.expiry_date) < new Date()) return setCouponError('This coupon has expired')
      if (data.usage_limit && data.usage_count >= data.usage_limit) return setCouponError('Coupon usage limit has been reached')
      if (data.min_order_value && subtotal < Number(data.min_order_value)) return setCouponError(`Minimum order of ${formatCurrency(Number(data.min_order_value))} required`)
      const notAllowed = await couponShareService.sentOnlyError(data, phone)
      if (notAllowed) return setCouponError(notAllowed)
      set({ coupon: { code: String(data.code), percentage: Number(data.percentage) || 0, minOrderValue: Number(data.min_order_value || 0), discount: Number(data.discount || 0) } })
    } catch {
      setCouponError('Failed to validate coupon. Try again.')
    } finally {
      setCouponLoading(false)
    }
  }

  const removeCoupon = () => {
    set({ coupon: null })
    setCouponInput('')
    setCouponError('')
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2.5 gap-y-2">
      <div>
        <label className={labelCls}>Coupon code</label>
        <div className="flex gap-1.5">
          <input
            type="text" value={state.coupon ? state.coupon.code : couponInput} placeholder="Enter code" disabled={state.coupon !== null}
            onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
            className={`${inputCls} uppercase font-semibold disabled:bg-gray-100 placeholder:font-normal placeholder:text-gray-400`}
          />
          {state.coupon ? (
            <button type="button" onClick={removeCoupon} className="h-8 px-2.5 bg-red-100 text-red-600 hover:bg-red-200 rounded-lg text-[11px] font-black shrink-0 cursor-pointer">Remove</button>
          ) : (
            <button type="button" onClick={() => void applyCoupon()} disabled={couponLoading || !couponInput.trim()}
              className="h-8 px-2.5 bg-[#0A0A0A] text-accent rounded-lg text-[11px] font-black disabled:opacity-50 shrink-0 cursor-pointer">Apply</button>
          )}
        </div>
        {couponError && <p className="text-[10px] font-bold text-red-500 mt-0.5">{couponError}</p>}
        {state.coupon && <p className="text-[10px] font-bold text-green-600 mt-0.5">Applied: -{formatCurrency(calc.couponDiscount)}</p>}
      </div>

      <div>
        <label className={labelCls}>Manual discount</label>
        <div className="flex gap-1.5">
          <div className="relative shrink-0">
            <select value={state.manualType} onChange={(e) => set({ manualType: e.target.value as 'flat' | 'percent' })} className={selectCls}>
              <option value="flat">₹</option>
              <option value="percent">%</option>
            </select>
            <ChevronDown size={11} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#374151] pointer-events-none" />
          </div>
          <input type="number" min="0" placeholder="0" value={state.manualValue} className={`${inputCls} text-right`}
            onWheel={(e) => (e.target as HTMLInputElement).blur()} onChange={(e) => set({ manualValue: e.target.value })} />
        </div>
      </div>

      <div>
        <label className={labelCls}>{refund ? 'Delivery (deducted)' : 'Delivery charge'}</label>
        <input type="number" min="0" value={state.delivery} placeholder="0" className={`${inputCls} text-right`}
          onWheel={(e) => (e.target as HTMLInputElement).blur()} onChange={(e) => set({ delivery: e.target.value })} />
      </div>

      <div>
        <div className="mb-1 flex h-5 items-center justify-between">
          <span className="text-[10px] font-black text-[#0A0A0A] tracking-wider uppercase">GST on bill</span>
          <button type="button" aria-label="Enable GST on bill" onClick={() => set({ gstOn: !state.gstOn })}
            className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${state.gstOn ? 'bg-[#0A0A0A]' : 'bg-gray-200'}`}>
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${state.gstOn ? 'translate-x-4' : 'translate-x-0'}`} />
          </button>
        </div>
        <div className="flex gap-1.5">
          <div className="relative shrink-0">
            <select value={state.gstType} disabled={!state.gstOn} onChange={(e) => set({ gstType: e.target.value as 'flat' | 'percent' })} className={`${selectCls} disabled:opacity-50`}>
              <option value="percent">%</option>
              <option value="flat">₹</option>
            </select>
            <ChevronDown size={11} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#374151] pointer-events-none" />
          </div>
          <input type="number" min="0" value={state.gstValue} disabled={!state.gstOn} placeholder={state.gstOn ? (state.gstType === 'percent' ? 'e.g. 6' : '0') : 'Off'}
            className={`${inputCls} text-right disabled:bg-gray-50 disabled:opacity-60`}
            onWheel={(e) => (e.target as HTMLInputElement).blur()} onChange={(e) => set({ gstValue: e.target.value })} />
        </div>
      </div>
    </div>
  )
}
