/** What membership did on a bill, for the receipt (the same lines the reference invoice prints). */
export type MemberReceipt = {
  /** set when a member discount was applied */
  memberNo: string
  plan: string
  /** "Gold activated", "Upgraded to Platinum"… when the membership changed on this bill */
  event: string
  eventNo: string
  /** the plan's extra offer text, and the part of the discount that came from the extra offer percentage */
  offer: string
  offerAmount: number
}

export const memberFromOrderRow = (row: Record<string, unknown> | null | undefined): MemberReceipt | null => {
  if (!row) return null
  const s = (v: unknown) => (v ? String(v) : '')
  const out: MemberReceipt = {
    memberNo: s(row.member_no), plan: s(row.member_plan), event: s(row.member_event), eventNo: s(row.member_event_no),
    offer: s(row.member_offer), offerAmount: Number(row.member_offer_amount ?? 0) || 0,
  }
  return out.memberNo || out.event ? out : null
}

/** "Member CL-00001 · Gold" and "Membership: Gold activated · CL-00001" lines. */
export const memberHeaderLines = (m?: MemberReceipt | null): string[] => {
  if (!m) return []
  const lines: string[] = []
  if (m.memberNo) lines.push(`Member ${m.memberNo}${m.plan ? ` · ${m.plan}` : ''}`)
  if (m.event) lines.push(`Membership: ${m.event}${m.eventNo ? ` · ${m.eventNo}` : ''}`)
  return lines
}

export const memberDiscountLabel = (m: MemberReceipt | null | undefined, fallback: string) =>
  m?.memberNo ? `Member discount · ${m.plan || 'Member'}` : fallback
