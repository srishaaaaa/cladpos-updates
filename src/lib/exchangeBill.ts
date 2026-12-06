// Maths and state shape for the coupon / discount / GST / delivery panel used on exchanges and refunds.

export interface AppliedCoupon { code: string; percentage: number; minOrderValue: number; discount: number }

/** What the person typed/chose for the new (exchange) bill: same options as a POS bill. */
export interface ExchangeBillState {
  coupon: AppliedCoupon | null
  manualType: 'flat' | 'percent'
  manualValue: string
  gstOn: boolean
  gstType: 'flat' | 'percent'
  gstValue: string
  delivery: string
}

export const emptyBillState: ExchangeBillState = {
  coupon: null, manualType: 'flat', manualValue: '', gstOn: false, gstType: 'percent', gstValue: '', delivery: '',
}

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100

/** Same arithmetic as the POS cart: items - coupon - manual discount + GST + delivery. */
export const computeBill = (subtotal: number, s: ExchangeBillState, deliverySign: 1 | -1 = 1) => {
  const couponOk = s.coupon && subtotal >= (s.coupon.minOrderValue || 0)
  const couponDiscount = couponOk && s.coupon
    ? (s.coupon.percentage > 0 ? r2((subtotal * s.coupon.percentage) / 100) : s.coupon.discount)
    : 0
  const manualNumeric = Math.max(0, Number(s.manualValue) || 0)
  const manualDiscount = s.manualType === 'percent' ? r2((subtotal * manualNumeric) / 100) : manualNumeric
  const discounted = Math.max(0, subtotal - couponDiscount - manualDiscount)
  const gstNumeric = Math.max(0, Number(s.gstValue) || 0)
  const totalGst = s.gstOn ? (s.gstType === 'percent' ? r2((discounted * gstNumeric) / 100) : gstNumeric) : 0
  const delivery = Math.max(0, Number(s.delivery) || 0)
  return {
    couponDiscount, manualDiscount, manualNumeric, totalGst, delivery,
    total: Math.max(0, r2(discounted + totalGst + deliverySign * delivery)),
  }
}

