/** What loyalty did on a bill, for the receipt: the discount line, and the (optional) points summary box. */
export type LoyaltyReceipt = {
  /** points used on this bill and the discount they gave (it is its own line on the receipt) */
  usedPoints: number
  discount: number
  /** previous balance, earned, used and remaining; shown only when the shop switched the receipt summary on */
  summary: { prev: number; earned: number; used: number; balance: number } | null
}

/** The part of the stored manual discount that is not the loyalty discount. */
export const manualWithoutLoyalty = (manual: number, loyalty?: LoyaltyReceipt | null) => Math.max(0, manual - (loyalty?.discount ?? 0))

type Summary = { prev: number; earned: number; used: number; balance: number; discount: number }
/** Rebuilds the receipt block from what was saved on the bill (loyalty_* columns). null = loyalty did nothing on it. */
export const loyaltyFromSummary = (r: Summary | null): LoyaltyReceipt | null =>
  r && (r.used > 0 || r.earned > 0 || r.discount > 0)
    ? { usedPoints: r.used, discount: r.discount, summary: { prev: r.prev, earned: r.earned, used: r.used, balance: r.balance } }
    : null

export const loyaltyFromOrderRow = (row: Record<string, unknown> | null | undefined): LoyaltyReceipt | null => {
  if (!row || !row.loyalty_customer_id) return null
  const n = (v: unknown) => Number(v ?? 0) || 0
  return loyaltyFromSummary({ prev: n(row.loyalty_prev), earned: n(row.loyalty_earned), used: n(row.loyalty_used), balance: n(row.loyalty_balance), discount: n(row.loyalty_discount) })
}
